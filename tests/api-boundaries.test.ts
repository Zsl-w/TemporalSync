import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { onRequest } from '../node-functions/api/[[default]]';
import { parseAINews, parseAIHotTopics, parseNewsCards, getAvatarUrl } from '../shared/ai-news';
import { parseExplainInput, parseTutorInput, parseConcept, parseConceptJson, stripMarkdownCodeFences } from '../shared/lexora-validation';
import { createApiHandler, handleApiRequest } from '../shared/api-handler';
import { createInMemoryBlogStore } from '../shared/blog-store';
import { fetchNews, getCachedNews } from '../src/services/newsService';

const item = { id: '1', title: 'Title', summary: 'Summary', source: { name: 'Lab' }, links: { original: 'https://example.com/article', aihot: 'https://example.com/1' }, discoveredAt: '2026-10-01T00:00:00Z' };

test('invalid upstream records cannot break cards or introduce executable links', () => {
  const cards = parseAINews({ items: [null, { ...item, links: { original: 'javascript:alert(1)', aihot: '' } }, item] });
  assert.equal(cards.length, 1);
  assert.deepEqual(parseNewsCards(cards), cards);
  assert.throws(() => parseAINews({ items: [{ ...item, discoveredAt: 'bad date' }] }));
  assert.throws(() => parseNewsCards([{ ...cards[0], summary: null }]));
  assert.throws(() => parseAIHotTopics({ items: [{ ...item, latestAt: item.discoveredAt, sourceNames: ['Lab'], sourceCount: -1, signalCount: 2 }] }));
});

test('Lexora validates input types, limits and model output before rendering', () => {
  for (const value of [null, [], { query: 123 }, { query: ' ' }, { query: 'x'.repeat(2001) }]) assert.throws(() => parseExplainInput(value));
  assert.equal(parseExplainInput({ query: '  MRI  ' }).query, 'MRI');
  assert.throws(() => parseTutorInput({ question: 'What?', conceptEnglish: {} }));
  assert.throws(() => parseConcept({ id: 'bad', deepExplanation: null }));
});

