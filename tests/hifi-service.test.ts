import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HiFiUnavailableError,
  clearCachedHiFiTicket,
  computeGlossaryFingerprint,
  mapGlossaryToWorkerTerms,
  parseHiFiJobStatus,
  translatePdfHiFi,
} from '../src/services/hifiService';

const FAKE_PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x35, 0x0a]);
const JOB_ID = 'a'.repeat(64);

test('glossary helpers trim, deduplicate, and sort deterministically', () => {
  const mapped = mapGlossaryToWorkerTerms([
    { en: ' Transformer ', zh: '变换器' },
    { en: 'Attention', zh: '注意力' },
    { en: 'Transformer', zh: 'Transformer 模型' },
    { en: '   ', zh: '空' },
    { en: 'NoTarget', zh: '' },
  ]);
  assert.deepEqual(mapped, [
    { source: 'Attention', target: '注意力' },
    { source: 'Transformer', target: 'Transformer 模型' },
  ]);
  assert.equal(
    computeGlossaryFingerprint([
      { en: 'Transformer', zh: 'Transformer 模型' },
      { en: 'Attention', zh: '注意力' },
    ]),
    computeGlossaryFingerprint([
      { en: 'Attention', zh: '注意力' },
      { en: 'Transformer', zh: 'Transformer 模型' },
    ]),
  );
});

test('parseHiFiJobStatus validates and clamps progress', () => {
  const parsed = parseHiFiJobStatus({
    jobId: JOB_ID,
    status: 'running',
    progress: 140,
    stage: 'Translating',
    seconds: 12.4,
  });
  assert.equal(parsed.progress, 100);
  assert.equal(parsed.seconds, 12.4);
  assert.throws(() => parseHiFiJobStatus(null));
  assert.throws(() => parseHiFiJobStatus({ jobId: '', status: 'running' }));
  assert.throws(() => parseHiFiJobStatus({ jobId: JOB_ID, status: 'unknown' }));
});

test('translatePdfHiFi submits, polls until done, refreshes expired ticket on 401, and returns PDF blob', async () => {
  clearCachedHiFiTicket();
  const originalFetch = globalThis.fetch;
  let ticketCalls = 0;
  let jobPostCalls = 0;
  let pollCalls = 0;
  const seenAuths: string[] = [];
  const seenForce: string[] = [];
  const seenScope: string[] = [];

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === '/api/reader/hifi/ticket') {
      ticketCalls += 1;
      return Response.json({
        workerUrl: 'https://worker.example',
        ticket: `ticket-${ticketCalls}`,
        expiresAt: Date.now() + 3_600_000,
      });
    }
    const headers = new Headers(init?.headers);
    const auth = headers.get('Authorization') || '';
    seenAuths.push(auth);
    if (url === 'https://worker.example/v1/jobs' && init?.method === 'POST') {
      jobPostCalls += 1;
      const body = init.body as FormData;
      seenForce.push(String(body.get('force') ?? ''));
      seenScope.push(String(body.get('scope') ?? ''));
      if (jobPostCalls === 1) {
        return new Response('expired', { status: 401 });
      }
      assert.equal(body.get('glossary'), JSON.stringify([{ source: 'Attention', target: '注意力' }]));
      return Response.json({ jobId: JOB_ID, status: 'queued', progress: 0, stage: 'Queued' }, { status: 202 });
    }
    if (url === `https://worker.example/v1/jobs/${JOB_ID}`) {
      pollCalls += 1;
      if (pollCalls === 1) {
        return Response.json({ jobId: JOB_ID, status: 'done', progress: 100, stage: 'Done', seconds: 3.2 });
      }
    }
    if (url === `https://worker.example/v1/jobs/${JOB_ID}/pdf`) {
      return new Response(FAKE_PDF_BYTES, { status: 200, headers: { 'Content-Type': 'application/pdf' } });
    }
    return new Response('unexpected', { status: 500 });
  };

  try {
    const statuses: string[] = [];
    const result = await translatePdfHiFi({
      pdfBlob: new Blob([FAKE_PDF_BYTES], { type: 'application/pdf' }),
      filename: 'demo',
      glossary: [{ en: 'Attention', zh: '注意力' }],
      force: true,
      onProgress: (s) => statuses.push(s.status),
    });
    assert.equal(ticketCalls, 2);
    assert.equal(jobPostCalls, 2);
    assert.deepEqual(seenAuths.slice(0, 2), ['Bearer ticket-1', 'Bearer ticket-2']);
    assert.deepEqual(seenForce, ['true', 'true']);
    assert.deepEqual(seenScope, ['body', 'body']);
    assert.deepEqual(statuses, ['queued', 'done']);
    assert.equal(result.jobId, JOB_ID);
    assert.equal(result.scope, 'body');
    assert.equal(result.seconds, 3.2);
    assert.equal(await result.pdfBlob.text(), '%PDF-1.5\n');
  } finally {
    globalThis.fetch = originalFetch;
    clearCachedHiFiTicket();
  }
});

test('translatePdfHiFi surfaces 503 as HiFiUnavailableError and propagates job errors', async () => {
  clearCachedHiFiTicket();
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === '/api/reader/hifi/ticket') {
      return Response.json({ error: 'Not configured' }, { status: 503 });
    }
    return new Response('unexpected', { status: 500 });
  };

  try {
    await assert.rejects(
      () => translatePdfHiFi({ pdfBlob: new Blob([FAKE_PDF_BYTES]), filename: 'demo.pdf' }),
      (err: unknown) => err instanceof HiFiUnavailableError,
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearCachedHiFiTicket();
  }

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === '/api/reader/hifi/ticket') {
      return Response.json({
        workerUrl: 'https://worker.example',
        ticket: 'ticket-err',
        expiresAt: Date.now() + 3_600_000,
      });
    }
    if (url === 'https://worker.example/v1/jobs') {
      return Response.json({ jobId: JOB_ID, status: 'error', progress: 10, stage: 'Failed', error: 'Boom' });
    }
    return new Response('unexpected', { status: 500 });
  };

  try {
    await assert.rejects(
      () => translatePdfHiFi({ pdfBlob: new Blob([FAKE_PDF_BYTES]), filename: 'demo.pdf' }),
      /Boom/,
    );
  } finally {
    globalThis.fetch = originalFetch;
    clearCachedHiFiTicket();
  }
});
