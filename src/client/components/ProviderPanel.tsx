import { useEffect, useId, useState } from 'react';
import type { ProviderId, ProviderInfo } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { startOpenRouterLogin } from '../lib/openrouter';
import { toProviderConfig } from '../lib/storage';
import type { ProviderSettings } from '../lib/types';
import { Section } from './Section';

const FALLBACK: ProviderInfo[] = [
  { id: 'local', label: 'Edify Local (no key)', defaultModel: 'built-in', serverKeyConfigured: true, supportsVision: false, supportsImageGeneration: false },
  { id: 'openrouter', label: 'OpenRouter (log in)', defaultModel: '', serverKeyConfigured: false, supportsVision: true, supportsImageGeneration: false, supportsLogin: true },
  { id: 'openai', label: 'OpenAI (ChatGPT)', defaultModel: '', serverKeyConfigured: false, supportsVision: true, supportsImageGeneration: true },
  { id: 'anthropic', label: 'Anthropic (Claude)', defaultModel: '', serverKeyConfigured: false, supportsVision: true, supportsImageGeneration: false },
  { id: 'gemini', label: 'Google Gemini', defaultModel: '', serverKeyConfigured: false, supportsVision: true, supportsImageGeneration: true },
  { id: 'kimi', label: 'Moonshot Kimi', defaultModel: '', serverKeyConfigured: false, supportsVision: true, supportsImageGeneration: false },
  { id: 'openai-compatible', label: 'OpenAI-compatible', defaultModel: '', serverKeyConfigured: false, supportsVision: true, supportsImageGeneration: false },
];

interface Props {
  providers: ProviderInfo[] | null;
  providersError: string | null;
  value: ProviderSettings;
  onChange: (v: ProviderSettings) => void;
  onRetryProviders: () => void;
}

export function ProviderPanel({ providers, providersError, value, onChange, onRetryProviders }: Props) {
  const ids = useId();
  const list = providers && providers.length ? providers : FALLBACK;
  const info = list.find((p) => p.id === value.provider) ?? list[0];
  const isLocal = value.provider === 'local';
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<'models' | 'test' | 'login' | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    setModels([]);
    setResult(null);
  }, [value.provider]);

  const key = value.apiKeys[value.provider] ?? '';
  const model = value.models[value.provider] ?? '';

  const setKey = (k: string) => onChange({ ...value, apiKeys: { ...value.apiKeys, [value.provider]: k } });
  const setModel = (m: string) => onChange({ ...value, models: { ...value.models, [value.provider]: m } });

  async function fetchModels() {
    setBusy('models');
    setResult(null);
    try {
      const r = await api.models(toProviderConfig(value));
      setModels(r.models);
      setResult({ ok: true, message: r.models.length ? `Found ${r.models.length} models. Pick one in the Model field.` : 'No models returned.' });
    } catch (err) {
      setResult({ ok: false, message: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy('test');
    setResult(null);
    try {
      setResult(await api.test(toProviderConfig(value)));
    } catch (err) {
      setResult({ ok: false, message: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  async function login() {
    setBusy('login');
    setResult(null);
    try {
      setKey(await startOpenRouterLogin());
      setBusy(null);
    } catch (err) {
      setResult({ ok: false, message: errorMessage(err) });
      setBusy(null);
    }
  }

  const needsKey = !isLocal && !info.serverKeyConfigured && !key.trim();

  return (
    <Section step="1" title="Your AI">
      <label className="field-label" htmlFor={`${ids}-provider`}>
        Provider
      </label>
      <div className="select-wrap">
        <select
          id={`${ids}-provider`}
          data-testid="provider-select"
          value={value.provider}
          onChange={(e) => onChange({ ...value, provider: e.target.value as ProviderId })}
        >
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {p.id !== 'local' && p.serverKeyConfigured ? '  ✓ server key' : ''}
            </option>
          ))}
        </select>
      </div>
      {providersError && (
        <p className="hint hint-warn" role="alert">
          {providersError}{' '}
          <button type="button" className="link-btn" onClick={onRetryProviders}>
            Retry
          </button>
        </p>
      )}

      {isLocal ? (
        <p className="hint">
          Built-in heuristics on your Edify server. No API key, nothing leaves your machine. Pick a cloud AI for smarter,
          scene-aware looks.
        </p>
      ) : (
        <>
          {value.provider === 'openai-compatible' && (
            <>
              <label className="field-label" htmlFor={`${ids}-base`}>
                Base URL
              </label>
              <input
                id={`${ids}-base`}
                type="url"
                placeholder="https://openrouter.ai/api/v1"
                value={value.baseUrl}
                onChange={(e) => onChange({ ...value, baseUrl: e.target.value })}
                spellCheck={false}
              />
            </>
          )}
          {info.supportsLogin && (
            <div className="login-box">
              {key.trim() ? (
                <div className="row gap-sm">
                  <span className="pill pill-ok" data-testid="login-connected">
                    Connected
                  </span>
                  <button type="button" className="link-btn danger" onClick={() => setKey('')} data-testid="login-disconnect">
                    Disconnect
                  </button>
                </div>
              ) : (
                <>
                  <button type="button" className="btn btn-primary btn-sm" onClick={login} disabled={busy !== null} data-testid="login-connect">
                    {busy === 'login' ? 'Opening OpenRouter…' : 'Connect with OpenRouter'}
                  </button>
                  <p className="hint">
                    Log in at OpenRouter and approve. No key to paste. One account gives you GPT, Claude, Gemini, Kimi and more.
                  </p>
                </>
              )}
            </div>
          )}
          <div className="label-row">
            <label className="field-label" htmlFor={`${ids}-key`}>
              {info.supportsLogin ? 'Or paste an API key' : 'API key'}
            </label>
            {info.serverKeyConfigured ? (
              <span className="pill pill-ok" title="The Edify server has a key for this provider">
                Server key configured
              </span>
            ) : info.keyHelpUrl ? (
              <a className="small-link" href={info.keyHelpUrl} target="_blank" rel="noreferrer">
                Get a key ↗
              </a>
            ) : null}
          </div>
          <div className="input-with-btn">
            <input
              id={`${ids}-key`}
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              placeholder={info.serverKeyConfigured ? 'Optional: uses the server key' : 'Paste your API key'}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
            <button type="button" className="icon-btn" aria-label={showKey ? 'Hide key' : 'Show key'} onClick={() => setShowKey((s) => !s)}>
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>
          <p className="hint">Stored only in this browser, sent only to your Edify server to call the provider.</p>

          <label className="field-label" htmlFor={`${ids}-model`}>
            Model
          </label>
          <div className="input-with-btn">
            <input
              id={`${ids}-model`}
              list={`${ids}-models`}
              placeholder={info.defaultModel || 'Model id'}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              spellCheck={false}
            />
            <button type="button" className="btn btn-ghost btn-sm" onClick={fetchModels} disabled={busy !== null || needsKey}>
              {busy === 'models' ? 'Fetching…' : 'Fetch models'}
            </button>
          </div>
          <datalist id={`${ids}-models`}>
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </>
      )}

      <div className="row gap-sm mt-sm">
        <button type="button" className="btn btn-ghost btn-sm" onClick={test} disabled={busy !== null || needsKey}>
          {busy === 'test' ? 'Testing…' : 'Test connection'}
        </button>
        {needsKey && <span className="hint inline">Add a key to connect</span>}
      </div>
      {result && (
        <p className={`status-line ${result.ok ? 'ok' : 'bad'}`} role="status">
          <span className="dot" aria-hidden="true" />
          {result.message}
        </p>
      )}
    </Section>
  );
}
