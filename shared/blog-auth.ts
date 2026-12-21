export const BLOG_ADMIN_SESSION_COOKIE = 'ts_blog_admin_session';
export const BLOG_ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const BLOG_ADMIN_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function importSessionKey(
  passcode: string,
  usage: 'sign' | 'verify',
  sessionSecret?: string,
): Promise<CryptoKey> {
  const secret = sessionSecret?.trim();
  if (secret) {
    const passcodeDigest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      encoder.encode(`ts-blog-admin-key:${passcode}`),
    );
    const masterKey = await globalThis.crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const derived = await globalThis.crypto.subtle.sign(
      'HMAC',
      masterKey,
      encoder.encode(`ts-blog-admin-session-key-v1:${toHex(new Uint8Array(passcodeDigest))}`),
    );
    return globalThis.crypto.subtle.importKey(
      'raw',
      derived,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      [usage],
    );
  }
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(passcode),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length).trim();
    }
  }
  return null;
}

export async function verifyBlogAdminPasscode(candidate: string, expected: string): Promise<boolean> {
  if (!expected.trim() || !candidate) return false;
  const [candidateDigest, expectedDigest] = await Promise.all([
    globalThis.crypto.subtle.digest('SHA-256', encoder.encode(`ts-blog-admin-passcode:${candidate}`)),
    globalThis.crypto.subtle.digest('SHA-256', encoder.encode(`ts-blog-admin-passcode:${expected}`)),
  ]);
  const a = new Uint8Array(candidateDigest);
  const b = new Uint8Array(expectedDigest);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function createBlogAdminSessionToken(
  passcode: string,
  nowMs = Date.now(),
  sessionSecret?: string,
): Promise<string> {
  const issuedAt = Math.floor(nowMs);
  const expiresAt = issuedAt + BLOG_ADMIN_SESSION_TTL_MS;
  const payload = `${issuedAt}.${expiresAt}`;
  const key = await importSessionKey(passcode, 'sign', sessionSecret);
  const signature = await globalThis.crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`ts-blog-admin-session-v1:${payload}`),
  );
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifyBlogAdminSessionCookie(
  cookieHeader: string | null,
  passcode: string,
  nowMs = Date.now(),
  sessionSecret?: string,
): Promise<boolean> {
  if (!passcode.trim() || !cookieHeader) return false;
  const token = parseCookieValue(cookieHeader, BLOG_ADMIN_SESSION_COOKIE);
  if (!token) return false;

  const segments = token.split('.');
  if (segments.length !== 3) return false;
  const [issuedStr, expiresStr, sigStr] = segments;
  if (!/^\d+$/.test(issuedStr) || !/^\d+$/.test(expiresStr)) return false;

  const issuedAt = Number(issuedStr);
  const expiresAt = Number(expiresStr);
  if (
    !Number.isSafeInteger(issuedAt) ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= nowMs ||
    issuedAt > nowMs + 60_000 ||
    expiresAt <= issuedAt
  ) {
    return false;
  }

  const sigBytes = fromBase64Url(sigStr);
  if (!sigBytes) return false;

  const key = await importSessionKey(passcode, 'verify', sessionSecret);
  return globalThis.crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes,
    encoder.encode(`ts-blog-admin-session-v1:${issuedStr}.${expiresStr}`),
  );
}

export function buildBlogAdminSessionCookie(token: string, secure: boolean): string {
  return `${BLOG_ADMIN_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${BLOG_ADMIN_SESSION_MAX_AGE_SECONDS}${secure ? '; Secure' : ''}`;
}

export function buildClearBlogAdminSessionCookie(secure: boolean): string {
  return `${BLOG_ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}
