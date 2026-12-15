import { ProviderError, type ProviderContext } from './types';

export const DEFAULT_TIMEOUT_MS = 120_000;

export function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Pulls a human-readable message out of a provider error body. */
export function extractUpstreamMessage(body: unknown, text?: string): string {
  const b = body as Record<string, unknown> | undefined;
  const fromObj = (v: unknown): string | undefined => {
    if (!v) return undefined;
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return fromObj(v[0]);
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return fromObj(o.message) ?? fromObj(o.error) ?? fromObj(o.detail);
    }
    return undefined;
  };
  const msg = fromObj(b) ?? (text ?? '').trim();
  return msg.replace(/\s+/g, ' ').slice(0, 300);
}

function redact(msg: string, secret?: string): string {
  if (!secret || secret.length < 6) return msg;
  return msg.split(secret).join('[redacted]');
}

/** Maps an HTTP failure from a provider to a clear, user-facing ProviderError. */
export function mapHttpError(
  status: number,
  upstreamMessage: string,
  label: string,
  opts: { model?: string; apiKey?: string } = {},
): ProviderError {
  const detail = redact(upstreamMessage, opts.apiKey);
  const suffix = detail ? ` (${label} said: ${detail})` : '';
  const looksLikeKey = /api[ _-]?key|unauthori[sz]ed|authentication|invalid.*key|permission/i.test(detail);
  const looksLikeModel = /model/i.test(detail) && /not (exist|found)|does not exist|invalid model|unknown model|no such model|model_not_found|not have access to (it|the model)/i.test(detail);

  if (status === 401 || ((status === 400 || status === 403) && looksLikeKey && !looksLikeModel)) {
    return new ProviderError(`Invalid API key for ${label}. Check the key and try again.${suffix}`, 'auth', 401, status);
  }
  if (status === 403) {
    return new ProviderError(`${label} denied access (HTTP 403). Your key may lack permission for this model or region.${suffix}`, 'auth', 401, status);
  }
  if (status === 404 || looksLikeModel) {
    const m = opts.model ? `"${opts.model}"` : '';
    return new ProviderError(
      `Model ${m} not found on ${label}. Click "Fetch models" and pick one that is available to your key.${suffix}`.replace('  ', ' '),
      'model',
      400,
      status,
    );
  }
  if (status === 429) {
    return new ProviderError(`${label} rate limit or quota exceeded. Wait a moment, lower the batch size, or check your plan/billing.${suffix}`, 'rate', 429, status);
  }
  if (status === 413) {
    return new ProviderError(`${label} says the request is too large. Try fewer photos at once.${suffix}`, 'bad-request', 502, status);
  }
  if (status >= 500) {
    return new ProviderError(`${label} is having trouble right now (HTTP ${status}). Please try again shortly.${suffix}`, 'upstream', 502, status);
  }
  return new ProviderError(`${label} rejected the request (HTTP ${status}).${suffix}`, 'bad-request', 502, status);
}

export interface JsonRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  label: string;
  model?: string;
  apiKey?: string;
}

/** fetch + timeout + JSON parse + error mapping. Never logs headers or bodies. */
export async function requestJson<T = unknown>(req: JsonRequest, ctx: ProviderContext): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = ctx.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await ctx.fetchImpl(req.url, {
      method: req.method ?? (req.body === undefined ? 'GET' : 'POST'),
      headers: {
        accept: 'application/json',
        ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...req.headers,
      },
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (controller.signal.aborted) {
      throw new ProviderError(`${req.label} did not respond within ${Math.round(timeoutMs / 1000)}s. Try again or use a faster model.`, 'timeout', 504);
    }
    const reason = (err as Error)?.cause ? String(((err as Error).cause as Error).message ?? '') : String((err as Error)?.message ?? err);
    throw new ProviderError(`Could not reach ${req.label} at ${safeOrigin(req.url)}: ${reason}`, 'upstream', 502);
  }
  let text = '';
  try {
    text = await res.text();
  } catch (err) {
    clearTimeout(timer);
    if (controller.signal.aborted) {
      throw new ProviderError(`${req.label} did not respond within ${Math.round(timeoutMs / 1000)}s.`, 'timeout', 504);
    }
    throw new ProviderError(`Connection to ${req.label} was interrupted.`, 'upstream', 502);
  }
  clearTimeout(timer);
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (!res.ok) {
    throw mapHttpError(res.status, extractUpstreamMessage(json, text), req.label, { model: req.model, apiKey: req.apiKey });
  }
  if (json === undefined) {
    throw new ProviderError(`${req.label} returned a non-JSON response.`, 'upstream', 502, res.status);
  }
  return json as T;
}

function safeOrigin(url: string): string {
  try {
    const u = new URL(url);
    return u.origin;
  } catch {
    return 'the configured URL';
  }
}
