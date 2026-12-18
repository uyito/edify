import { VIBES, type ProviderConfig, type ProviderId } from '../../shared/types';
import type { AppSettings, ProviderSettings } from './types';

const KEY = 'edify.settings.v1';

const PROVIDER_IDS: ProviderId[] = ['openrouter', 'openai', 'anthropic', 'gemini', 'kimi', 'openai-compatible', 'local'];

export function defaultSettings(): AppSettings {
  return {
    provider: { provider: 'local', apiKeys: {}, models: {}, baseUrl: '' },
    vibe: 'auto',
    notes: '',
    mode: 'per-photo',
  };
}

/** Returns saved settings, plus whether the user had explicitly saved a provider. */
export function loadSettings(): { settings: AppSettings; hadSaved: boolean } {
  const def = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { settings: def, hadSaved: false };
    const s = JSON.parse(raw) as Partial<AppSettings>;
    const p = (s.provider ?? {}) as Partial<ProviderSettings>;
    return {
      hadSaved: true,
      settings: {
        provider: {
          provider: PROVIDER_IDS.includes(p.provider as ProviderId) ? (p.provider as ProviderId) : 'local',
          apiKeys: typeof p.apiKeys === 'object' && p.apiKeys ? p.apiKeys : {},
          models: typeof p.models === 'object' && p.models ? p.models : {},
          baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
        },
        vibe: VIBES.some((v) => v.id === s.vibe) ? (s.vibe as AppSettings['vibe']) : def.vibe,
        notes: typeof s.notes === 'string' ? s.notes : '',
        mode: s.mode === 'unified' ? 'unified' : 'per-photo',
      },
    };
  } catch {
    return { settings: def, hadSaved: false };
  }
}

export function saveSettings(s: AppSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full or disabled: settings just won't persist */
  }
}

export function toProviderConfig(p: ProviderSettings): ProviderConfig {
  const cfg: ProviderConfig = { provider: p.provider };
  const key = p.apiKeys[p.provider]?.trim();
  if (key) cfg.apiKey = key;
  const model = p.models[p.provider]?.trim();
  if (model) cfg.model = model;
  if (p.provider === 'openai-compatible' && p.baseUrl.trim()) cfg.baseUrl = p.baseUrl.trim();
  return cfg;
}
