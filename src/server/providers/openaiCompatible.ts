import { trimSlash } from './http';
import { bearer, chatAnalyze, listOpenAIStyleModels } from './openaiChat';
import { resolveKey } from './resolve';
import { configError, type ProviderAdapter } from './types';

const LABEL = 'the OpenAI-compatible endpoint';

/**
 * Any OpenAI-compatible server: OpenRouter, Ollama, LM Studio, vLLM, Together...
 * baseUrl is the API root that contains /chat/completions (usually ends in /v1).
 */
export const openaiCompatibleAdapter: ProviderAdapter = {
  info: {
    id: 'openai-compatible',
    label: 'OpenAI-compatible (OpenRouter, Ollama, LM Studio, ...)',
    defaultModel: '',
    supportsVision: true,
    supportsImageGeneration: false,
    keyHelpUrl: 'https://openrouter.ai/keys',
    envKeys: ['OPENAI_COMPATIBLE_API_KEY'],
  },
  // Local servers such as Ollama don't need a key.
  requiresKey: false,
  resolve(config, env) {
    const baseUrl = (config.baseUrl?.trim() || env.OPENAI_COMPATIBLE_BASE_URL?.trim() || '').replace(/\/+$/, '');
    if (!baseUrl) {
      throw configError('Enter the base URL of your OpenAI-compatible endpoint, e.g. https://openrouter.ai/api/v1 or http://localhost:11434/v1.');
    }
    if (!/^https?:\/\//i.test(baseUrl)) throw configError('The base URL must start with http:// or https://');
    const model = config.model?.trim() || env.OPENAI_COMPATIBLE_MODEL?.trim() || '';
    return { provider: 'openai-compatible', apiKey: resolveKey(config, env, this.info.envKeys), model, baseUrl };
  },
  analyze(call, cfg, ctx) {
    if (!cfg.model) throw configError('Choose a model for your OpenAI-compatible endpoint (use "Fetch models").');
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
