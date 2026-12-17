/** "Connect with OpenRouter": OAuth PKCE login so users don't have to paste an API key. */
const VERIFIER_KEY = 'edify.openrouter.verifier';

function base64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function jsonOrThrow<T>(res: Response, fallback: string): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* handled below */
  }
  if (!res.ok || !body) {
    const msg = body && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : fallback;
    throw new Error(msg);
  }
  return body as T;
}

/** Sends the browser to OpenRouter's login page. Resolves only if the redirect could not start. */
export async function startOpenRouterLogin(): Promise<void> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Login needs a secure page (https or localhost). Paste an OpenRouter key instead.');
  }
  const { authUrl } = await jsonOrThrow<{ authUrl: string }>(
    await fetch('/api/openrouter/config'),
    "Can't reach the Edify server to start the login.",
  );
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const url = new URL(authUrl);
  url.searchParams.set('callback_url', `${location.origin}/`);
  url.searchParams.set('code_challenge', base64Url(new Uint8Array(digest)));
  url.searchParams.set('code_challenge_method', 'S256');
  location.assign(url.toString());
}

/** True when this page load is the redirect back from OpenRouter. */
export function hasPendingOpenRouterLogin(): boolean {
  try {
    return new URLSearchParams(location.search).has('code') && !!sessionStorage.getItem(VERIFIER_KEY);
  } catch {
    return false;
  }
}

/** Finishes the login after the redirect back: swaps the one-time code for the user's key. */
export async function completeOpenRouterLogin(): Promise<string> {
  const params = new URLSearchParams(location.search);
  const code = params.get('code') ?? '';
  const codeVerifier = sessionStorage.getItem(VERIFIER_KEY) ?? '';
  // The code is single-use: clear it from the address bar and storage before anything else.
  sessionStorage.removeItem(VERIFIER_KEY);
  params.delete('code');
  const qs = params.toString();
  history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  const res = await fetch('/api/openrouter/exchange', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, codeVerifier }),
  });
  const { key } = await jsonOrThrow<{ key: string }>(res, 'OpenRouter login could not be completed. Please try again.');
  return key;
}