test('Node entry rejects wrong methods and malformed bodies without upstream requests', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('Must not call upstream'); };
  try {
    for (const [path, method, body, expected] of [
      ['/api/ai-news', 'POST', '{}', 405], ['/api/neuro-feed', 'OPTIONS', undefined, 204],
      ['/api/lexora/explain', 'POST', 'null', 400], ['/api/lexora/explain', 'POST', '{"query":123}', 400],
      ['/api/lexora/tutor', 'POST', '{"question":[]}', 400], ['/api/unknown', 'GET', undefined, 404],
    ] as const) {
      const response = await onRequest({ request: new Request(`https://example.com${path}`, { method, body }), env: { DEEPSEEK_API_KEY: 'test-only' }, params: {} });
      assert.equal(response.status, expected, path);
    }
    assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('Node entry validates AI HOT JSON and supplies an upstream timeout', async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  let broken = false;
  globalThis.fetch = async (_url, init) => {
    assert.ok(init?.signal);
    return Response.json(broken ? { items: [{ ...item, title: null }] } : { items: [item] });
  };
  try {
    const context = { request: new Request('https://example.com/api/ai-news'), env: {}, params: {} };
    const good = await onRequest(context);
    assert.equal(good.status, 200);
    assert.equal((await good.json()).length, 1);
    broken = true;
    assert.equal((await onRequest(context)).status, 200, 'fresh cache avoids broken upstream');
    now += 5 * 60 * 1000;
    const stale = await onRequest(context);
    assert.equal(stale.status, 200);
    assert.equal(stale.headers.get('X-Cache'), 'STALE');
    now += 24 * 60 * 60 * 1000 + 1;
    noStore(await onRequest(context), 502);
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});

test('Timeline cache expires and concurrent reloads share one request', async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = originalNow();
  let calls = 0;
  Date.now = () => now;
  globalThis.fetch = async () => { calls += 1; return Response.json(parseAINews({ items: [item] })); };
  try {
    await Promise.all([fetchNews(), fetchNews()]);
    assert.equal(calls, 1);
    assert.ok(getCachedNews());
    now += 5 * 60 * 1000 + 1;
    assert.equal(getCachedNews(), null);
    await fetchNews();
    assert.equal(calls, 2);
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});

const concept = { id: 'mri', domain: 'Medicine', english: 'MRI', chinese: '磁共振', pronunciation: '/mri/', conciseDefinition: '定义', deepExplanation: ['说明'], relations: [{ id: 'physics', type: 'prerequisite', english: 'Physics', chinese: '物理' }] };
const credentials = { DEEPSEEK_API_KEY: 'test-only' };
const completion = (text: string) => Response.json({ choices: [{ message: { content: text } }] });
function request(path: string, body?: unknown, headers?: HeadersInit): Request {
  return new Request(`https://example.com/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers,
  });
}
function noStore(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
}

test('health, method dispatch, OPTIONS, retirement and unknown routes are consistent', async () => {
  const handler = createApiHandler({ clock: () => 0, runtime: 'test' });
  const health = await handler(request('health'));
  noStore(health, 200);
  assert.deepEqual(await health.json(), { ok: true, runtime: 'test', timestamp: '1970-01-01T00:00:00.000Z' });
  assert.equal((await (await handleApiRequest(request('health'), {}, { runtime: 'edgeone' })).json()).runtime, 'edgeone');
  for (const [route, method] of [['health', 'GET'], ['neuro-feed', 'GET'], ['ai-news', 'GET'], ['ai-hot-topics', 'GET'], ['blogs', 'GET, POST'], ['blogs/admin/auth', 'GET, POST, DELETE'], ['blogs/admin/gc-media', 'POST'], ['blogs/admin/rebuild-index', 'POST'], ['blogs/media', 'POST'], ['blogs/media/1234-abcd.png', 'GET'], ['blogs/sample-post', 'GET, PUT, DELETE'], ['lexora/explain', 'POST'], ['lexora/tutor', 'POST'], ['content-studio/generate', 'POST']]) {
    const wrong = await handler(new Request(`https://example.com/api/${route}`, { method: 'PATCH' }));
    noStore(wrong, 405);
    assert.equal(wrong.headers.get('Allow'), `${method}, OPTIONS`);
    const options = await handler(new Request(`https://example.com/api/${route}`, { method: 'OPTIONS', headers: { Origin: 'https://example.com' } }));
    noStore(options, 204);
    assert.equal(options.headers.get('Allow'), `${method}, OPTIONS`);
    assert.equal(options.headers.get('Access-Control-Allow-Origin'), 'https://example.com');
    assert.equal(options.headers.get('Vary'), 'Origin');
    assert.equal(options.headers.get('Access-Control-Allow-Methods'), `${method}, OPTIONS`);
    assert.equal(options.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
  }
  noStore(await handler(request('missing')), 404);
  noStore(await handler(request('content-studio/generate', {})), 410);
  const bare = await handler(new Request('https://example.com/api/health', { method: 'OPTIONS' }));
  assert.equal(bare.headers.get('Access-Control-Allow-Origin'), null);
});

test('Lexora rejects malformed, oversized and invalid input before upstream access', async () => {
  let calls = 0;
  const handler = createApiHandler({ fetcher: async () => { calls++; throw new Error('unexpected'); } });
  for (const raw of ['{', 'null', '{"query":123}', '{"query":""}']) {
    noStore(await handler(new Request('https://example.com/api/lexora/explain', { method: 'POST', body: raw }), credentials), 400);
  }
  noStore(await handler(request('lexora/explain', { query: '中'.repeat(12000) }), credentials), 413);
  for (const [field, cap] of [['conceptEnglish', 200], ['conceptChinese', 200], ['conciseDefinition', 1200]] as const) {
    assert.equal(parseTutorInput({ question: ' Q ', [field]: 'x'.repeat(cap) }).question, 'Q');
    assert.throws(() => parseTutorInput({ question: 'Q', [field]: 'x'.repeat(cap + 1) }));
    noStore(await handler(request('lexora/tutor', { question: 'Q', [field]: 'x'.repeat(cap + 1) }), credentials), 400);
  }
  noStore(await handler(request('lexora/tutor', { question: 'x'.repeat(2001) }), credentials), 400);
  assert.equal(calls, 0);
});

test('Lexora enforces origins for POST and preflight and accepts same-origin, proxy and allowlisted origins', async () => {
  let calls = 0;
  const handler = createApiHandler({ fetcher: async () => { calls++; return completion('回答'); } });
  for (const method of ['POST', 'OPTIONS']) {
    for (const origin of ['https://evil.example', 'not a URL', 'null', '']) {
      const response = await handler(new Request('https://example.com/api/lexora/tutor', {
        method, headers: { Origin: origin }, ...(method === 'POST' ? { body: '{"question":"Q"}' } : {}),
      }), credentials);
      noStore(response, 403);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
    }
  }
  assert.equal(calls, 0);
  const edgeoneHandler = createApiHandler({ runtime: 'edgeone', fetcher: async () => { calls++; return completion('回答'); } });
  const expressHandler = createApiHandler({ runtime: 'express', fetcher: async () => { calls++; return completion('回答'); } });
  for (const [url, headers, env, target] of [
    ['https://example.com', { Origin: 'https://example.com' }, credentials, handler],
    ['https://example.com', { Origin: 'https://allowed.example' }, { ...credentials, ALLOWED_ORIGINS: 'https://another.example, https://allowed.example' }, handler],
    ['http://internal:3000', { Origin: 'https://public.example', 'X-Forwarded-Host': 'public.example', 'X-Forwarded-Proto': 'https' }, credentials, edgeoneHandler],
    ['http://internal:3000', { Origin: 'https://public.example', Host: 'public.example' }, credentials, handler],
  ] as const) {
    noStore(await target(new Request(`${url}/api/lexora/tutor`, { method: 'POST', headers, body: '{"question":"Q"}' }), env), 200);
  }
  assert.equal(calls, 4);
  // Express runtime must NOT trust spoofed forwarded-host headers.
  noStore(await expressHandler(new Request('http://internal:3000/api/lexora/tutor', {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'X-Forwarded-Host': 'evil.example', 'X-Forwarded-Proto': 'https' },
    body: '{"question":"Q"}',
  }), credentials), 403);
  assert.equal(calls, 4);
});

