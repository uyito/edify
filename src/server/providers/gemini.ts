import { requestJson, trimSlash } from './http';
import { resolveCommon } from './resolve';
import { ProviderError, type ProviderAdapter } from './types';

const LABEL = 'Google Gemini';

interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
}
interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

function checkBlocked(res: GeminiResponse) {
  const block = res.promptFeedback?.blockReason;
  if (block) throw new ProviderError(`Gemini blocked this request (${block}).`, 'refusal', 502);
  const fr = res.candidates?.[0]?.finishReason;
  if (fr && /SAFETY|PROHIBITED|BLOCKLIST|RECITATION|IMAGE_SAFETY/.test(fr) && !res.candidates?.[0]?.content?.parts?.length) {
    throw new ProviderError(`Gemini declined this request (${fr}).`, 'refusal', 502);
  }
}

/** Gemini image models accept these aspect ratios. */
export function geminiAspect(width: number, height: number): string {
  const r = width > 0 && height > 0 ? width / height : 1;
  const options: [string, number][] = [
    ['1:1', 1],
    ['3:2', 1.5],
    ['2:3', 2 / 3],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
    ['16:9', 16 / 9],
    ['9:16', 9 / 16],
  ];
  let best = options[0];
  for (const o of options) if (Math.abs(Math.log(o[1] / r)) < Math.abs(Math.log(best[1] / r))) best = o;
  return best[0];
}

const modelPath = (model: string) => (model.startsWith('models/') ? model : `models/${model}`);

export const geminiAdapter: ProviderAdapter = {
  info: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    supportsVision: true,
    supportsImageGeneration: true,
    keyHelpUrl: 'https://aistudio.google.com/apikey',
    envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  },
  requiresKey: true,
  resolve(config, env) {
    return resolveCommon(config, env, this, env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com');
  },
  async analyze(call, cfg, ctx) {
    const parts: unknown[] = [];
    for (const img of call.images) {
      if (img.label) parts.push({ text: img.label });
      parts.push({ inline_data: { mime_type: img.mimeType, data: img.base64 } });
    }
    parts.push({ text: call.user });
    const res = await requestJson<GeminiResponse>(
      {
        url: `${trimSlash(cfg.baseUrl)}/v1beta/${modelPath(cfg.model)}:generateContent`,
        headers: { 'x-goog-api-key': cfg.apiKey ?? '' },
        body: {
          systemInstruction: { parts: [{ text: call.system }] },
          contents: [{ role: 'user', parts }],
          generationConfig: { responseMimeType: 'application/json', maxOutputTokens: call.maxTokens ?? 16000 },
        },
        label: LABEL,
        model: cfg.model,
        apiKey: cfg.apiKey,
      },
      ctx,
    );
    checkBlocked(res);
    const text = (res.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
    if (!text.trim()) {
      const fr = res.candidates?.[0]?.finishReason;
      throw new ProviderError(`Gemini returned an empty answer${fr ? ` (${fr})` : ''}.`, 'parse', 502);
    }
    return text;
  },
  async listModels(cfg, ctx) {
    const out: string[] = [];
    let pageToken = '';
    for (let page = 0; page < 10; page++) {
      const url = `${trimSlash(cfg.baseUrl)}/v1beta/models?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await requestJson<{ models?: { name?: string; supportedGenerationMethods?: string[] }[]; nextPageToken?: string }>(
        { url, headers: { 'x-goog-api-key': cfg.apiKey ?? '' }, label: LABEL, apiKey: cfg.apiKey },
        ctx,
      );
      for (const m of res.models ?? []) {
        if (!m.name) continue;
        if (m.supportedGenerationMethods && !m.supportedGenerationMethods.includes('generateContent')) continue;
        const id = m.name.replace(/^models\//, '');
        if (/embedding|aqa|imagen|veo|tts|native-audio/.test(id)) continue;
        out.push(id);
      }
      if (!res.nextPageToken) break;
      pageToken = res.nextPageToken;
    }
    return [...new Set(out)].sort();
  },
  async generateImage(prompt, width, height, cfg, ctx) {
    const model = 'gemini-2.5-flash-image';
    const res = await requestJson<GeminiResponse>(
      {
        url: `${trimSlash(cfg.baseUrl)}/v1beta/models/${model}:generateContent`,
        headers: { 'x-goog-api-key': cfg.apiKey ?? '' },
        body: {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: geminiAspect(width, height) } },
        },
        label: LABEL,
        model,
        apiKey: cfg.apiKey,
      },
      ctx,
    );
    checkBlocked(res);
    for (const p of res.candidates?.[0]?.content?.parts ?? []) {
      const d = p.inlineData ?? (p.inline_data ? { mimeType: p.inline_data.mime_type, data: p.inline_data.data } : undefined);
      if (d?.data) return { base64: d.data, mimeType: d.mimeType || 'image/png' };
    }
    throw new ProviderError('Gemini returned no image. Try rephrasing the background prompt.', 'upstream', 502);
  },
};
