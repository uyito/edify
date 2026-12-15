import type { ProviderConfig } from '../../shared/types';
import type { Env, ProviderAdapter, ResolvedConfig } from './types';

/** Key from the request first, then the server env. */
export function resolveKey(config: ProviderConfig, env: Env, envKeys: string[]): string | undefined {
  const fromReq = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  if (fromReq) return fromReq;
  for (const k of envKeys) {
    const v = env[k]?.trim();
    if (v) return v;
  }
  return undefined;
}

export function resolveCommon(
  config: ProviderConfig,
  env: Env,
  adapter: Pick<ProviderAdapter, 'info'>,
  baseUrl: string,
): ResolvedConfig {
  const model = typeof config.model === 'string' && config.model.trim() ? config.model.trim() : adapter.info.defaultModel;
  return { provider: adapter.info.id, apiKey: resolveKey(config, env, adapter.info.envKeys), model, baseUrl };
}
