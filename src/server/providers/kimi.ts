import { trimSlash } from './http';
import { bearer, chatAnalyze, listOpenAIStyleModels } from './openaiChat';
import { resolveCommon } from './resolve';
import type { ProviderAdapter } from './types';

const LABEL = 'Moonshot Kimi';

/** Moonshot Kimi: OpenAI-compatible API, base already includes /v1. */
export const kimiAdapter: ProviderAdapter = {
  info: {
    id: 'kimi',
    label: 'Moonshot Kimi',
    defaultModel: 'kimi-latest',
    supportsVision: true,
    supportsImageGeneration: false,
    keyHelpUrl: 'https://platform.moonshot.ai/console/api-keys',
    envKeys: ['MOONSHOT_API_KEY', 'KIMI_API_KEY'],
  },
  requiresKey: true,
  resolve(config, env) {
    return resolveCommon(config, env, this, env.MOONSHOT_BASE_URL || 'https://api.moonshot.ai/v1');
  },
  analyze(call, cfg, ctx) {
    return chatAnalyze(
      call,
      {
        url: `${trimSlash(cfg.baseUrl)}/chat/completions`,
        headers: bearer(cfg.apiKey),
        label: LABEL,
        model: cfg.model,
        apiKey: cfg.apiKey,
        tokenField: 'max_tokens',
        maxTokens: call.maxTokens ?? 8000,
        jsonMode: true,
      },
      ctx,
    );
  },
  listModels(cfg, ctx) {
    return listOpenAIStyleModels(`${trimSlash(cfg.baseUrl)}/models`, bearer(cfg.apiKey), LABEL, cfg.apiKey, ctx);
  },
};
