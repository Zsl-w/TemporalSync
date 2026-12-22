import { ReaderUnauthorizedError, setReaderUnlockHint } from '../lib/readerAuth';
import type { GlossaryTerm } from '../../shared/reader-validation';

export interface HiFiTicketResponse {
  workerUrl: string;
  ticket: string;
  expiresAt: number;
}

export type HiFiJobStatusValue = 'queued' | 'running' | 'done' | 'error';
export type HiFiTranslateScope = 'body' | 'full';

export interface HiFiJobStatus {
  jobId: string;
  status: HiFiJobStatusValue;
  progress: number;
  stage: string;
  error?: string;
  seconds?: number;
}

export interface HiFiWorkerTerm {
  source: string;
  target: string;
}

export interface HiFiTranslateResult {
  pdfBlob: Blob;
  jobId: string;
  glossaryFingerprint: string;
  scope: HiFiTranslateScope;
  seconds?: number;
}

export class HiFiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HiFiUnavailableError';
  }
}

const TICKET_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const TICKET_TIMEOUT_MS = 15_000;
const JOB_POLL_INTERVAL_MS = 1500;
const MAX_GLOSSARY_TERMS = 400;
const MAX_TERM_LENGTH = 160;
const VALID_STATUSES = new Set<HiFiJobStatusValue>(['queued', 'running', 'done', 'error']);

let cachedTicket: HiFiTicketResponse | null = null;

function combineSignals(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const hasTimeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function';
  const hasAny = typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function';

  if (!externalSignal) {
    if (hasTimeout) return { signal: AbortSignal.timeout(timeoutMs), cleanup: () => {} };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
    return { signal: controller.signal, cleanup: () => clearTimeout(timer) };
  }

  if (hasTimeout && hasAny) {
    return {
      signal: AbortSignal.any([externalSignal, AbortSignal.timeout(timeoutMs)]),
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
  const onAbort = () => controller.abort(externalSignal.reason);

  if (externalSignal.aborted) {
    clearTimeout(timer);
    controller.abort(externalSignal.reason);
    return { signal: controller.signal, cleanup: () => {} };
  }

  externalSignal.addEventListener('abort', onAbort, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal.removeEventListener('abort', onAbort);
    },
  };
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError')
    || (err instanceof Error && err.name === 'AbortError')
  );
}

