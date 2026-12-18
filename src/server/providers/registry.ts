import type { ProviderConfig, ProviderId, ProviderInfo } from '../../shared/types';
import { anthropicAdapter } from './anthropic';
import { geminiAdapter } from './gemini';
import { kimiAdapter } from './kimi';
import { openaiAdapter } from './openai';
import { openaiCompatibleAdapter } from './openaiCompatible';
import { openrouterAdapter } from './openrouter';
import { configError, type Env, type ProviderAdapter, type ResolvedConfig } from './types';

export const ADAPTERS: Record<Exclude<ProviderId, 'local'>, ProviderAdapter> = {
  openrouter: openrouterAdapter,
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
  kimi: kimiAdapter,
  'openai-compatible': openaiCompatibleAdapter,
};

export const PROVIDER_IDS: ProviderId[] = ['openrouter', 'openai', 'anthropic', 'gemini', 'kimi', 'openai-compatible', 'local'];

export const LOCAL_INFO: ProviderInfo = {
  id: 'local',
  label: 'Edify Local (no API key, built-in heuristics)',
  defaultModel: 'edify-local',
  serverKeyConfigured: true,
  supportsVision: false,
  supportsImageGeneration: false,
};

export function listProviders(env: Env): ProviderInfo[] {
  return PROVIDER_IDS.map((id) => {
    if (id === 'local') return { ...LOCAL_INFO };
    const { envKeys, ...info } = ADAPTERS[id].info;
    return { ...info, serverKeyConfigured: envKeys.some((k) => !!env[k]?.trim()) };
  });
}

export function getAdapter(id: ProviderId): ProviderAdapter {
  if (id === 'local') throw configError('The local provider does not use a remote API.');
  const a = ADAPTERS[id];
  if (!a) throw configError(`Unknown provider "${id}".`);
  return a;
}

/** Resolves key/model/baseUrl and fails with a clear 400 when the key is missing. */
export function resolveProvider(config: ProviderConfig, env: Env): { adapter: ProviderAdapter; cfg: ResolvedConfig } {
  const adapter = getAdapter(config.provider);
  const cfg = adapter.resolve(config, env);
  if (adapter.requiresKey && !cfg.apiKey) {
    const envName = adapter.info.envKeys[0];
    throw configError(`No API key for ${adapter.info.label}. Paste your key in Settings, or set ${envName} on the server.`);
  }
  return { adapter, cfg };
}
