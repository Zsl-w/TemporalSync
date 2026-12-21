import {
  protectInlineFragments,
  restoreInlineFragments,
  validateTranslationQuality,
} from '../../shared/text-protection';
import type { PageTextBlock } from '../pages/PaperReader/types';

export interface TranslationBatchItem {
  id: string;
  text: string;
  role?: string;
  prevContext?: string;
  nextContext?: string;
}

export interface TranslationBatchTask {
  pageNumber: number;
  items: { id: string; text: string }[];
}

export interface ResilientTranslationTask {
  pageNumber: number;
  items: TranslationBatchItem[];
}

export interface ResilientBatchResponse {
  translationsById: Record<string, string>;
  missingIds?: string[];
  truncated?: boolean;
}

const DEFAULT_MAX_ITEM_CHARS = 2_400;

function findLastSentenceBoundary(slice: string): number {
  let best = -1;
  const multiDelims = ['. ', '? ', '! '];
  for (const delim of multiDelims) {
    const idx = slice.lastIndexOf(delim);
    if (idx >= 0) {
      best = Math.max(best, idx + delim.length);
    }
  }
  const singleDelims = ['。', '\n'];
  for (const delim of singleDelims) {
    const idx = slice.lastIndexOf(delim);
    if (idx >= 0) {
      best = Math.max(best, idx + delim.length);
    }
  }
  return best;
}

function findLastWhitespaceBoundary(slice: string): number {
  for (let i = slice.length - 1; i > 0; i--) {
    if (/\s/.test(slice[i])) {
      return i + 1;
    }
  }
  return -1;
}

export function splitOversizedText(text: string, maxChars = DEFAULT_MAX_ITEM_CHARS): string[] {
  const limit = Math.max(1, Math.floor(maxChars));
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    if (text.length - cursor <= limit) {
      chunks.push(text.slice(cursor));
      break;
    }

    const window = text.slice(cursor, cursor + limit);
    const minPreferred = Math.floor(limit * 0.25);

    let cut = findLastSentenceBoundary(window);
    if (cut > 0 && cut < minPreferred) {
      const wsFallback = findLastWhitespaceBoundary(window);
      if (wsFallback >= minPreferred) {
        cut = wsFallback;
      }
    }
    if (cut <= 0) {
      cut = findLastWhitespaceBoundary(window);
    }
    if (cut <= 0) {
      cut = limit;
    }

    chunks.push(text.slice(cursor, cursor + cut));
    cursor += cut;
  }

  return chunks;
}

export function buildBlockBatches(
  blocks: PageTextBlock[],
  maxBlocks = 5,
  maxChars = 3_200,
  allBlocksContext?: Map<string, { prevContext?: string; nextContext?: string }>,
): TranslationBatchItem[][] {
  const batches: TranslationBatchItem[][] = [];
  for (let i = 0; i < blocks.length;) {
    const batch: TranslationBatchItem[] = [];
    let chars = 0;
    while (i < blocks.length && batch.length < maxBlocks) {
      const next = blocks[i];
      if (batch.length > 0 && chars + next.text.length > maxChars) break;
      const ctx = allBlocksContext?.get(next.id);
      batch.push({
        id: next.id,
        text: next.text,
        ...(next.role ? { role: next.role } : {}),
        ...(ctx?.prevContext ? { prevContext: ctx.prevContext } : {}),
        ...(ctx?.nextContext ? { nextContext: ctx.nextContext } : {}),
      });
      chars += next.text.length;
      i++;
    }
    if (batch.length) batches.push(batch);
  }
  return batches;
}

