import { ReaderUnauthorizedError, setReaderUnlockHint } from '../lib/readerAuth';
import type {
  GlossaryTerm,
  MindMapNode,
  PaperGlossary,
  ReaderAiMode,
  ReaderChatTurn,
  ReaderGuide,
  ResolvedPaperMetadata,
} from '../../shared/reader-validation';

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
  throw new Error(message);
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

async function callReaderAi<T>(body: {
  mode: ReaderAiMode;
  paperTitle: string;
  excerpt?: string;
  selection?: string;
  question?: string;
  paragraphs?: string[];
  items?: { id: string; text: string }[];
  domain?: string;
  glossary?: GlossaryTerm[];
  history?: ReaderChatTurn[];
}): Promise<T> {
  const response = await fetch('/api/reader/ai', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) return readJsonError(response, 'AI request failed');
  return response.json() as Promise<T>;
}

export async function requestPaperGuide(paperTitle: string, excerpt: string): Promise<ReaderGuide> {
  const res = await callReaderAi<{ guide: ReaderGuide }>({ mode: 'guide', paperTitle, excerpt });
  return res.guide;
}

export async function requestPaperMindMap(paperTitle: string, excerpt: string): Promise<MindMapNode> {
  const res = await callReaderAi<{ mindMap: MindMapNode }>({ mode: 'mindmap', paperTitle, excerpt });
  return res.mindMap;
}

export async function requestParagraphTranslations(
  paperTitle: string,
  paragraphs: string[],
): Promise<string[]> {
  const res = await callReaderAi<{ translations: string[] }>({ mode: 'translate', paperTitle, paragraphs });
  return res.translations;
}

export async function requestPaperGlossary(paperTitle: string, excerpt: string): Promise<PaperGlossary> {
  const res = await callReaderAi<{ glossary: PaperGlossary }>({ mode: 'glossary', paperTitle, excerpt });
  return res.glossary;
}

export async function requestKeyedParagraphTranslations(
  paperTitle: string,
  items: { id: string; text: string }[],
  options?: { domain?: string; glossary?: GlossaryTerm[] },
): Promise<Record<string, string>> {
  const res = await callReaderAi<{ translationsById?: Record<string, string>; translations?: string[] }>({
    mode: 'translate',
    paperTitle,
    items,
    ...(options?.domain ? { domain: options.domain } : {}),
    ...(options?.glossary?.length ? { glossary: options.glossary } : {}),
  });
  if (res.translationsById) return res.translationsById;
  const fallback: Record<string, string> = {};
  for (let i = 0; i < items.length; i++) {
    if (res.translations?.[i]) fallback[items[i].id] = res.translations[i];
  }
  return fallback;
}

export async function requestSingleTranslation(paperTitle: string, text: string): Promise<string> {
  const res = await callReaderAi<{ translations: string[] }>({
    mode: 'translate',
    paperTitle,
    paragraphs: [text],
  });
  return res.translations[0] ?? '';
}

export async function requestSelectionExplain(
  paperTitle: string,
  selection: string,
  excerpt: string,
): Promise<string> {
  const res = await callReaderAi<{ answer: string }>({ mode: 'explain', paperTitle, selection, excerpt });
  return res.answer;
}

export async function requestPaperChat(
  paperTitle: string,
  question: string,
  excerpt: string,
  selection?: string,
  history?: ReaderChatTurn[],
): Promise<string> {
  const res = await callReaderAi<{ answer: string }>({
    mode: 'chat',
    paperTitle,
    question,
    excerpt,
    selection,
    history,
  });
  return res.answer;
}
