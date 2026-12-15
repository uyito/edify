import type {
  AnalyzeRequest,
  AnalyzeResponse,
  GenerateBackgroundResponse,
  ProviderConfig,
  ProviderInfo,
  SegmentResponse,
} from '../../shared/types';

export class ApiRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiRequestError("Can't reach the Edify server. Make sure it is running.", 0);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg =
      json && typeof json === 'object' && typeof (json as { error?: unknown }).error === 'string'
        ? (json as { error: string }).error
        : res.status === 413
          ? 'The request was too large for the server.'
          : res.status >= 500 && !text
            ? "Can't reach the Edify server. Make sure it is running."
            : `Request failed (${res.status} ${res.statusText || 'error'})`;
    throw new ApiRequestError(msg, res.status);
  }
  if (json === null) throw new ApiRequestError('The server returned an empty or invalid response.', res.status);
  return json as T;
}

export const api = {
  providers: () => request<ProviderInfo[]>('/api/providers'),
  models: (provider: ProviderConfig) => request<{ models: string[] }>('/api/providers/models', { provider }),
  test: (provider: ProviderConfig) => request<{ ok: boolean; message: string }>('/api/providers/test', { provider }),
  analyze: (req: AnalyzeRequest, signal?: AbortSignal) => request<AnalyzeResponse>('/api/analyze', req, signal),
  segment: (imageBase64: string) => request<SegmentResponse>('/api/segment', { imageBase64 }),
  generateBackground: (provider: ProviderConfig, prompt: string, width: number, height: number) =>
    request<GenerateBackgroundResponse>('/api/background/generate', { provider, prompt, width, height }),
};

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
