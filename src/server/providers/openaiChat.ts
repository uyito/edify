/** Shared helpers for OpenAI-style chat/completions APIs (OpenAI, Moonshot Kimi, OpenRouter, Ollama, ...). */
import { requestJson } from './http';
import { ProviderError, type AnalyzeCall, type ProviderContext } from './types';

export interface ChatCompletionResponse {
  choices?: {
    message?: { content?: string | { type?: string; text?: string }[] | null; refusal?: string | null };
    finish_reason?: string;
  }[];
}

export function buildChatMessages(call: AnalyzeCall) {
  const parts: unknown[] = [];
  for (const img of call.images) {
    if (img.label) parts.push({ type: 'text', text: img.label });
    parts.push({ type: 'image_url', image_url: { url: `data:${img.mimeType};base64,${img.base64}`, detail: 'high' } });
  }
  parts.push({ type: 'text', text: call.user });
  return [
    { role: 'system', content: call.system },
    { role: 'user', content: parts },
  ];
}

export function readChatText(res: ChatCompletionResponse, label: string): string {
  const choice = res.choices?.[0];
  const msg = choice?.message;
  if (msg?.refusal) throw new ProviderError(`${label} declined to analyze this photo: ${String(msg.refusal).slice(0, 200)}`, 'refusal', 502);
  if (choice?.finish_reason === 'content_filter') {
    throw new ProviderError(`${label} blocked this photo with its content filter.`, 'refusal', 502);
  }
  const c = msg?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('') : '';
  if (!text.trim()) {
    const why = choice?.finish_reason === 'length' ? ' (ran out of output tokens)' : '';
    throw new ProviderError(`${label} returned an empty answer${why}.`, 'parse', 502);
  }
  return text;
}

export interface ChatOptions {
  url: string;
  headers: Record<string, string>;
  label: string;
  model: string;
  apiKey?: string;
  /** 'max_completion_tokens' for OpenAI, 'max_tokens' for others */
  tokenField: 'max_completion_tokens' | 'max_tokens';
  maxTokens: number;
  /** request JSON mode; retried without it if the endpoint rejects it */
  jsonMode: boolean;
}

export async function chatAnalyze(call: AnalyzeCall, opts: ChatOptions, ctx: ProviderContext): Promise<string> {
  const base: Record<string, unknown> = {
    model: opts.model,
    messages: buildChatMessages(call),
    [opts.tokenField]: opts.maxTokens,
  };
  const send = (json: boolean) =>
    requestJson<ChatCompletionResponse>(
      {
        url: opts.url,
        headers: opts.headers,
        body: json ? { ...base, response_format: { type: 'json_object' } } : base,
        label: opts.label,
        model: opts.model,
        apiKey: opts.apiKey,
      },
      ctx,
    );
  let res: ChatCompletionResponse;
  try {
    res = await send(opts.jsonMode);
  } catch (err) {
    // Some OpenAI-compatible servers (LM Studio, older vLLM...) reject json_object mode.
    if (opts.jsonMode && err instanceof ProviderError && err.kind === 'bad-request' && /response_format|json/i.test(err.message)) {
      res = await send(false);
    } else {
      throw err;
    }
  }
  return readChatText(res, opts.label);
}

export async function listOpenAIStyleModels(
  url: string,
  headers: Record<string, string>,
  label: string,
  apiKey: string | undefined,
  ctx: ProviderContext,
): Promise<string[]> {
  const res = await requestJson<{ data?: { id?: string }[]; models?: { id?: string; name?: string }[] }>(
    { url, headers, label, apiKey },
    ctx,
  );
  const list = res.data ?? res.models ?? [];
  const ids = list.map((m) => (m as { id?: string }).id ?? (m as { name?: string }).name).filter((x): x is string => typeof x === 'string');
  return [...new Set(ids)].sort();
}

export function bearer(apiKey?: string): Record<string, string> {
  return apiKey ? { authorization: `Bearer ${apiKey}` } : {};
}
