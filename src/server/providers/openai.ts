import { requestJson, trimSlash } from './http';
import { bearer, chatAnalyze, listOpenAIStyleModels } from './openaiChat';
import { resolveCommon } from './resolve';
import { ProviderError, type ProviderAdapter } from './types';

const LABEL = 'OpenAI';

/** Picks the gpt-image-1 size closest to the requested aspect ratio. */
export function openaiImageSize(width: number, height: number): '1536x1024' | '1024x1536' | '1024x1024' {
  const r = width > 0 && height > 0 ? width / height : 1;
  if (r >= 1.2) return '1536x1024';
  if (r <= 1 / 1.2) return '1024x1536';
  return '1024x1024';
}

export const openaiAdapter: ProviderAdapter = {
  info: {
    id: 'openai',
    label: 'OpenAI (ChatGPT)',
    defaultModel: 'gpt-5-mini',
    supportsVision: true,
    supportsImageGeneration: true,
    keyHelpUrl: 'https://platform.openai.com/api-keys',
    envKeys: ['OPENAI_API_KEY'],
  },
  requiresKey: true,
  resolve(config, env) {
    return resolveCommon(config, env, this, env.OPENAI_BASE_URL || 'https://api.openai.com');
  },
  analyze(call, cfg, ctx) {
    return chatAnalyze(
      call,
      {
        url: `${trimSlash(cfg.baseUrl)}/v1/chat/completions`,
        headers: bearer(cfg.apiKey),
        label: LABEL,
        model: cfg.model,
        apiKey: cfg.apiKey,
        // Reasoning models (gpt-5*, o*) reject max_tokens and temperature.
        tokenField: 'max_completion_tokens',
        maxTokens: call.maxTokens ?? 16000,
        jsonMode: true,
      },
      ctx,
    );
  },
  async listModels(cfg, ctx) {
    const all = await listOpenAIStyleModels(`${trimSlash(cfg.baseUrl)}/v1/models`, bearer(cfg.apiKey), LABEL, cfg.apiKey, ctx);
    const chat = all.filter(
      (id) => /^(gpt-|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|search|embedding|instruct|moderation)/.test(id),
    );
    return chat.length ? chat : all;
  },
  async generateImage(prompt, width, height, cfg, ctx) {
    const res = await requestJson<{ data?: { b64_json?: string }[] }>(
      {
        url: `${trimSlash(cfg.baseUrl)}/v1/images/generations`,
        headers: bearer(cfg.apiKey),
        body: { model: 'gpt-image-1', prompt, size: openaiImageSize(width, height), n: 1 },
        label: LABEL,
        model: 'gpt-image-1',
        apiKey: cfg.apiKey,
      },
      ctx,
    );
    const b64 = res.data?.[0]?.b64_json;
    if (!b64) throw new ProviderError('OpenAI returned no image.', 'upstream', 502);
    return { base64: b64, mimeType: 'image/png' };
  },
};
