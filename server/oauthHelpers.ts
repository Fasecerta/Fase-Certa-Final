import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

export interface PendingOAuthStateEntry {
  nonceHash: string;
  channel: string;
  shopDomain?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __voltOauthPendingStates?: Map<string, PendingOAuthStateEntry>;
};

const pendingStates = (globalStore.__voltOauthPendingStates ??= new Map());

export const STATE_COOKIE_NAME = 'oauth_state_nonce';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin();
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath: string): string {
  const cleanPath = callbackPath.startsWith('/') ? callbackPath : `/${callbackPath}`;
  return `${getAppUrl()}${cleanPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(
  channel: string,
  shopDomain?: string
): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(24).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    channel,
    shopDomain,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  expectedChannel: string
): PendingOAuthStateEntry | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return null;
  if (entry.channel !== expectedChannel) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderOAuthCallbackHtml(
  success: boolean,
  channel: string,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', channel }
    : { type: 'OAUTH_AUTH_ERROR', channel, error: errorMessage || 'Falha na autenticação' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusTitle = success
    ? 'Integração conectada com sucesso'
    : 'Não foi possível concluir a integração';
  const statusDetail = success
    ? 'Você pode fechar esta janela. O VoltStore ERP atualizará o status automaticamente.'
    : errorMessage || 'Feche esta janela e tente novamente.';

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(statusTitle)}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #0B1F3A; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      .box { background: #102A4C; border: 1px solid #1E467A; border-radius: 16px; padding: 28px; max-width: 420px; }
      h1 { font-size: 18px; margin: 0 0 8px; color: #FACC15; }
      p { font-size: 14px; color: #cbd5e1; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="box">
      <h1>${escapeHtml(statusTitle)}</h1>
      <p>${escapeHtml(statusDetail)}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          setTimeout(function () { window.close(); }, 350);
        } else {
          window.location.href = '/dashboard/marketplaces';
        }
      })();
    </script>
  </body>
</html>`;
}
