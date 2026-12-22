import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiHandler } from '../shared/api-handler';
import {
  HIFI_TICKET_TTL_MS,
  createHifiTicket,
  normalizeHifiWorkerUrl,
  verifyHifiTicket,
} from '../shared/hifi-ticket';

const SECRET = 'unit-test-hifi-secret-0123456789abcdef';
const PASSCODE = 'test-reader-passcode-2026';

test('hifi tickets verify only with the right secret and before expiry', async () => {
  const now = 1_800_000_000_000;
  const { ticket, expiresAt } = await createHifiTicket(SECRET, now);
  assert.equal(expiresAt, now + HIFI_TICKET_TTL_MS);
  assert.match(ticket, /^v1\.\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(await verifyHifiTicket(ticket, SECRET, now + 1000), true);
  assert.equal(await verifyHifiTicket(ticket, `${SECRET}x`, now + 1000), false);
  assert.equal(await verifyHifiTicket(ticket, SECRET, expiresAt + 1), false);
  const [v, exp, nonce, sig] = ticket.split('.');
  assert.equal(await verifyHifiTicket(`${v}.${Number(exp) + 1}.${nonce}.${sig}`, SECRET, now), false);
  assert.equal(await verifyHifiTicket('garbage', SECRET, now), false);
  await assert.rejects(() => createHifiTicket('short-secret', now));
});

test('hifi worker URL normalisation rejects unsafe values', () => {
  assert.equal(normalizeHifiWorkerUrl('https://hifi.example.com/'), 'https://hifi.example.com');
  assert.equal(normalizeHifiWorkerUrl('http://127.0.0.1:8765/base/'), 'http://127.0.0.1:8765/base');
  assert.equal(normalizeHifiWorkerUrl('javascript:alert(1)'), null);
  assert.equal(normalizeHifiWorkerUrl('https://user:pw@hifi.example.com'), null);
  assert.equal(normalizeHifiWorkerUrl('https://hifi.example.com/?x=1'), null);
  assert.equal(normalizeHifiWorkerUrl(''), null);
});

test('hifi ticket route requires unlock and server configuration', async () => {
  const handler = createApiHandler();
  const env = {
    READER_ACCESS_PASSCODE: PASSCODE,
    HIFI_WORKER_URL: 'https://hifi.example.com/',
    HIFI_WORKER_SECRET: SECRET,
  };
  const ticketUrl = 'https://temporalsync.online/api/reader/hifi/ticket';

  const locked = await handler(new Request(ticketUrl), env, { clientIp: '10.1.0.1' });
  assert.equal(locked.status, 401);

  const unlock = await handler(
    new Request('https://temporalsync.online/api/reader/auth', {
      method: 'POST',
      headers: { Origin: 'https://temporalsync.online', 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: PASSCODE }),
    }),
    env,
    { clientIp: '10.1.0.1' },
  );
  assert.equal(unlock.status, 200);
  const cookie = (unlock.headers.get('Set-Cookie') || '').split(';')[0];

  const foreign = await handler(
    new Request(ticketUrl, { headers: { Cookie: cookie, Origin: 'https://evil.example' } }),
    env,
    { clientIp: '10.1.0.1' },
  );
  assert.equal(foreign.status, 403);

  const unconfigured = await handler(
    new Request(ticketUrl, { headers: { Cookie: cookie } }),
    { READER_ACCESS_PASSCODE: PASSCODE, HIFI_WORKER_URL: 'https://hifi.example.com', HIFI_WORKER_SECRET: 'short' },
    { clientIp: '10.1.0.1' },
  );
  assert.equal(unconfigured.status, 503);

  const ok = await handler(new Request(ticketUrl, { headers: { Cookie: cookie } }), env, { clientIp: '10.1.0.1' });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Cache-Control'), 'private, no-store');
  const body = await ok.json() as { workerUrl: string; ticket: string; expiresAt: number };
  assert.equal(body.workerUrl, 'https://hifi.example.com');
  assert.equal(await verifyHifiTicket(body.ticket, SECRET), true);
  assert.ok(body.expiresAt > Date.now());

  const wrongMethod = await handler(new Request(ticketUrl, { method: 'POST', headers: { Cookie: cookie } }), env);
  assert.equal(wrongMethod.status, 405);

  const badPreflight = await handler(
    new Request(ticketUrl, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }),
    env,
    { clientIp: '10.1.0.1' },
  );
  assert.equal(badPreflight.status, 403);
});
