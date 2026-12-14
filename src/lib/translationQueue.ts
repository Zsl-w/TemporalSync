import type { PageTextBlock } from '../pages/PaperReader/types';

export interface TranslationBatchTask {
  pageNumber: number;
  items: { id: string; text: string }[];
}

export function buildBlockBatches(
  blocks: PageTextBlock[],
  maxBlocks = 5,
  maxChars = 5_500,
): { id: string; text: string }[][] {
  const batches: { id: string; text: string }[][] = [];
  for (let i = 0; i < blocks.length;) {
    const batch: { id: string; text: string }[] = [];
    let chars = 0;
    while (i < blocks.length && batch.length < maxBlocks) {
      const next = blocks[i];
      if (batch.length > 0 && chars + next.text.length > maxChars) break;
      batch.push({ id: next.id, text: next.text });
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
