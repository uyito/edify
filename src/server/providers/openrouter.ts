import { requestJson, trimSlash } from './http';
import { bearer, chatAnalyze, listOpenAIStyleModels } from './openaiChat';
import { resolveCommon } from './resolve';
import { ProviderError, type Env, type ProviderAdapter, type ProviderContext } from './types';

const LABEL = 'OpenRouter';

const apiBase = (env: Env) => trimSlash(env.OPENROUTER_BASE_URL?.trim() || 'https://openrouter.ai/api/v1');

/** Page the user is sent to for "Connect with OpenRouter" (OAuth PKCE). */
export function openRouterAuthUrl(env: Env): string {
  return env.OPENROUTER_AUTH_URL?.trim() || 'https://openrouter.ai/auth';
}

/**
 * OpenRouter: one account for GPT, Claude, Gemini, Kimi and more. OpenAI-compatible API.
 * Users can log in (OAuth PKCE) instead of pasting a key.
 */
export const openrouterAdapter: ProviderAdapter = {
  info: {
    id: 'openrouter',
    label: 'OpenRouter (log in: GPT, Claude, Gemini, Kimi...)',
    defaultModel: 'google/gemini-2.5-flash',
    supportsVision: true,
    supportsImageGeneration: false,
    keyHelpUrl: 'https://openrouter.ai/keys',
    supportsLogin: true,
    envKeys: ['OPENROUTER_API_KEY'],
  },
  requiresKey: true,
  resolve(config, env) {
    return resolveCommon(config, env, this, apiBase(env));
  },
  analyze(call, cfg, ctx) {
    return chatAnalyze(
      call,
      {
        url: `${cfg.baseUrl}/chat/completions`,
        headers: { ...bearer(cfg.apiKey), 'X-Title': 'Edify' },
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
    return listOpenAIStyleModels(`${cfg.baseUrl}/models`, bearer(cfg.apiKey), LABEL, cfg.apiKey, ctx);
  },
};

/** Exchanges the one-time code from the OpenRouter login redirect for a user-controlled API key. */
export async function exchangeOpenRouterCode(code: string, codeVerifier: string, ctx: ProviderContext): Promise<string> {
  const data = await requestJson<{ key?: unknown }>(
    {
      url: `${apiBase(ctx.env)}/auth/keys`,
      method: 'POST',
      body: { code, code_verifier: codeVerifier, code_challenge_method: 'S256' },
      label: LABEL,
    },
    ctx,
  );
  if (typeof data?.key !== 'string' || !data.key) {
    throw new ProviderError('OpenRouter login did not return a key. Please try connecting again.', 'upstream', 502);
  }
  return data.key;
}
