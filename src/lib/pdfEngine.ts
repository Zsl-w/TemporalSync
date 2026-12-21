import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { OutlineNode, PageTextData } from '../pages/PaperReader/types';
import { extractPageSpansAndPrimitives, type RawPageExtract } from './pdfExtract';
import { BLOCKS_VERSION, buildDocumentLayout, clusterViewportSpansToBlocks } from './pdfLayout';
import { extractPageVisualAnchors } from './pdfVisuals';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfDocumentProxy = pdfjsLib.PDFDocumentProxy;
export { pdfjsLib, BLOCKS_VERSION };

export async function openPdfFromBuffer(data: ArrayBuffer): Promise<PdfDocumentProxy> {
  const task = pdfjsLib.getDocument({
    data: new Uint8Array(data),
    useSystemFonts: true,
  });
  try {
    return await task.promise;
  } catch (error) {
    void task.destroy().catch(() => {});
    throw error;
  }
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

export async function extractPageParagraphs(
  pdf: PdfDocumentProxy,
  pageNumber: number,
  fallbackGutterRatio?: number | null,
): Promise<PageTextData> {
  const raw = await extractPageSpansAndPrimitives(pdf, pageNumber);
  const blocks = clusterViewportSpansToBlocks(raw.spans, raw.width, raw.height, pageNumber, fallbackGutterRatio);
  const visuals = await extractPageVisualAnchors(pdf, pageNumber, blocks, {
    primitives: raw.primitives,
    spans: raw.spans,
    pageW: raw.width,
    pageH: raw.height,
  });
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

export async function extractDocumentLayout(
  pdf: PdfDocumentProxy,
  outline?: OutlineNode[],
): Promise<PageTextData[]> {
  const rawPages: RawPageExtract[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    rawPages.push(await extractPageSpansAndPrimitives(pdf, p));
  }
  const resolvedOutline = outline ?? await extractOutline(pdf);
  return buildDocumentLayout(rawPages, resolvedOutline);
}

export async function extractAllPagesWithDocumentGutter(pdf: PdfDocumentProxy): Promise<PageTextData[]> {
  return extractDocumentLayout(pdf, []);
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