function safePdfFilename(filename: string): string {
  const cleaned = filename.replace(/[\\/:*?"<>|]+/g, '_').trim();
  const base = cleaned || 'paper.pdf';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

async function readErrorDetail(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as { detail?: unknown; error?: unknown };
    if (typeof payload.detail === 'string' && payload.detail.trim()) return payload.detail.trim();
    if (typeof payload.error === 'string' && payload.error.trim()) return payload.error.trim();
  } catch {
    // Ignore non-JSON error responses.
  }
  return fallback;
}

async function hasPdfMagic(blob: Blob): Promise<boolean> {
  const head = await blob.slice(0, 64).text();
  return head.trimStart().startsWith('%PDF-');
}

export function clearCachedHiFiTicket(): void {
  cachedTicket = null;
}

export function mapGlossaryToWorkerTerms(terms?: GlossaryTerm[]): HiFiWorkerTerm[] {
  if (!terms?.length) return [];
  const dedup = new Map<string, string>();
  for (const term of terms) {
    if (dedup.size >= MAX_GLOSSARY_TERMS) break;
    const source = term.en?.trim() ?? '';
    const target = term.zh?.trim() ?? '';
    if (!source || !target || source.length > MAX_TERM_LENGTH || target.length > MAX_TERM_LENGTH) {
      continue;
    }
    dedup.set(source, target);
  }
  return Array.from(dedup.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([source, target]) => ({ source, target }));
}

export function computeGlossaryFingerprint(terms?: GlossaryTerm[]): string {
  return JSON.stringify(mapGlossaryToWorkerTerms(terms));
}

export function parseHiFiJobStatus(raw: unknown): HiFiJobStatus {
  if (!raw || typeof raw !== 'object') {
    throw new Error('高保真翻译服务返回了无效的任务状态。');
  }
  const obj = raw as Record<string, unknown>;
  const jobId = typeof obj.jobId === 'string' ? obj.jobId.trim() : '';
  const status = typeof obj.status === 'string' ? obj.status : '';
  if (!jobId || !VALID_STATUSES.has(status as HiFiJobStatusValue)) {
    throw new Error('高保真翻译服务返回的任务状态格式无效。');
  }
  const progressRaw = typeof obj.progress === 'number' && Number.isFinite(obj.progress) ? obj.progress : 0;
  const progress = Math.max(0, Math.min(100, progressRaw));
  const stage = typeof obj.stage === 'string' ? obj.stage : '';
  const error = typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim() : undefined;
  const seconds = typeof obj.seconds === 'number' && Number.isFinite(obj.seconds) ? obj.seconds : undefined;
  return {
    jobId,
    status: status as HiFiJobStatusValue,
    progress,
    stage,
    ...(error !== undefined ? { error } : {}),
    ...(seconds !== undefined ? { seconds } : {}),
  };
}

function isTicketResponse(raw: unknown): raw is HiFiTicketResponse {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.workerUrl === 'string'
    && obj.workerUrl.length > 0
    && typeof obj.ticket === 'string'
    && obj.ticket.length > 0
    && typeof obj.expiresAt === 'number'
    && Number.isFinite(obj.expiresAt)
  );
}

export async function getHiFiTicket(
  signal?: AbortSignal,
  forceRefresh = false,
): Promise<HiFiTicketResponse> {
  if (!forceRefresh && cachedTicket && Date.now() < cachedTicket.expiresAt - TICKET_REFRESH_MARGIN_MS) {
    return cachedTicket;
  }

  const { signal: reqSignal, cleanup } = combineSignals(TICKET_TIMEOUT_MS, signal);
  try {
    const response = await fetch('/api/reader/hifi/ticket', {
      method: 'GET',
      credentials: 'same-origin',
      signal: reqSignal,
    });
    if (response.status === 401) {
      setReaderUnlockHint(false);
      cachedTicket = null;
      throw new ReaderUnauthorizedError(await readErrorDetail(response, 'Reader access requires unlock.'));
    }
    if (response.status === 503) {
      throw new HiFiUnavailableError('高保真翻译服务尚未在服务端配置（HIFI_WORKER_URL / HIFI_WORKER_SECRET）。');
    }
    if (!response.ok) {
      throw new Error(await readErrorDetail(response, `无法获取高保真翻译票据（HTTP ${response.status}）。`));
    }
    const payload: unknown = await response.json();
    if (!isTicketResponse(payload)) {
      throw new Error('服务端返回了无效的高保真翻译票据。');
    }
    cachedTicket = {
      workerUrl: payload.workerUrl.replace(/\/+$/, ''),
      ticket: payload.ticket,
      expiresAt: payload.expiresAt,
    };
    return cachedTicket;
  } finally {
    cleanup();
  }
}

export async function workerFetch(
  path: string,
  init: RequestInit,
  signal?: AbortSignal,
  timeoutMs = 30_000,
): Promise<Response> {
  const attempt = async (forceRefresh: boolean): Promise<Response> => {
    const { workerUrl, ticket } = await getHiFiTicket(signal, forceRefresh);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${ticket}`);
    const { signal: reqSignal, cleanup } = combineSignals(timeoutMs, signal);
    try {
      return await fetch(`${workerUrl}${path}`, {
        ...init,
        headers,
        signal: reqSignal,
      });
    } catch (error) {
      if (isAbortError(error) && signal?.aborted) throw error;
      if (error instanceof TypeError) {
        throw new HiFiUnavailableError(
          '无法连接 BabelDOC 高保真翻译服务。请确认 worker 已启动，且 HIFI_ALLOWED_ORIGINS 包含当前站点域名。',
        );
      }
      throw error;
    } finally {
      cleanup();
    }
  };

  const first = await attempt(false);
  if (first.status !== 401) return first;
  cachedTicket = null;
  return attempt(true);
}

export async function downloadHiFiJobPdf(jobId: string, signal?: AbortSignal): Promise<Blob> {
  const pdfRes = await workerFetch(
    `/v1/jobs/${encodeURIComponent(jobId)}/pdf`,
    { method: 'GET' },
    signal,
    120_000,
  );
  if (!pdfRes.ok) {
    throw new Error(await readErrorDetail(pdfRes, `下载译文 PDF 失败（HTTP ${pdfRes.status}）。`));
  }
  const pdfBlob = await pdfRes.blob();
  if (!(await hasPdfMagic(pdfBlob))) {
    throw new Error('译文文件不是有效的 PDF。');
  }
  return pdfBlob;
}

export async function translatePdfHiFi(params: {
  pdfBlob: Blob;
  filename: string;
  glossary?: GlossaryTerm[];
  scope?: HiFiTranslateScope;
  force?: boolean;
  signal?: AbortSignal;
  onProgress?: (status: HiFiJobStatus) => void;
}): Promise<HiFiTranslateResult> {
  const scope: HiFiTranslateScope = params.scope === 'full' ? 'full' : 'body';
  const workerTerms = mapGlossaryToWorkerTerms(params.glossary);
  const glossaryFingerprint = JSON.stringify(workerTerms);
  const form = new FormData();
  form.append('pdf', params.pdfBlob, safePdfFilename(params.filename));
  form.append('scope', scope);
  if (workerTerms.length > 0) {
    form.append('glossary', glossaryFingerprint);
  }
  if (params.force) {
    form.append('force', 'true');
  }

  const submitRes = await workerFetch('/v1/jobs', { method: 'POST', body: form }, params.signal, 90_000);
  if (!submitRes.ok) {
    throw new Error(await readErrorDetail(submitRes, `提交高保真翻译任务失败（HTTP ${submitRes.status}）。`));
  }
  let status = parseHiFiJobStatus(await submitRes.json());
  params.onProgress?.(status);

  while (status.status === 'queued' || status.status === 'running') {
    await sleepAbortable(JOB_POLL_INTERVAL_MS, params.signal);
    const pollRes = await workerFetch(`/v1/jobs/${encodeURIComponent(status.jobId)}`, { method: 'GET' }, params.signal, 20_000);
    if (!pollRes.ok) {
      throw new Error(await readErrorDetail(pollRes, `查询翻译进度失败（HTTP ${pollRes.status}）。`));
    }
    status = parseHiFiJobStatus(await pollRes.json());
    params.onProgress?.(status);
  }

  if (status.status === 'error') {
    throw new Error(status.error || '高保真翻译任务失败。');
  }

  const pdfRes = await workerFetch(
    `/v1/jobs/${encodeURIComponent(status.jobId)}/pdf`,
    { method: 'GET' },
    params.signal,
    120_000,
  );
  if (!pdfRes.ok) {
    throw new Error(await readErrorDetail(pdfRes, `下载译文 PDF 失败（HTTP ${pdfRes.status}）。`));
  }
  const pdfBlob = await pdfRes.blob();
  if (!(await hasPdfMagic(pdfBlob))) {
    throw new Error('译文文件不是有效的 PDF。');
  }

  return {
    pdfBlob,
    jobId: status.jobId,
    glossaryFingerprint,
    scope,
    ...(status.seconds !== undefined ? { seconds: status.seconds } : {}),
  };
}
