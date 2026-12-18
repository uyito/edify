/** "Connect with OpenRouter": OAuth PKCE login so users don't have to paste an API key. */
const CHANNEL = 'edify.openrouter.channel';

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

/** Keep the editing tab alive. Only the one-time code crosses windows. */
export async function startOpenRouterLogin(): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Login needs a secure page (https or localhost). Paste an OpenRouter key instead.');
  }
  const popup = window.open('about:blank', '_blank', 'popup,width=600,height=760');
  if (!popup) throw new Error('Allow pop-ups for Edify or paste your OpenRouter key.');
  popup.opener = null;
  const channelName = CHANNEL + crypto.randomUUID();
  const channel = new BroadcastChannel(channelName);
  try {
    popup.sessionStorage.setItem(CHANNEL, channelName);
    const { authUrl } = await jsonOrThrow<{ authUrl: string }>(
      await fetch('/api/openrouter/config'),
      "Can't reach the Edify server to start the login.",
    );
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const url = new URL(authUrl);
    url.searchParams.set('callback_url', `${location.origin}/`);
    url.searchParams.set('code_challenge', base64Url(new Uint8Array(digest)));
    url.searchParams.set('code_challenge_method', 'S256');
    const code = await new Promise<string>((resolve, reject) => {
      const timer = window.setInterval(() => {
        if (popup.closed) {
          clearInterval(timer);
          reject(new Error('Login cancelled.'));
        }
      }, 500);
      channel.onmessage = ({ data }) => {
        clearInterval(timer);
        resolve(data);
      };
      popup.location.replace(url.toString());
    });
    popup.close();
    return await exchange(code, verifier);
  } finally {
    channel.close();
    popup.close();
  }
}

export function returnLoginCode(): boolean {
  const code = new URLSearchParams(location.search).get('code');
  if (!code) return false;
  const name = sessionStorage.getItem(CHANNEL);
  if (!name) return false;
  sessionStorage.removeItem(CHANNEL);
  history.replaceState(null, '', location.pathname);
  const channel = new BroadcastChannel(name);
  channel.postMessage(code);
  channel.close();
  return true;
}

async function exchange(code: string, codeVerifier: string): Promise<string> {
  const res = await fetch('/api/openrouter/exchange', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, codeVerifier }),
  });
  const { key } = await jsonOrThrow<{ key: string }>(res, 'OpenRouter login could not be completed. Please try again.');
  return key;
}
