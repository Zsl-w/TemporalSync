/**
 * Short-lived, HMAC-signed tickets that let an unlocked Paper Reader session talk
 * directly to the self-hosted BabelDOC worker (services/babeldoc-worker) without
 * routing multi-megabyte PDFs through the serverless API.
 *
 * Format: `v1.<expiresAtMs>.<nonce>.<base64url(HMAC-SHA256(secret, "ts-hifi-ticket-v1:<exp>.<nonce>"))>`
 * The worker verifies the same format in Python (services/babeldoc-worker/ticket.py).
 */

export const HIFI_TICKET_TTL_MS = 2 * 60 * 60 * 1000;
export const HIFI_SECRET_MIN_LENGTH = 32;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function importKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

export function isUsableHifiSecret(secret: string | undefined): secret is string {
  return typeof secret === 'string' && secret.trim().length >= HIFI_SECRET_MIN_LENGTH;
}

/** Normalises the configured worker base URL; returns null when it is not a safe http(s) origin + path. */
export function normalizeHifiWorkerUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

export async function createHifiTicket(
  secret: string,
  nowMs = Date.now(),
  ttlMs = HIFI_TICKET_TTL_MS,
): Promise<{ ticket: string; expiresAt: number }> {
  if (!isUsableHifiSecret(secret)) throw new Error('HIFI_WORKER_SECRET must be at least 32 characters.');
  const expiresAt = Math.floor(nowMs + ttlMs);
  const nonceBytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(nonceBytes);
  const nonce = toBase64Url(nonceBytes);
  const key = await importKey(secret.trim(), 'sign');
  const signature = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`ts-hifi-ticket-v1:${expiresAt}.${nonce}`),
  );
  return { ticket: `v1.${expiresAt}.${nonce}.${toBase64Url(new Uint8Array(signature))}`, expiresAt };
}

/** Reference verifier (the worker has an equivalent Python implementation). */
export async function verifyHifiTicket(ticket: string, secret: string, nowMs = Date.now()): Promise<boolean> {
  if (!isUsableHifiSecret(secret) || typeof ticket !== 'string' || ticket.length > 256) return false;
  const parts = ticket.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const [, expStr, nonce, sig] = parts;
  if (!/^\d{1,16}$/.test(expStr) || !/^[A-Za-z0-9_-]{8,32}$/.test(nonce)) return false;
  const expiresAt = Number(expStr);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowMs || expiresAt > nowMs + HIFI_TICKET_TTL_MS + 60_000) {
    return false;
  }
  const sigBytes = fromBase64Url(sig);
  if (!sigBytes) return false;
  const key = await importKey(secret.trim(), 'verify');
  return globalThis.crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    encoder.encode(`ts-hifi-ticket-v1:${expStr}.${nonce}`),
  );
}