test('clientIp trust is scoped strictly by runtime (express vs edgeone)', async () => {
  const expressHandler = createApiHandler({
    runtime: 'express',
    lexoraRateLimit: { maxRequests: 1, windowMs: 60_000 },
    fetcher: async () => completion('ok'),
  });
  noStore(await expressHandler(
    request('lexora/tutor', { question: 'Q' }, { 'eo-connecting-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }),
    credentials,
    { clientIp: '9.9.9.9' },
  ), 200);
  // Changing spoofed headers must NOT bypass rate limit for the same socket clientIp.
  noStore(await expressHandler(
    request('lexora/tutor', { question: 'Q' }, { 'eo-connecting-ip': '3.3.3.3', 'cf-connecting-ip': '4.4.4.4', 'x-real-ip': '5.5.5.5', 'x-forwarded-for': '6.6.6.6' }),
    credentials,
    { clientIp: '9.9.9.9' },
  ), 429);

  const edgeoneHandler = createApiHandler({
    runtime: 'edgeone',
    lexoraRateLimit: { maxRequests: 1, windowMs: 60_000 },
    fetcher: async () => completion('ok'),
  });
  noStore(await edgeoneHandler(
    request('lexora/tutor', { question: 'Q' }, { 'eo-connecting-ip': '8.8.8.8', 'x-forwarded-for': '1.2.3.4' }),
    credentials,
    { clientIp: 'fallback-ip' },
  ), 200);
  // Changing x-forwarded-for must NOT bypass rate limit for the same eo-connecting-ip.
  noStore(await edgeoneHandler(
    request('lexora/tutor', { question: 'Q' }, { 'eo-connecting-ip': '8.8.8.8', 'x-forwarded-for': '9.8.7.6' }),
    credentials,
    { clientIp: 'other-fallback' },
  ), 429);
  noStore(await edgeoneHandler(
    request('lexora/tutor', { question: 'Q' }, { 'eo-connecting-ip': '7.7.7.7' }),
    credentials,
  ), 200);
});

test('Lexora sliding window is shared across routes, isolated per IP and expires at the boundary', async () => {
  let now = 0;
  const handler = createApiHandler({ clock: () => now, lexoraRateLimit: { maxRequests: 2, windowMs: 10000 }, fetcher: async () => completion(JSON.stringify(concept)) });
  const headers = { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' };
  noStore(await handler(request('lexora/explain', { query: 'MRI' }, headers), credentials), 200);
  now = 1000;
  noStore(await handler(request('lexora/tutor', { question: 'Q' }, headers), credentials), 200);
  const blocked = await handler(request('lexora/tutor', { question: 'Q' }, headers), credentials);
  noStore(blocked, 429);
  assert.equal(blocked.headers.get('Retry-After'), '9');
  noStore(await handler(request('lexora/tutor', { question: 'Q' }, { 'eo-connecting-ip': 'other', ...headers }), credentials), 200);
  now = 10000;
  noStore(await handler(request('lexora/tutor', { question: 'Q' }, headers), credentials), 200);
  noStore(await handler(request('lexora/tutor', { question: 'Q' }, headers), credentials), 429);
  now = 11000;
  noStore(await handler(request('lexora/tutor', { question: 'Q' }, headers), credentials), 200);
});

test('explain strips fences and extra fields, uses token budget and caches normalized queries for one hour', async () => {
  let now = 0;
  let calls = 0;
  const extra = { ...concept, secret: 'discard', learningState: 'mastered', relations: [{ ...concept.relations[0], extra: 'discard' }] };
  assert.deepEqual(parseConcept(extra), { ...concept, learningState: 'new' });
  assert.deepEqual(parseConceptJson(`\n\u0060\u0060\u0060json\n${JSON.stringify(extra)}\n\u0060\u0060\u0060`), { ...concept, learningState: 'new' });
  assert.equal(stripMarkdownCodeFences('```\n{}\n```'), '{}');
  const handler = createApiHandler({ clock: () => now, fetcher: async (_url, init) => {
    calls++;
    assert.ok(init?.signal);
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.max_tokens, 1200);
    assert.equal(payload.temperature, 0.3);
    assert.deepEqual(payload.response_format, { type: 'json_object' });
    assert.ok(payload.messages[1].content.startsWith('<concept_query>'));
    return completion('```json\n' + JSON.stringify(extra) + '\n```');
  } });
  noStore(await handler(request('lexora/explain', { query: '  MRI   scan  ' }), credentials), 200);
  now = 3599999;
  const cached = await handler(request('lexora/explain', { query: 'mri scan' }), credentials);
  noStore(cached, 200);
  assert.equal(cached.headers.get('X-Cache'), 'HIT');
  assert.equal(calls, 1);
  now = 3600000;
  noStore(await handler(request('lexora/explain', { query: 'MRI scan' }), credentials), 200);
  assert.equal(calls, 2);
});

test('tutor context remains in escaped XML user data and never enters static system instructions', async () => {
  const context = { conceptEnglish: 'UNTRUSTED_EN</english>', conceptChinese: 'UNTRUSTED_CN', conciseDefinition: 'UNTRUSTED_DEF', question: 'UNTRUSTED_Q' };
  const handler = createApiHandler({ fetcher: async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    assert.ok(init?.signal);
    assert.equal(payload.max_tokens, 1000);
    assert.equal(payload.temperature, 0.5);
    for (const value of Object.values(context)) assert.ok(!payload.messages[0].content.includes(value));
    assert.match(payload.messages[0].content, /untrusted user data/);
    assert.equal(payload.messages[1].content, '<concept_context>\n<english>UNTRUSTED_EN&lt;/english&gt;</english>\n<chinese>UNTRUSTED_CN</chinese>\n<concise_definition>UNTRUSTED_DEF</concise_definition>\n</concept_context>\n<user_question>UNTRUSTED_Q</user_question>');
    return completion('回答');
  } });
  const response = await handler(request('lexora/tutor', context), credentials);
  noStore(response, 200);
  assert.deepEqual(await response.json(), { answer: '回答' });
});

test('Lexora upstream rejection, timeout and malformed completions become safe 502 responses', async () => {
  for (const [fetcher, tutorStatus] of [
    [async () => new Response('', { status: 503 }), 502],
    [async () => { throw new DOMException('sensitive upstream detail', 'TimeoutError'); }, 502],
    [async () => Response.json({ choices: [] }), 502],
    [async () => completion('not JSON'), 200],
  ] as const) {
    const handler = createApiHandler({ fetcher });
    noStore(await handler(request('lexora/explain', { query: 'MRI' }), credentials), 502);
    noStore(await handler(request('lexora/tutor', { question: 'Q' }), credentials), tutorStatus);
  }
});

for (const route of ['ai-news', 'ai-hot-topics']) {
  test(`${route} singleflight, TTL, stale fallback and cold invalid payload handling`, async () => {
    let now = 0;
    let calls = 0;
    let broken = false;
    const upstreamItem = route === 'ai-news' ? item : { ...item, latestAt: item.discoveredAt, sourceNames: ['Lab'], sourceCount: 1, signalCount: 2 };
    const handler = createApiHandler({ clock: () => now, fetcher: async (_url, init) => {
      calls++;
      assert.ok(init?.signal);
      return Response.json(broken ? { items: [null] } : { items: [upstreamItem] });
    } });
    const results = await Promise.all([handler(request(route)), handler(request(route))]);
    assert.equal(calls, 1);
    for (const result of results) {
      assert.equal(result.status, 200);
      assert.match(result.headers.get('Cache-Control') || '', /stale-while-revalidate=300, stale-if-error=86400/);
      assert.equal(result.headers.get('X-Response-Time'), '0');
      assert.equal((await result.json()).length, 1);
    }
    now = 299999;
    await handler(request(route));
    assert.equal(calls, 1);
    now = 300000;
    await handler(request(route));
    assert.equal(calls, 2);
    broken = true;
    now += 300000;
    const stale = await handler(request(route));
    assert.equal(stale.status, 200);
    assert.equal(stale.headers.get('X-Cache'), 'STALE');
    assert.equal(stale.headers.get('Cache-Control'), 'public, max-age=30, stale-while-revalidate=300, stale-if-error=86400');
    now += 24 * 60 * 60 * 1000 + 1;
    noStore(await handler(request(route)), 502);
    const cold = createApiHandler({ fetcher: async () => Response.json({ items: [null] }) });
    noStore(await cold(request(route)), 502);
  });
}

test('blogs routes enforce admin auth, slim summaries, CRUD and media magic-byte checks', async () => {
  let now = Date.parse('2026-10-01T12:00:00.000Z');
  const store = createInMemoryBlogStore();
  const handler = createApiHandler({ clock: () => now, blogStore: store });
  const env = { BLOG_ADMIN_PASSCODE: 'super-secret-blog-pass' };

  // Unconfigured passcode returns 503 on POST and configured: false on GET
  const unconfGet = await handler(request('blogs/admin/auth'), {});
  noStore(unconfGet, 200);
  assert.deepEqual(await unconfGet.json(), { authenticated: false, configured: false });
  noStore(await handler(request('blogs/admin/auth', { passcode: 'anything' }), {}), 503);

  // Wrong passcode returns 401; valid passcode sets isolated HttpOnly cookie
  noStore(await handler(request('blogs/admin/auth', { passcode: 'wrong' }), env), 401);
  const authRes = await handler(request('blogs/admin/auth', { passcode: env.BLOG_ADMIN_PASSCODE }, { Origin: 'https://example.com' }), env);
  noStore(authRes, 200);
  const setCookie = authRes.headers.get('Set-Cookie') || '';
  assert.match(setCookie, /^ts_blog_admin_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);
  const cookie = setCookie.split(';')[0];

  const statusRes = await handler(request('blogs/admin/auth', undefined, { Cookie: cookie }), env);
  assert.deepEqual(await statusRes.json(), { authenticated: true, configured: true });

  // Unauthenticated / bad origin mutations are rejected
  noStore(await handler(request('blogs', { title: 'T', content: 'C' }), env), 401);
  noStore(await handler(request('blogs', { title: 'T', content: 'C' }, { Cookie: cookie, Origin: 'https://evil.example' }), env), 403);

  // Reserved / invalid IDs return 400
  noStore(await handler(request('blogs/admin'), env), 400);
  noStore(await handler(request('blogs/bad%20id'), env), 400);

  // Create post computes coverUrl, readTime, fallback summary, deduped tags
  const createRes = await handler(request('blogs', {
    id: 'hello-world',
    title: '  Hello World  ',
    content: '![cover](/api/blogs/media/1234-abcd.png)\n\nHello **markdown** world!',
    tags: ['AI', ' AI ', 'Neuro'],
    createdAt: '2026-09-01T00:00:00Z',
  }, { Cookie: cookie, Origin: 'https://example.com' }), env);
  noStore(createRes, 201);
  const created = await createRes.json();
  assert.equal(created.id, 'hello-world');
  assert.equal(created.title, 'Hello World');
  assert.equal(created.coverUrl, '/api/blogs/media/1234-abcd.png');
  assert.equal(created.readTime, '1 min read');
  assert.equal(created.summary, 'Hello markdown world!');
  assert.deepEqual(created.tags, ['AI', 'Neuro']);
  assert.equal(created.createdAt, '2026-09-01T00:00:00.000Z');

  // Oversized JSON body returns 413
  noStore(await handler(request('blogs', { title: 'Big', content: 'a'.repeat(520 * 1024) }, { Cookie: cookie }), env), 413);

  // Duplicate explicit ID on POST returns 409 Conflict
  noStore(await handler(request('blogs', {
    id: 'hello-world',
    title: 'Duplicate',
    content: 'Should fail',
  }, { Cookie: cookie, Origin: 'https://example.com' }), env), 409);

  // Public list returns slim summaries (no content) with public caching
  const listRes = await handler(request('blogs'), env);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.headers.get('Cache-Control'), 'public, s-maxage=60, max-age=30, stale-while-revalidate=300');
  const summaries = await listRes.json();
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].id, 'hello-world');
  assert.ok(!('content' in summaries[0]));

  // ?fresh=1 and admin cookie bypass cache
  assert.equal((await handler(request('blogs?fresh=1'), env)).headers.get('Cache-Control'), 'private, no-store');
  assert.equal((await handler(request('blogs', undefined, { Cookie: cookie }), env)).headers.get('Cache-Control'), 'private, no-store');

  // Public GET /:id returns full post with cache header
  const getRes = await handler(request('blogs/hello-world'), env);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('Cache-Control'), 'public, s-maxage=300, max-age=60, stale-while-revalidate=600');
  assert.match((await getRes.json()).content, /Hello \*\*markdown\*\* world!/);

  // PUT updates fields, preserves createdAt and existing coverUrl unless explicitly updated
  now += 60_000;
  const putRes = await handler(new Request('https://example.com/api/blogs/hello-world', {
    method: 'PUT',
    headers: { Cookie: cookie, Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Updated Title', content: 'Updated body text' }),
  }), env);
  noStore(putRes, 200);
  const updated = await putRes.json();
  assert.equal(updated.title, 'Updated Title');
  assert.equal(updated.coverUrl, '/api/blogs/media/1234-abcd.png');
  assert.equal(updated.createdAt, '2026-09-01T00:00:00.000Z');
  assert.equal(updated.updatedAt, new Date(now).toISOString());

  // Explicitly setting coverUrl: null clears the cover
  const clearCoverRes = await handler(new Request('https://example.com/api/blogs/hello-world', {
    method: 'PUT',
    headers: { Cookie: cookie, Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: JSON.stringify({ coverUrl: null }),
  }), env);
  noStore(clearCoverRes, 200);
  assert.equal((await clearCoverRes.json()).coverUrl, null);

  // Media upload rejects unauthenticated, SVG, spoofed MIME, and oversized bytes
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  noStore(await handler(new Request('https://example.com/api/blogs/media', {
    method: 'POST', headers: { 'Content-Type': 'image/png' }, body: pngBytes,
  }), env), 401);
  noStore(await handler(new Request('https://example.com/api/blogs/media', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/svg+xml' }, body: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  }), env), 400);
  noStore(await handler(new Request('https://example.com/api/blogs/media', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/jpeg' }, body: pngBytes,
  }), env), 400);
  noStore(await handler(new Request('https://example.com/api/blogs/media', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/png' }, body: new Uint8Array(4 * 1024 * 1024 + 1),
  }), env), 413);

  // Valid PNG upload & serve
  const uploadRes = await handler(new Request('https://example.com/api/blogs/media', {
    method: 'POST', headers: { Cookie: cookie, Origin: 'https://example.com', 'Content-Type': 'image/png' }, body: pngBytes,
  }), env);
  noStore(uploadRes, 201);
  const uploaded = await uploadRes.json();
  assert.match(uploaded.url, /^\/api\/blogs\/media\/\d+-[0-9a-f]{8}\.png$/);
  const mediaRes = await handler(new Request(`https://example.com${uploaded.url}`), env);
  assert.equal(mediaRes.status, 200);
  assert.equal(mediaRes.headers.get('Content-Type'), 'image/png');
  assert.equal(mediaRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(mediaRes.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.deepEqual(new Uint8Array(await mediaRes.arrayBuffer()), pngBytes);
  noStore(await handler(request('blogs/media/..%2Fsecret.png'), env), 400);
  noStore(await handler(request('blogs/media/9999-missing.png'), env), 404);

  // Admin gc-media deletes orphan images and keeps referenced ones
  await store.putMedia('1111-keep.png', pngBytes, 'image/png');
  await store.putMedia('2222-orphan.png', pngBytes, 'image/png');
  await handler(new Request('https://example.com/api/blogs/hello-world', {
    method: 'PUT',
    headers: { Cookie: cookie, Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: JSON.stringify({ coverUrl: '/api/blogs/media/1111-keep.png' }),
  }), env);
  noStore(await handler(new Request('https://example.com/api/blogs/admin/gc-media', { method: 'POST', headers: { Origin: 'https://example.com' } }), env), 401);
  const gcRes = await handler(new Request('https://example.com/api/blogs/admin/gc-media', {
    method: 'POST', headers: { Cookie: cookie, Origin: 'https://example.com' },
  }), env);
  noStore(gcRes, 200);
  const gcBody = await gcRes.json() as { deleted: string[]; kept: number; total: number };
  assert.equal(gcBody.deleted.includes('2222-orphan.png'), true);
  assert.equal(gcBody.deleted.includes('1111-keep.png'), false);
  assert.equal(await store.getMedia('1111-keep.png') !== null, true);
  assert.equal(await store.getMedia('2222-orphan.png'), null);

  // Admin rebuild-index returns count and ids
  const rebuildRes = await handler(new Request('https://example.com/api/blogs/admin/rebuild-index', {
    method: 'POST', headers: { Cookie: cookie, Origin: 'https://example.com' },
  }), env);
  noStore(rebuildRes, 200);
  assert.deepEqual(await rebuildRes.json(), { count: 1, ids: ['hello-world'] });

  // DELETE removes post and returns 404 on repeat
  const delRes = await handler(new Request('https://example.com/api/blogs/hello-world', {
    method: 'DELETE', headers: { Cookie: cookie, Origin: 'https://example.com' },
  }), env);
  noStore(delRes, 200);
  assert.deepEqual(await delRes.json(), { deleted: true, id: 'hello-world' });
  noStore(await handler(new Request('https://example.com/api/blogs/hello-world', {
    method: 'DELETE', headers: { Cookie: cookie, Origin: 'https://example.com' },
  }), env), 404);
  noStore(await handler(request('blogs/hello-world'), env), 404);

  // Logout clears cookie
  const logoutRes = await handler(new Request('https://example.com/api/blogs/admin/auth', {
    method: 'DELETE', headers: { Origin: 'https://example.com' },
  }), env);
  noStore(logoutRes, 200);
  assert.match(logoutRes.headers.get('Set-Cookie') || '', /Max-Age=0/);
});

test('neuro feed caching depends on every source being healthy and falls back to stale cache', async () => {
  for (const status of ['ready', 'stale', 'error'] as const) {
    const handler = createApiHandler({ neuroFeedLoader: async () => ({ items: [], fetchedAt: new Date(0).toISOString(), sources: [{ id: 'test', name: 'Test', kind: 'paper', status }] }) });
    const result = await handler(request('neuro-feed'));
    assert.equal(result.status, status === 'error' ? 503 : 200);
    assert.equal(result.headers.get('Cache-Control'), status === 'ready' ? 'public, s-maxage=300, max-age=60, stale-while-revalidate=300, stale-if-error=86400' : 'no-store');
  }
  noStore(await createApiHandler({ neuroFeedLoader: async () => { throw new Error('failure'); } })(request('neuro-feed')), 502);

  // Degraded refresh with warm cache returns STALE fallback with source status 'stale'
  let now = Date.parse('2026-10-01T02:00:00Z');
  let fail = false;
  const handler = createApiHandler({
    clock: () => now,
    neuroFeedLoader: async () => ({
      items: fail ? [] : [{
        id: 'p1', title: 'Good Paper', summary: 'S', source: 'J', link: 'https://doi.org/10.1/a',
        time: '2026-10-01T00:00:00Z', kind: 'paper' as const,
      }],
      fetchedAt: new Date(now).toISOString(),
      sources: [{ id: 'europe-pmc', name: 'Europe PMC', kind: 'paper' as const, status: fail ? 'error' as const : 'ready' as const }],
    }),
  });
  const ok = await handler(request('neuro-feed'));
  assert.equal(ok.status, 200);
  fail = true;
  now += 2 * 60 * 60 * 1000;
  const stale = await handler(request('neuro-feed'));
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.get('X-Cache'), 'STALE');
  const staleBody = await stale.json() as { items: unknown[]; sources: { status: string }[] };
  assert.equal(staleBody.items.length, 1);
  assert.equal(staleBody.sources[0].status, 'stale');

  // Re-check L2 when L1 expires before hitting upstream
  const { createInMemoryFeedCache } = await import('../shared/feed-cache');
  const l2 = createInMemoryFeedCache();
  let l2LoaderCalls = 0;
  let t = Date.parse('2026-10-01T02:00:00Z');
  const l2Handler = createApiHandler({
    clock: () => t,
    feedCacheStore: l2,
    neuroFeedLoader: async () => {
      l2LoaderCalls += 1;
      return {
        items: [{
          id: `p${l2LoaderCalls}`, title: `Paper ${l2LoaderCalls}`, summary: 'S', source: 'J',
          link: `https://doi.org/10.1/${l2LoaderCalls}`, time: new Date(t).toISOString(), kind: 'paper' as const,
        }],
        fetchedAt: new Date(t).toISOString(),
        sources: [{ id: 'europe-pmc', name: 'Europe PMC', kind: 'paper' as const, status: 'ready' as const }],
      };
    },
  });
  assert.equal((await l2Handler(request('neuro-feed'))).status, 200);
  assert.equal(l2LoaderCalls, 1);
  // Advance past L1 TTL, write a newer fresh entry directly into L2
  t += 2 * 60 * 60 * 1000;
  await l2.set('neuro-feed', {
    items: [{
      id: 'p-l2', title: 'Fresh L2 Paper', summary: 'S', source: 'J',
      link: 'https://doi.org/10.1/l2', time: new Date(t).toISOString(), kind: 'paper' as const,
    }],
    fetchedAt: new Date(t).toISOString(),
    sources: [{ id: 'europe-pmc', name: 'Europe PMC', kind: 'paper' as const, status: 'ready' as const }],
  }, t);
  const fromL2 = await l2Handler(request('neuro-feed'));
  assert.equal(fromL2.status, 200);
  assert.equal(fromL2.headers.get('X-Cache'), 'L2-HIT');
  assert.equal(((await fromL2.json()) as { items: { id: string }[] }).items[0].id, 'p-l2');
  assert.equal(l2LoaderCalls, 1);
});

test('blog view endpoint increments, dedupes per IP within 30m, enforces origin/404, and enriches GET responses', async () => {
  let now = 1_700_000_000_000;
  const blogStore = createInMemoryBlogStore([{
    id: 'view-post',
    title: 'View Post',
    summary: 'Testing view counter',
    tags: ['test'],
    coverUrl: null,
    readTime: '1 min read',
    content: 'Hello views',
    userId: 'admin',
    userName: 'Admin',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }]);
  const handler = createApiHandler({ clock: () => now, blogStore });
  const viewReq = (id: string, origin = 'https://temporalsync.online', ip = '10.0.0.1') =>
    handler(new Request(`https://temporalsync.online/api/blogs/${id}/view`, {
      method: 'POST',
      headers: { Origin: origin },
    }), {}, { runtime: 'express', clientIp: ip });

  // Cross-origin rejected
  noStore(await viewReq('view-post', 'https://evil.example'), 403);
  // Missing post returns 404
  noStore(await viewReq('does-not-exist'), 404);
  // First view counts
  const firstRes = await viewReq('view-post');
  noStore(firstRes, 200);
  assert.deepEqual(await firstRes.json(), { id: 'view-post', views: 1, counted: true });
  // Repeat from same IP within 30m is deduped
  const repeatRes = await viewReq('view-post');
  noStore(repeatRes, 200);
  assert.deepEqual(await repeatRes.json(), { id: 'view-post', views: 1, counted: false });
  // Different IP increments
  const otherIpRes = await viewReq('view-post', 'https://temporalsync.online', '10.0.0.2');
  noStore(otherIpRes, 200);
  assert.deepEqual(await otherIpRes.json(), { id: 'view-post', views: 2, counted: true });
  // Same IP after 30m window increments again
  now += 31 * 60 * 1000;
  const afterWindowRes = await viewReq('view-post');
  noStore(afterWindowRes, 200);
  assert.deepEqual(await afterWindowRes.json(), { id: 'view-post', views: 3, counted: true });

  // GET /api/blogs and GET /api/blogs/:id include updated views
  const listRes = await handler(new Request('https://temporalsync.online/api/blogs'), {}, { runtime: 'express' });
  assert.equal(listRes.status, 200);
  const summaries = (await listRes.json()) as Array<{ id: string; views?: number }>;
  assert.equal(summaries[0]?.views, 3);

  const detailRes = await handler(new Request('https://temporalsync.online/api/blogs/view-post'), {}, { runtime: 'express' });
  assert.equal(detailRes.status, 200);
  const detail = (await detailRes.json()) as { id: string; views?: number };
  assert.equal(detail.views, 3);
});

test('readBoundedBytes handles EdgeOne-style non-Web-stream request bodies', async () => {
  const blogStore = createInMemoryBlogStore();
  const handler = createApiHandler({
    blogStore,
    fetcher: async () => { throw new Error('must not fetch'); },
  });
  const env = { BLOG_ADMIN_PASSCODE: 'edgeone-test-pass' };

  // 1. AsyncIterable body (no getReader / no cancel)
  const makeAsyncIterableRequest = (url: string, jsonPayload: string, cookie?: string): Request => {
    const headers = new Headers({
      Origin: 'https://temporalsync.online',
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    });
    const nodeReadable = Readable.from([Buffer.from(jsonPayload)]);
    return {
      url,
      method: 'POST',
      headers,
      body: nodeReadable,
    } as unknown as Request;
  };

  const authRes = await handler(
    makeAsyncIterableRequest('https://temporalsync.online/api/blogs/admin/auth', JSON.stringify({ passcode: 'edgeone-test-pass' })),
    env,
    { runtime: 'edgeone' },
  );
  noStore(authRes, 200);
  const cookie = authRes.headers.get('Set-Cookie')?.split(';')[0] ?? '';
  assert.ok(cookie.length > 0);

  // Oversized AsyncIterable body -> 413
  const bigAsyncRes = await handler(
    makeAsyncIterableRequest('https://temporalsync.online/api/blogs/admin/auth', JSON.stringify({ passcode: 'a'.repeat(5000) })),
    env,
    { runtime: 'edgeone' },
  );
  noStore(bigAsyncRes, 413);

  // 2. Plain shim object without getReader or Symbol.asyncIterator (uses arrayBuffer/text fallback)
  const makeShimRequest = (url: string, payload: string, useTextOnly = false): Request => {
    const encoded = new TextEncoder().encode(payload);
    const headers = new Headers({
      Origin: 'https://temporalsync.online',
      'Content-Type': 'application/json',
      Cookie: cookie,
    });
    return {
      url,
      method: 'POST',
      headers,
      body: {},
      ...(useTextOnly
        ? { text: async () => payload }
        : { arrayBuffer: async () => encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength) }),
    } as unknown as Request;
  };

  const createRes = await handler(
    makeShimRequest('https://temporalsync.online/api/blogs', JSON.stringify({ title: 'EdgeOne Post', content: 'Hello EdgeOne' })),
    env,
    { runtime: 'edgeone' },
  );
  assert.equal(createRes.status, 201);

  const oversizedTextRes = await handler(
    makeShimRequest('https://temporalsync.online/api/blogs/admin/auth', JSON.stringify({ passcode: 'x'.repeat(5000) }), true),
    env,
    { runtime: 'edgeone' },
  );
  noStore(oversizedTextRes, 413);
});

test('streaming body cap aborts chunked requests exceeding limit', async () => {
  let cancelled = false;
  let chunksProduced = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksProduced += 1;
      controller.enqueue(new Uint8Array(20 * 1024).fill(0x61));
      if (chunksProduced >= 10) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const handler = createApiHandler({ fetcher: async () => { throw new Error('must not fetch'); } });
  const req = new Request('https://example.com/api/lexora/explain', {
    method: 'POST',
    headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' },
    body: stream,
    duplex: 'half',
  } as RequestInit);
  const res = await handler(req, credentials);
  noStore(res, 413);
  assert.equal(cancelled, true);
  assert.ok(chunksProduced < 10, `expected early abort, produced ${chunksProduced} chunks`);
});

test('avatar path owners are encoded for both X and GitHub', () => {
  for (const [host, service] of [['x.com', 'x'], ['twitter.com', 'x'], ['github.com', 'github']]) {
    assert.equal(getAvatarUrl('Lab', `https://${host}/owner%3Fname/post`), `https://unavatar.io/${service}/owner%253Fname?fallback=false`);
  }
});

test('structured upstream logs disclose only safe error classifications', async (t) => {
  const logs: string[] = [];
  t.mock.method(console, 'error', (line: string) => { logs.push(line); });
  const handler = createApiHandler({ clock: () => 10, fetcher: async () => {
    const error = new Error('DO_NOT_LOG_MESSAGE');
    error.name = 'DO_NOT_LOG_NAME';
    throw error;
  } });
  noStore(await handler(request('lexora/tutor', { question: 'DO_NOT_LOG_BODY' }), { DEEPSEEK_API_KEY: 'DO_NOT_LOG_KEY' }), 502);
  assert.equal(logs.length, 1);
  assert.deepEqual(JSON.parse(logs[0]), { level: 'error', route: '/api/lexora/tutor', status: 502, elapsedMs: 0, errorType: 'UpstreamError' });
  assert.ok(!logs[0].includes('DO_NOT_LOG'));
});