export async function runConcurrentTranslationQueue(options: {
  tasks: TranslationBatchTask[];
  concurrency?: number;
  getPriorityPage: () => number;
  isCancelled: () => boolean;
  translateBatch: (task: TranslationBatchTask) => Promise<Record<string, string>>;
  onBatchDone: (pageNumber: number, partialMap: Record<string, string>) => Promise<void> | void;
}): Promise<void> {
  const {
    tasks,
    concurrency = 3,
    getPriorityPage,
    isCancelled,
    translateBatch,
    onBatchDone,
  } = options;

  const pending = [...tasks];
  if (!pending.length) return;

  const pickNextTask = (): TranslationBatchTask | undefined => {
    if (!pending.length) return undefined;
    const focus = getPriorityPage();
    let bestIdx = 0;
    let bestScore = Infinity;

    for (let i = 0; i < pending.length; i++) {
      const p = pending[i].pageNumber;
      // Favor current viewport page (0), next page (1), then remaining pages by distance/order.
      const score = p === focus
        ? -2
        : p === focus + 1
          ? -1
          : Math.abs(p - focus) * 10 + p * 0.01;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return pending.splice(bestIdx, 1)[0];
  };

  let firstError: unknown = null;

  const worker = async () => {
    while (!isCancelled() && !firstError) {
      const task = pickNextTask();
      if (!task) break;
      try {
        let result: Record<string, string>;
        try {
          result = await translateBatch(task);
        } catch {
          if (isCancelled()) break;
          await new Promise((r) => setTimeout(r, 450));
          result = await translateBatch(task);
        }
        if (isCancelled()) break;
        await onBatchDone(task.pageNumber, result);
      } catch (error) {
        firstError = error;
        break;
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), pending.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (firstError) throw firstError;
}

interface InternalQueueTask {
  pageNumber: number;
  items: TranslationBatchItem[];
  attempt: number;
}

interface OversizedGroupState {
  pageNumber: number;
  parentId: string;
  partTexts: string[];
  completedParts: Map<number, string>;
  failed: boolean;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === 'string' && error.trim()) return error.trim();
  return 'Translation request failed';
}

function getHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
}

function isNonRetryableClientError(error: unknown, itemCount: number): boolean {
  const status = getHttpStatus(error);
  if (status === undefined) return false;
  if (status < 400 || status >= 500) return false;
  if (status === 429) return false;
  if (status === 413 && itemCount > 1) return false;
  return true;
}

function sleepAbortable(
  ms: number,
  signal?: AbortSignal,
  isCancelled?: () => boolean,
): Promise<boolean> {
  if (signal?.aborted || isCancelled?.()) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pollTimer) clearInterval(pollTimer);
      signal?.removeEventListener('abort', onAbort);
      resolve(completed);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(!(signal?.aborted || isCancelled?.())), ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    if (isCancelled) {
      pollTimer = setInterval(() => {
        if (isCancelled()) finish(false);
      }, 50);
    }
  });
}

function endsWithSentencePunctuation(text: string): boolean {
  return /[.?!。！？；;:)）\]】》”’"']\s*$/.test(text.trim());
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}

function bisectItems(items: TranslationBatchItem[]): [TranslationBatchItem[], TranslationBatchItem[]] {
  const mid = Math.ceil(items.length / 2);
  return [items.slice(0, mid), items.slice(mid)];
}

