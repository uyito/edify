import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_TIMEOUT_MS, mapHttpError } from './http';
import { resolveCommon } from './resolve';
import { ProviderError, type AnalyzeCall, type ProviderContext, type ProviderAdapter, type ResolvedConfig } from './types';

const LABEL = 'Anthropic Claude';

/** Models that support the server-side refusal fallback (`fallbacks: 'default'`). */
export const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-sonnet-5-5'];

type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

function client(cfg: ResolvedConfig, ctx: ProviderContext): Anthropic {
  return new Anthropic({
    apiKey: cfg.apiKey ?? '',
    baseURL: cfg.baseUrl,
    fetch: ctx.fetchImpl,
    timeout: ctx.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxRetries: 1,
  });
}

function mapSdkError(err: unknown, cfg: ResolvedConfig, ctx: ProviderContext): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    const s = Math.round((ctx.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000);
    return new ProviderError(`${LABEL} did not respond within ${s}s. Try again or use a faster model.`, 'timeout', 504);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new ProviderError(`Could not reach ${LABEL}: ${err.message}`, 'upstream', 502);
  }
  if (err instanceof Anthropic.APIError && typeof err.status === 'number') {
    const body = err.error as { error?: { message?: string } } | undefined;
    const msg = body?.error?.message ?? err.apiMessage ?? '';
    return mapHttpError(err.status, msg, LABEL, { model: cfg.model, apiKey: cfg.apiKey });
  }
  return new ProviderError(`${LABEL} request failed: ${(err as Error)?.message ?? String(err)}`, 'upstream', 502);
}

export const anthropicAdapter: ProviderAdapter = {
  info: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    defaultModel: 'claude-opus-5-5',
    supportsVision: true,
    supportsImageGeneration: false,
    keyHelpUrl: 'https://console.anthropic.com/settings/keys',
    envKeys: ['ANTHROPIC_API_KEY'],
  },
  requiresKey: true,
  resolve(config, env) {
    return resolveCommon(config, env, this, env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com');
  },
  async analyze(call: AnalyzeCall, cfg, ctx) {
    const content: Anthropic.ContentBlockParam[] = [];
    // images first, then the instruction text
    for (const img of call.images) {
      if (img.label) content.push({ type: 'text', text: img.label });
      content.push({ type: 'image', source: { type: 'base64', media_type: img.mimeType as ImageMediaType, data: img.base64 } });
    }
    content.push({ type: 'text', text: call.user });
    // The system prompt is identical for every photo, so cache it across the batch.
    const system: Anthropic.TextBlockParam[] = [{ type: 'text', text: call.system, cache_control: { type: 'ephemeral' } }];
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content }];
    const maxTokens = call.maxTokens ?? 16000;
    const c = client(cfg, ctx);

    let stopReason: string | null | undefined;
    let blocks: { type: string; text?: string }[];
    try {
      if (FALLBACK_MODELS.includes(cfg.model)) {
        const res = await c.beta.messages.create({
          model: cfg.model,
          max_tokens: maxTokens,
          system,
          messages: messages as Anthropic.Beta.BetaMessageParam[],
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        });
        stopReason = res.stop_reason;
        blocks = res.content as { type: string; text?: string }[];
      } else {
        const res = await c.messages.create({ model: cfg.model, max_tokens: maxTokens, system, messages });
        stopReason = res.stop_reason;
        blocks = res.content as { type: string; text?: string }[];
      }
    } catch (err) {
      throw mapSdkError(err, cfg, ctx);
    }
    if (stopReason === 'refusal') {
      throw new ProviderError(`${LABEL} declined to analyze this photo (refusal).`, 'refusal', 502);
    }
    const text = blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('');
    if (!text.trim()) {
      throw new ProviderError(`${LABEL} returned an empty answer${stopReason === 'max_tokens' ? ' (ran out of output tokens)' : ''}.`, 'parse', 502);
    }
    return text;
  },
  async listModels(cfg, ctx) {
    const ids: string[] = [];
    try {
      for await (const m of client(cfg, ctx).models.list({ limit: 100 })) {
        ids.push(m.id);
        if (ids.length >= 500) break;
      }
    } catch (err) {
      throw mapSdkError(err, cfg, ctx);
    }
    return ids;
  },
};
