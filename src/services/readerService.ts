import { ReaderUnauthorizedError, setReaderUnlockHint } from '../lib/readerAuth';
import type {
  GlossaryTerm,
  LayoutAuditBlockInput,
  LayoutAuditResult,
  MindMapNode,
  PaperGlossary,
  ReaderAiMode,
  ReaderChatTurn,
  ReaderGuide,
  ResolvedPaperMetadata,
  TranslateParagraphItem,
} from '../../shared/reader-validation';

export interface KeyedTranslationResponse {
  translationsById: Record<string, string>;
  missingIds: string[];
  truncated: boolean;
}

function createRequestSignal(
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

export class ReaderApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ReaderApiError';
    this.status = status;
  }
}

async function readJsonError(response: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const payload = (await response.json()) as { error?: string };
    if (payload.error) message = payload.error;
  } catch {
    // Keep fallback error message.
  }
  if (response.status === 401) {
    setReaderUnlockHint(false);
    throw new ReaderUnauthorizedError(message);
  }
  throw new ReaderApiError(response.status, message);
}

export async function resolvePaper(query: string): Promise<ResolvedPaperMetadata> {
  const response = await fetch(`/api/reader/resolve?q=${encodeURIComponent(query)}`, {
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return readJsonError(response, 'Failed to resolve paper identifier');
  return response.json() as Promise<ResolvedPaperMetadata>;
}

export async function fetchRemotePdf(pdfUrl: string): Promise<Blob> {
  const response = await fetch(`/api/reader/pdf?url=${encodeURIComponent(pdfUrl)}`, {
    credentials: 'same-origin',
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) return readJsonError(response, 'Unable to download open-access PDF');
  return response.blob();
}

async function callReaderAi<T>(
  body: {
    mode: ReaderAiMode;
    paperTitle: string;
    excerpt?: string;
    selection?: string;
    question?: string;
    paragraphs?: string[];
    items?: TranslateParagraphItem[];
    domain?: string;
    glossary?: GlossaryTerm[];
    auditBlocks?: LayoutAuditBlockInput[];
    pageNumber?: number;
    history?: ReaderChatTurn[];
  },
  signal?: AbortSignal,
): Promise<T> {
  const { signal: combinedSignal, cleanup } = createRequestSignal(65_000, signal);
  try {
    const response = await fetch('/api/reader/ai', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: combinedSignal,
    });
    if (!response.ok) return readJsonError(response, 'AI request failed');
    return await (response.json() as Promise<T>);
  } finally {
    cleanup();
  }
}

export async function requestPaperGuide(
  paperTitle: string,
  excerpt: string,
  signal?: AbortSignal,
): Promise<ReaderGuide> {
  const res = await callReaderAi<{ guide: ReaderGuide }>({ mode: 'guide', paperTitle, excerpt }, signal);
  return res.guide;
}

export async function requestPaperMindMap(
  paperTitle: string,
  excerpt: string,
  signal?: AbortSignal,
): Promise<MindMapNode> {
  const res = await callReaderAi<{ mindMap: MindMapNode }>({ mode: 'mindmap', paperTitle, excerpt }, signal);
  return res.mindMap;
}

export async function requestParagraphTranslations(
  paperTitle: string,
  paragraphs: string[],
): Promise<string[]> {
  const res = await callReaderAi<{ translations: string[] }>({ mode: 'translate', paperTitle, paragraphs });
  return res.translations;
}

export async function requestPaperGlossary(
  paperTitle: string,
  excerpt: string,
  signal?: AbortSignal,
): Promise<PaperGlossary> {
  const res = await callReaderAi<{ glossary: PaperGlossary }>({ mode: 'glossary', paperTitle, excerpt }, signal);
  return res.glossary;
}

export async function requestKeyedParagraphTranslationsDetailed(
  paperTitle: string,
  items: TranslateParagraphItem[],
  options?: { domain?: string; glossary?: GlossaryTerm[]; signal?: AbortSignal },
): Promise<KeyedTranslationResponse> {
  const res = await callReaderAi<{
    translationsById?: Record<string, string>;
    translations?: string[];
    missingIds?: string[];
    truncated?: boolean;
  }>(
    {
      mode: 'translate',
      paperTitle,
      items,
      ...(options?.domain ? { domain: options.domain } : {}),
      ...(options?.glossary?.length ? { glossary: options.glossary } : {}),
    },
    options?.signal,
  );

  const translationsById: Record<string, string> = {};
  if (res.translationsById) {
    Object.assign(translationsById, res.translationsById);
  } else if (Array.isArray(res.translations)) {
    for (let i = 0; i < items.length; i++) {
      if (res.translations[i]) translationsById[items[i].id] = res.translations[i];
    }
  }

  const missingIds = Array.isArray(res.missingIds)
    ? res.missingIds
    : items.filter((it) => !translationsById[it.id]?.trim()).map((it) => it.id);

  return {
    translationsById,
    missingIds,
    truncated: Boolean(res.truncated),
  };
}

export async function requestKeyedParagraphTranslations(
  paperTitle: string,
  items: TranslateParagraphItem[],
  options?: { domain?: string; glossary?: GlossaryTerm[]; signal?: AbortSignal },
): Promise<Record<string, string>> {
  const res = await requestKeyedParagraphTranslationsDetailed(paperTitle, items, options);
  return res.translationsById;
}

export async function requestSingleTranslation(
  paperTitle: string,
  text: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await callReaderAi<{ translations: string[] }>(
    {
      mode: 'translate',
      paperTitle,
      paragraphs: [text],
    },
    signal,
  );
  return res.translations[0] ?? '';
}

export async function requestSelectionExplain(
  paperTitle: string,
  selection: string,
  excerpt: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await callReaderAi<{ answer: string }>(
    { mode: 'explain', paperTitle, selection, excerpt },
    signal,
  );
  return res.answer;
}

export async function requestPaperChat(
  paperTitle: string,
  question: string,
  excerpt: string,
  selection?: string,
  history?: ReaderChatTurn[],
  signal?: AbortSignal,
): Promise<string> {
  const res = await callReaderAi<{ answer: string }>(
    {
      mode: 'chat',
      paperTitle,
      question,
      excerpt,
      selection,
      history,
    },
    signal,
  );
  return res.answer;
}

export async function requestPageLayoutAudit(
  paperTitle: string,
  pageNumber: number,
  auditBlocks: LayoutAuditBlockInput[],
  signal?: AbortSignal,
): Promise<LayoutAuditResult> {
  const res = await callReaderAi<{ audit?: LayoutAuditResult }>(
    {
      mode: 'layout_audit',
      paperTitle,
      pageNumber,
      auditBlocks,
    },
    signal,
  );
  return res.audit ?? { merges: [], splits: [], roles: {}, order: [] };
}
