const READER_UNLOCK_HINT_KEY = 'ts-reader-unlocked';
const READER_AUTH_EVENT = 'ts-reader-auth-change';

export interface ReaderAuthStatus {
  authenticated: boolean;
  configured: boolean;
}

export class ReaderUnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = 'Reader access requires unlock.') {
    super(message);
    this.name = 'ReaderUnauthorizedError';
  }
}

export interface ReaderAuthChangeDetail {
  unlocked: boolean;
}

export function hasReaderUnlockHint(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(READER_UNLOCK_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setReaderUnlockHint(unlocked: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      if (unlocked) localStorage.setItem(READER_UNLOCK_HINT_KEY, '1');
      else localStorage.removeItem(READER_UNLOCK_HINT_KEY);
    }
  } catch {
    // Ignore storage restriction errors.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ReaderAuthChangeDetail>(READER_AUTH_EVENT, { detail: { unlocked } }));
  }
}

export function subscribeReaderAuthChange(listener: (detail: ReaderAuthChangeDetail) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onAuthEvent = (event: Event) => {
    const detail = (event as CustomEvent<Partial<ReaderAuthChangeDetail>>).detail;
    listener({ unlocked: typeof detail?.unlocked === 'boolean' ? detail.unlocked : hasReaderUnlockHint() });
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === READER_UNLOCK_HINT_KEY) {
      listener({ unlocked: hasReaderUnlockHint() });
    }
  };
  window.addEventListener(READER_AUTH_EVENT, onAuthEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(READER_AUTH_EVENT, onAuthEvent);
    window.removeEventListener('storage', onStorage);
  };
}

export async function fetchReaderAuthStatus(): Promise<ReaderAuthStatus> {
  const response = await fetch('/api/reader/auth', {
    credentials: 'same-origin',
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new Error('Failed to check Paper Reader authorization');
  }
  const data = (await response.json()) as Partial<ReaderAuthStatus>;
  const status: ReaderAuthStatus = {
    authenticated: Boolean(data.authenticated),
    configured: Boolean(data.configured),
  };
  setReaderUnlockHint(status.authenticated);
  return status;
}

export async function unlockReader(passcode: string): Promise<void> {
  const response = await fetch('/api/reader/auth', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    let message = 'Unable to unlock Paper Reader.';
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Keep fallback message.
    }
    throw new Error(message);
  }
  setReaderUnlockHint(true);
}

export async function lockReader(): Promise<void> {
  try {
    await fetch('/api/reader/auth', {
      method: 'DELETE',
      credentials: 'same-origin',
      signal: AbortSignal.timeout(8_000),
    });
  } finally {
    setReaderUnlockHint(false);
  }
}
