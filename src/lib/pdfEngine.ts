import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { OutlineNode, PageTextData } from '../pages/PaperReader/types';
import { BLOCKS_VERSION, clusterViewportSpansToBlocks, detectColumnGutter, type ViewportSpan } from './pdfLayout';
import { extractPageVisualAnchors } from './pdfVisuals';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfDocumentProxy = pdfjsLib.PDFDocumentProxy;
export { pdfjsLib, BLOCKS_VERSION };

export async function openPdfFromBuffer(data: ArrayBuffer): Promise<PdfDocumentProxy> {
  const task = pdfjsLib.getDocument({
    data: new Uint8Array(data),
    useSystemFonts: true,
  });
  return task.promise;
}

interface RawOutlineItem {
  title?: string;
  dest?: string | unknown[] | null;
  items?: RawOutlineItem[];
}

async function resolveDestPage(pdf: PdfDocumentProxy, dest: RawOutlineItem['dest']): Promise<number | undefined> {
  if (!dest) return undefined;
  try {
    const resolved = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || !resolved[0]) return undefined;
    const pageIndex = await pdf.getPageIndex(resolved[0] as Parameters<PdfDocumentProxy['getPageIndex']>[0]);
    return pageIndex + 1;
  } catch {
    return undefined;
  }
}

async function convertOutlineItems(
  pdf: PdfDocumentProxy,
  items: RawOutlineItem[],
  prefix = 'toc',
): Promise<OutlineNode[]> {
  const nodes: OutlineNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const title = (item.title || '').trim();
    if (!title) continue;
    const id = `${prefix}-${i}`;
    const [page, children] = await Promise.all([
      resolveDestPage(pdf, item.dest),
      item.items?.length ? convertOutlineItems(pdf, item.items, id) : Promise.resolve([]),
    ]);
    nodes.push({ id, title, ...(page ? { page } : {}), children });
  }
  return nodes;
}

export async function extractOutline(pdf: PdfDocumentProxy): Promise<OutlineNode[]> {
  try {
    const raw = (await pdf.getOutline()) as RawOutlineItem[] | null;
    if (!raw?.length) return [];
    return convertOutlineItems(pdf, raw);
  } catch {
    return [];
  }
}

async function extractPageSpans(pdf: PdfDocumentProxy, pageNumber: number): Promise<{
  spans: ViewportSpan[];
  width: number;
  height: number;
}> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const spans: ViewportSpan[] = [];

  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(tx[3]) || Math.abs(item.height) || 10;
    const left = tx[4];
    const bottom = tx[5] + fontHeight * 0.16;
    const top = tx[5] - fontHeight * 0.92;
    const width = Math.max(item.width * viewport.scale, fontHeight * 0.35 * item.str.length);
    spans.push({
      str: item.str,
      left,
      right: left + width,
      top,
      bottom,
      fontHeight,
    });
  }
  return { spans, width: viewport.width, height: viewport.height };
}

export async function extractPageParagraphs(
  pdf: PdfDocumentProxy,
  pageNumber: number,
  fallbackGutterRatio?: number | null,
): Promise<PageTextData> {
  const { spans, width, height } = await extractPageSpans(pdf, pageNumber);
  const blocks = clusterViewportSpansToBlocks(spans, width, height, pageNumber, fallbackGutterRatio);
  const visuals = await extractPageVisualAnchors(pdf, pageNumber, blocks);
  const paragraphs = blocks.map((b) => b.text);
  return {
    pageNumber,
    text: paragraphs.join('\n\n'),
    paragraphs,
    blocks,
    visuals,
    blocksVersion: BLOCKS_VERSION,
  };
}

export async function extractAllPagesWithDocumentGutter(pdf: PdfDocumentProxy): Promise<PageTextData[]> {
  const rawPages: { pageNumber: number; spans: ViewportSpan[]; width: number; height: number }[] = [];
  const gutterRatios: number[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const raw = await extractPageSpans(pdf, p);
    rawPages.push({ pageNumber: p, ...raw });
    const g = detectColumnGutter(raw.spans, raw.width, raw.height);
    if (g !== null) gutterRatios.push(g / Math.max(1, raw.width));
  }

  let docGutterRatio: number | null = null;
  if (gutterRatios.length >= 2 || gutterRatios.length >= Math.ceil(pdf.numPages * 0.3)) {
    const sorted = [...gutterRatios].sort((a, b) => a - b);
    docGutterRatio = sorted[Math.floor(sorted.length / 2)];
  }

  const results: PageTextData[] = [];
  for (const raw of rawPages) {
    const blocks = clusterViewportSpansToBlocks(raw.spans, raw.width, raw.height, raw.pageNumber, docGutterRatio);
    const visuals = await extractPageVisualAnchors(pdf, raw.pageNumber, blocks);
    const paragraphs = blocks.map((b) => b.text);
    results.push({
      pageNumber: raw.pageNumber,
      text: paragraphs.join('\n\n'),
      paragraphs,
      blocks,
      visuals,
      blocksVersion: BLOCKS_VERSION,
    });
  }
  return results;
}

export function buildContextExcerpt(pages: PageTextData[], maxChars = 12_000): string {
  if (!pages.length) return '';
  const prioritized = pages.length <= 6
    ? pages
    : [
      ...pages.slice(0, 3),
      ...pages.slice(Math.floor(pages.length / 2) - 1, Math.floor(pages.length / 2) + 1),
      ...pages.slice(-2),
    ];

  const seen = new Set<number>();
  let result = '';
  for (const page of prioritized) {
    if (seen.has(page.pageNumber) || !page.text.trim()) continue;
    seen.add(page.pageNumber);
    const block = `[Page ${page.pageNumber}]\n${page.text.trim()}\n\n`;
    if (result.length + block.length > maxChars) {
      const remaining = maxChars - result.length;
      if (remaining > 180) result += block.slice(0, remaining);
      break;
    }
    result += block;
  }
  return result.trim();
}

export function detectHeadingOutline(pages: PageTextData[]): OutlineNode[] {
  const nodes: OutlineNode[] = [];
  const headingPattern = /^(?:\d+(?:\.\d+)*\s+[A-Z][^\n]{2,72}|Abstract|Introduction|Related Work|Methodology|Methods|Experiments|Results|Discussion|Conclusion|References)$/;
  for (const page of pages) {
    for (let i = 0; i < page.paragraphs.length; i++) {
      const para = page.paragraphs[i].trim();
      if (para.length <= 80 && headingPattern.test(para)) {
        nodes.push({
          id: `auto-${page.pageNumber}-${i}`,
          title: para,
          page: page.pageNumber,
          children: [],
        });
      }
      if (nodes.length >= 24) return nodes;
    }
  }
  return nodes;
}