export async function runResilientTranslationQueue(options: {
  tasks: ResilientTranslationTask[];
  concurrency?: number;
  maxSingleRetries?: number;
  getPriorityPage: () => number;
  signal?: AbortSignal;
  isCancelled?: () => boolean;
  translateBatch: (
    items: TranslationBatchItem[],
    signal?: AbortSignal,
  ) => Promise<ResilientBatchResponse>;
  onBlockStatus?: (
    pageNumber: number,
    blockIds: string[],
    status: 'translating' | 'done' | 'error',
    error?: string,
  ) => void;
  onBatchDone: (pageNumber: number, partialMap: Record<string, string>) => Promise<void> | void;
  onBlockError?: (pageNumber: number, blockId: string, errorMessage: string) => Promise<void> | void;
}): Promise<void> {
  const {
    tasks,
    concurrency = 3,
    maxSingleRetries = 2,
    getPriorityPage,
    signal,
    isCancelled,
    translateBatch,
    onBlockStatus,
    onBatchDone,
    onBlockError,
  } = options;

  const isStop = () => Boolean(signal?.aborted || isCancelled?.());
  if (!tasks.length || isStop()) return;

  const partMeta = new Map<string, { group: OversizedGroupState; partIndex: number }>();
  const pending: InternalQueueTask[] = [];

  for (const task of tasks) {
    if (!task.items.length) continue;
    const normalItems: TranslationBatchItem[] = [];

    for (const item of task.items) {
      if (item.text.length > DEFAULT_MAX_ITEM_CHARS) {
        const partTexts = splitOversizedText(item.text, DEFAULT_MAX_ITEM_CHARS);
        const group: OversizedGroupState = {
          pageNumber: task.pageNumber,
          parentId: item.id,
          partTexts,
          completedParts: new Map<number, string>(),
          failed: false,
        };
        partTexts.forEach((partText, idx) => {
          const partId = `${item.id}__part${idx}`;
          partMeta.set(partId, { group, partIndex: idx });
          const prevContext = idx === 0
            ? item.prevContext
            : partTexts[idx - 1].slice(-180).trim();
          const nextContext = idx === partTexts.length - 1
            ? item.nextContext
            : partTexts[idx + 1].slice(0, 180).trim();
          pending.push({
            pageNumber: task.pageNumber,
            items: [{
              id: partId,
              text: partText,
              ...(item.role ? { role: item.role } : {}),
              ...(prevContext ? { prevContext } : {}),
              ...(nextContext ? { nextContext } : {}),
            }],
            attempt: 0,
          });
        });
      } else {
        normalItems.push(item);
      }
    }

    if (normalItems.length) {
      pending.push({ pageNumber: task.pageNumber, items: normalItems, attempt: 0 });
    }
  }

  if (!pending.length) return;

  const toParentId = (itemId: string): string => partMeta.get(itemId)?.group.parentId ?? itemId;

  const pickNextTask = (): InternalQueueTask | undefined => {
    if (!pending.length) return undefined;
    const focus = getPriorityPage();
    let bestIdx = 0;
    let bestScore = Infinity;

    for (let i = 0; i < pending.length; i++) {
      const p = pending[i].pageNumber;
      const score = p === focus
        ? -3
        : p === focus + 1
          ? -2
          : p === focus - 1
            ? -1
            : Math.abs(p - focus) * 10 + p * 0.01;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return pending.splice(bestIdx, 1)[0];
  };

  const reportPermanentError = async (pageNumber: number, item: TranslationBatchItem, message: string) => {
    if (isStop()) return;
    const meta = partMeta.get(item.id);
    if (meta) {
      if (meta.group.failed) return;
      meta.group.failed = true;
      onBlockStatus?.(pageNumber, [meta.group.parentId], 'error', message);
      await onBlockError?.(pageNumber, meta.group.parentId, message);
      return;
    }
    onBlockStatus?.(pageNumber, [item.id], 'error', message);
    await onBlockError?.(pageNumber, item.id, message);
  };

  const emitSucceeded = async (pageNumber: number, succeeded: { id: string; text: string }[]) => {
    if (!succeeded.length || isStop()) return;
    const partialMap: Record<string, string> = {};
    const doneIds: string[] = [];

    for (const entry of succeeded) {
      const meta = partMeta.get(entry.id);
      if (!meta) {
        partialMap[entry.id] = entry.text;
        doneIds.push(entry.id);
        continue;
      }
      if (meta.group.failed) continue;
      meta.group.completedParts.set(meta.partIndex, entry.text);
      if (meta.group.completedParts.size === meta.group.partTexts.length) {
        let joined = '';
        for (let i = 0; i < meta.group.partTexts.length; i++) {
          const piece = meta.group.completedParts.get(i) ?? '';
          if (i > 0 && meta.group.partTexts[i - 1].endsWith('\n') && !joined.endsWith('\n')) {
            joined += '\n';
          }
          joined += piece;
        }
        partialMap[meta.group.parentId] = joined;
        doneIds.push(meta.group.parentId);
      }
    }

    if (doneIds.length && !isStop()) {
      await onBatchDone(pageNumber, partialMap);
      onBlockStatus?.(pageNumber, uniqueStrings(doneIds), 'done');
    }
  };

  const enqueueRetryOrFail = async (
    pageNumber: number,
    failedItems: TranslationBatchItem[],
    attempt: number,
    reason: string,
  ) => {
    if (!failedItems.length || isStop()) return;

    if (failedItems.length > 1) {
      const [left, right] = bisectItems(failedItems);
      if (left.length) pending.push({ pageNumber, items: left, attempt: 0 });
      if (right.length) pending.push({ pageNumber, items: right, attempt: 0 });
      return;
    }

    const solo = failedItems[0];
    const meta = partMeta.get(solo.id);
    if (meta?.group.failed) return;

    if (attempt < maxSingleRetries) {
      const delayMs = 350 * Math.pow(2, attempt);
      const ok = await sleepAbortable(delayMs, signal, isCancelled);
      if (!ok || isStop() || meta?.group.failed) return;
      pending.push({ pageNumber, items: [solo], attempt: attempt + 1 });
      return;
    }

    await reportPermanentError(pageNumber, solo, reason);
  };

  let activeWorkers = 0;
  let idleWaiters: (() => void)[] = [];
  const notifyIdleWaiters = () => {
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const wake of waiters) wake();
  };

  const waitForWorkOrDone = (): Promise<boolean> => {
    if (isStop()) return Promise.resolve(false);
    if (pending.length > 0) return Promise.resolve(true);
    if (activeWorkers === 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      const onAbort = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve(false);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      idleWaiters.push(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve(!isStop());
      });
    });
  };

  const worker = async () => {
    while (!isStop()) {
      const task = pickNextTask();
      if (!task) {
        const shouldContinue = await waitForWorkOrDone();
        if (!shouldContinue) break;
        continue;
      }

      // Skip items belonging to oversized groups that already failed.
      const runnableItems = task.items.filter((item) => !partMeta.get(item.id)?.group.failed);
      if (!runnableItems.length) {
        notifyIdleWaiters();
        continue;
      }

      activeWorkers += 1;
      try {
        const parentIds = uniqueStrings(runnableItems.map((it) => toParentId(it.id)));
        onBlockStatus?.(task.pageNumber, parentIds, 'translating');

        const tokenMap = new Map<string, Record<string, string>>();
        const maskedItems: TranslationBatchItem[] = runnableItems.map((item) => {
          const protectedFragment = protectInlineFragments(item.text);
          tokenMap.set(item.id, protectedFragment.tokens);
          return { ...item, text: protectedFragment.maskedText };
        });

        let response: ResilientBatchResponse;
        try {
          response = await translateBatch(maskedItems, signal);
        } catch (error) {
          if (isStop()) break;
          const message = getErrorMessage(error);
          if (isNonRetryableClientError(error, runnableItems.length)) {
            for (const item of runnableItems) {
              await reportPermanentError(task.pageNumber, item, message);
            }
            continue;
          }
          await enqueueRetryOrFail(task.pageNumber, runnableItems, task.attempt, message);
          continue;
        }

        if (isStop()) break;

        const missingSet = new Set(response.missingIds ?? []);
        const succeeded: { id: string; text: string }[] = [];
        const failedItems: TranslationBatchItem[] = [];
        let lastReason = response.truncated
          ? 'Translation response was truncated'
          : 'Missing translation';

        for (const item of runnableItems) {
          const raw = response.translationsById?.[item.id];
          if (missingSet.has(item.id) || typeof raw !== 'string' || !raw.trim()) {
            lastReason = response.truncated
              ? 'Translation response was truncated'
              : 'Missing translation';
            failedItems.push(item);
            continue;
          }
          // When the upstream response was truncated, reject items that appear cut off mid-sentence
          // (source ended with terminal punctuation but translation does not).
          if (
            response.truncated
            && endsWithSentencePunctuation(item.text)
            && !endsWithSentencePunctuation(raw)
          ) {
            lastReason = 'Translation response was truncated';
            failedItems.push(item);
            continue;
          }
          const tokens = tokenMap.get(item.id) ?? {};
          const quality = validateTranslationQuality(item.text, raw, tokens);
          if (!quality.ok) {
            lastReason = quality.reason ?? 'Translation failed quality check';
            failedItems.push(item);
            continue;
          }
          const restored = restoreInlineFragments(raw, tokens);
          if (restored.missingTokens.length > 0) {
            lastReason = `Missing protected token(s): ${restored.missingTokens.join(', ')}`;
            failedItems.push(item);
            continue;
          }
          succeeded.push({ id: item.id, text: restored.text.trim() });
        }

        await emitSucceeded(task.pageNumber, succeeded);
        if (failedItems.length && !isStop()) {
          // If the batch made partial progress (or had multiple items), start remaining items
          // at attempt 0 so each failing block gets full bisect/solo retries.
          const nextAttempt = runnableItems.length > 1 ? 0 : task.attempt;
          await enqueueRetryOrFail(task.pageNumber, failedItems, nextAttempt, lastReason);
        }
      } finally {
        activeWorkers -= 1;
        notifyIdleWaiters();
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), pending.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}
