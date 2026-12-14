import { stitchSelectedText } from '../../shared/reader-validation';
import type { BlockRole, OutlineNode, PageTextBlock, PageTextData } from '../pages/PaperReader/types';

export const BLOCKS_VERSION = 7;

export interface ViewportSpan {
  str: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontHeight: number;
}

type ColumnZone = 'left' | 'right' | 'full';

interface LineSegment {
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontHeight: number;
  text: string;
  zone: ColumnZone;
}

interface ParagraphCluster {
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontHeight: number;
  zone: ColumnZone;
  lines: string[];
  lastLineRight: number;
  lastLineEndedSentence: boolean;
}

export function detectColumnGutter(spans: ViewportSpan[], pageW: number, pageH: number): number | null {
  const bodySpans = spans.filter((s) => s.top >= pageH * 0.12 && s.bottom <= pageH * 0.88);
  if (bodySpans.length < 16) return null;

  const startX = Math.round(pageW * 0.22);
  const endX = Math.round(pageW * 0.72);
  const maxCross = Math.max(2, Math.floor(bodySpans.length * 0.08));

  let bestStart = -1;
  let bestEnd = -1;
  let curStart = -1;

  for (let x = startX; x <= endX; x += 2) {
    let cross = 0;
    for (const s of bodySpans) {
      if (s.left < x && s.right > x) cross++;
      if (cross > maxCross) break;
    }
    if (cross <= maxCross) {
      if (curStart === -1) curStart = x;
      if (x - curStart > bestEnd - bestStart) {
        bestStart = curStart;
        bestEnd = x;
      }
    } else {
      curStart = -1;
    }
  }

  if (bestStart === -1 || bestEnd - bestStart < 6) return null;
  return (bestStart + bestEnd) / 2;
}

function classifyZone(left: number, right: number, gutterX: number | null): ColumnZone {
  if (gutterX === null) return 'full';
  if (right <= gutterX + 4) return 'left';
  if (left >= gutterX - 4) return 'right';
  return 'full';
}

function buildSegment(spans: ViewportSpan[], gutterX: number | null): LineSegment {
  const text = spans.map((s) => s.str).join(' ').replace(/\s+/g, ' ').trim();
  const left = Math.min(...spans.map((s) => s.left));
  const right = Math.max(...spans.map((s) => s.right));
  const top = Math.min(...spans.map((s) => s.top));
  const bottom = Math.max(...spans.map((s) => s.bottom));
  const fontHeight = spans.reduce((sum, s) => sum + s.fontHeight, 0) / spans.length;
  return { left, right, top, bottom, fontHeight, text, zone: classifyZone(left, right, gutterX) };
}

function splitRowIntoSegments(row: ViewportSpan[], gutterX: number | null): LineSegment[] {
  const sorted = [...row].sort((a, b) => a.left - b.left);
  const segments: LineSegment[] = [];
  let group: ViewportSpan[] = [];

  for (const span of sorted) {
    const prev = group[group.length - 1];
    if (prev) {
      const minFont = Math.min(prev.fontHeight, span.fontHeight);
      const gapThreshold = Math.max(minFont * 1.15, 9);
      const crossesGutter = gutterX !== null && prev.right <= gutterX + 2 && span.left >= gutterX - 2;
      if (span.left - prev.right > gapThreshold || crossesGutter) {
        segments.push(buildSegment(group, gutterX));
        group = [span];
        continue;
      }
    }
    group.push(span);
  }
  if (group.length) segments.push(buildSegment(group, gutterX));
  return segments;
}

const SECTION_HEADING_RE = /^(?:\d+(?:\.\d+)*\.?\s*)?(?:abstract|introduction|background|methods?|methodology|materials?\s+and\s+methods?|results?|discussion|conclusions?|acknowledg?ments?|funding|glossary|references|bibliography|works\s+cited|literature\s+cited|appendix(?:\s+[a-z0-9]+)?|参考文献|摘要|引言|结论|致谢)\s*:?\s*$/i;

function isProseOrHeading(text: string): boolean {
  const trimmed = text.trim();
  if (SECTION_HEADING_RE.test(trimmed)) return true;
  if (trimmed.length >= 20) return true;
  if (/^\d+(?:\.\d+)*\.?\s+[A-Za-z]/.test(trimmed) && trimmed.length >= 6) return true;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length >= 2 && /[A-Za-z]{3,}/.test(trimmed) && !/^[\d.,%<>=\s+-]+$/.test(trimmed);
}

export function clusterViewportSpansToBlocks(
  spans: ViewportSpan[],
  pageW: number,
  pageH: number,
  pageNumber: number,
  fallbackGutterRatio?: number | null,
): PageTextBlock[] {
  if (!spans.length) return [];
  const safeW = Math.max(1, pageW);
  const safeH = Math.max(1, pageH);
  const detectedGutter = detectColumnGutter(spans, safeW, safeH);
  const gutterX = detectedGutter ?? (fallbackGutterRatio && fallbackGutterRatio > 0 ? fallbackGutterRatio * safeW : null);

  const byTop = [...spans].sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: ViewportSpan[][] = [];
  for (const span of byTop) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].top - span.top) <= Math.max(lastRow[0].fontHeight, span.fontHeight) * 0.48) {
      lastRow.push(span);
    } else {
      rows.push([span]);
    }
  }

  const segments = rows.flatMap((row) => splitRowIntoSegments(row, gutterX)).filter((s) => s.text.length > 0);
  const clusters: ParagraphCluster[] = [];

  for (const seg of segments) {
    const segWidth = Math.max(1, seg.right - seg.left);
    let target: ParagraphCluster | undefined;
    let bestScore = Infinity;

    for (let i = clusters.length - 1; i >= 0; i--) {
      if (SECTION_HEADING_RE.test(seg.text)) break;
      const cluster = clusters[i];
      const sameOrFullShortEnd = seg.zone === cluster.zone ||
        (cluster.zone === 'full' && seg.zone === 'left' && Math.abs(seg.left - cluster.left) <= 24);
      if (!sameOrFullShortEnd) continue;

      // Keep section headings separate from body paragraphs even when font sizes are close.
      if (cluster.lines.length === 1 && SECTION_HEADING_RE.test(cluster.lines[0]) &&
        cluster.fontHeight > seg.fontHeight * 1.04) continue;

      const maxFont = Math.max(cluster.fontHeight, seg.fontHeight);
      const verticalGap = seg.top - cluster.bottom;
      if (verticalGap > maxFont * 0.9 || verticalGap < -maxFont * 0.5) continue;
      if (Math.abs(seg.fontHeight - cluster.fontHeight) > maxFont * 0.35) continue;

      const clusterWidth = Math.max(1, cluster.right - cluster.left);
      const overlap = Math.min(seg.right, cluster.right) - Math.max(seg.left, cluster.left);
      const overlapRatio = overlap / Math.min(segWidth, clusterWidth);
      const leftAligned = Math.abs(seg.left - cluster.left) <= Math.max(maxFont * 2.2, 18);
      if (overlapRatio < 0.35 && !leftAligned) continue;

      const indentedStart = seg.left - cluster.left > maxFont * 0.85 && cluster.lines.length >= 1;
      const shortPrevLine = cluster.lines.length >= 2 && cluster.lastLineEndedSentence &&
        cluster.lastLineRight < cluster.right - clusterWidth * 0.2;
      if (indentedStart || shortPrevLine) continue;

      if (verticalGap < bestScore) {
        bestScore = verticalGap;
        target = cluster;
      }
    }

    const endedSentence = /[.!?:;。！？]$/.test(seg.text);
    if (target) {
      target.left = Math.min(target.left, seg.left);
      target.right = Math.max(target.right, seg.right);
      target.bottom = Math.max(target.bottom, seg.bottom);
      target.lines.push(seg.text);
      target.lastLineRight = seg.right;
      target.lastLineEndedSentence = endedSentence;
    } else {
      clusters.push({
        left: seg.left,
        right: seg.right,
        top: seg.top,
        bottom: seg.bottom,
        fontHeight: seg.fontHeight,
        zone: seg.zone,
        lines: [seg.text],
        lastLineRight: seg.right,
        lastLineEndedSentence: endedSentence,
      });
    }
  }

  // Promote solo left-aligned headings/lines above the 2-column region to 'full' so top-to-bottom order holds.
  const rightClusters = clusters.filter((c) => c.zone === 'right');
  const trueTwoColLeft = new Set(
    clusters.filter((c) => c.zone === 'left' && rightClusters.some(
      (r) => r.top <= c.bottom + 80 && r.bottom >= c.top - 80,
    )),
  );
  for (const c of clusters) {
    if (c.zone === 'left' && !trueTwoColLeft.has(c)) c.zone = 'full';
  }

  // Order blocks in natural academic reading order: top full-width -> left col -> right col -> bottom full-width.
  const colClusters = clusters.filter((c) => c.zone === 'left' || c.zone === 'right');
  const firstColTop = colClusters.length ? Math.min(...colClusters.map((c) => c.top)) : Infinity;
  const topFull = clusters.filter((c) => c.zone === 'full' && c.top < firstColTop).sort((a, b) => a.top - b.top);
  const leftCol = clusters.filter((c) => c.zone === 'left').sort((a, b) => a.top - b.top);
  const rightCol = clusters.filter((c) => c.zone === 'right').sort((a, b) => a.top - b.top);
  const bottomFull = clusters.filter((c) => c.zone === 'full' && c.top >= firstColTop).sort((a, b) => a.top - b.top);
  const ordered = [...topFull, ...leftCol, ...rightCol, ...bottomFull];

  const zoneBlocks: { zone: ColumnZone; block: PageTextBlock }[] = [];
  for (const cluster of ordered) {
    const joined = stitchSelectedText(cluster.lines.join('\n'));
    if (!isProseOrHeading(joined)) continue;
    const padX = 0.003;
    const padY = 0.0015;
    const x = Math.max(0, cluster.left / safeW - padX);
    const y = Math.max(0, cluster.top / safeH - padY);
    const w = Math.min(1 - x, (cluster.right - cluster.left) / safeW + padX * 2);
    const h = Math.min(1 - y, (cluster.bottom - cluster.top) / safeH + padY * 2);
    if (w <= 0.02 || h <= 0.006) continue;

    zoneBlocks.push({
      zone: cluster.zone,
      block: {
        id: `p${pageNumber}-b${zoneBlocks.length}`,
        pageNumber,
        index: zoneBlocks.length,
        text: joined,
        rect: { x, y, w, h },
        fontSize: cluster.fontHeight / safeH,
      },
    });
  }

  // Prevent vertical overlap only between consecutive blocks that actually overlap horizontally.
  for (let i = 0; i < zoneBlocks.length; i++) {
    const cur = zoneBlocks[i].block;
    for (let j = i + 1; j < zoneBlocks.length; j++) {
      const next = zoneBlocks[j].block;
      const horizOverlap = Math.min(cur.rect.x + cur.rect.w, next.rect.x + next.rect.w) - Math.max(cur.rect.x, next.rect.x);
      if (horizOverlap <= 0.02) continue;
      if (next.rect.y > cur.rect.y) {
        const maxBottom = next.rect.y - 0.0015;
        if (cur.rect.y + cur.rect.h > maxBottom) {
          cur.rect.h = Math.max(0.006, maxBottom - cur.rect.y);
        }
        break;
      }
    }
  }

  return assignBlockRoles(zoneBlocks.map((item) => item.block), pageNumber);
}

const SKIP_STRIP_RE = /^(?:contents lists available at|journal homepage:|elsevier\b|plos one\s*\||received\s+\d+|accepted\s+\d+|available online\s+\d+|\*?\s*corresponding author|e-?mail address:|1568-9972\/|https?:\/\/(?:dx\.)?doi\.org\/|arxiv:\d{4}\.\d+|article info$|keywords?:?$|equally contributing|©\s*\d{4})/i;
const CAPTION_RE = /^(?:fig(?:ure|\.)?|table|scheme|box|chart)\s*\d+[a-z]?(?:\s*[:.\-–]|\s+[A-Z])/i;

function isNumericTableCell(trimmed: string): boolean {
  if (trimmed.length >= 100) return false;
  if (CAPTION_RE.test(trimmed) || SECTION_HEADING_RE.test(trimmed)) return false;
  const nonSpace = trimmed.replace(/\s+/g, '');
  if (!nonSpace) return false;
  const statChars = (nonSpace.match(/[0-9.%±<>()=,:;/\-–—]/g) ?? []).length;
  const alphaWords = (trimmed.match(/[A-Za-z]{3,}/g) ?? []).length;
  if (statChars / nonSpace.length >= 0.32 && alphaWords < 6) return true;
  if (/^(?:n\s*=\s*\d+|p\s*[<>=≤≥]\s*0?\.\d+|\d+(?:\.\d+)?\s*[±(]\s*\d+)/i.test(trimmed) && alphaWords < 5) {
    return true;
  }
  return false;
}

function assignBlockRoles(blocks: PageTextBlock[], pageNumber: number): PageTextBlock[] {
  const bodyFonts = blocks.filter((b) => b.text.length >= 40).map((b) => b.fontSize).sort((a, b) => a - b);
  const medianFont = bodyFonts.length ? bodyFonts[Math.floor(bodyFonts.length / 2)] : 0.011;

  let prevRole: BlockRole | null = null;
  let prevText = '';

  return blocks.map((block) => {
    const trimmed = block.text.trim();
    const isEdgeStrip = (block.rect.y < 0.055 || block.rect.y + block.rect.h > 0.945) && trimmed.length < 130;
    const isPureNumber = /^(?:page\s*)?\d{1,3}$/i.test(trimmed);

    let role: BlockRole = 'body';
    if (isEdgeStrip || isPureNumber || SKIP_STRIP_RE.test(trimmed) || isNumericTableCell(trimmed)) {
      role = 'skip';
    } else if (CAPTION_RE.test(trimmed)) {
      role = 'caption';
    } else if (
      /^glossary\s*:?\s*$/i.test(prevText) ||
      (trimmed.match(/[A-Z0-9]{2,}\s*=\s*[^;]{2,}/g) ?? []).length >= 3
    ) {
      role = 'glossary';
    } else if (
      pageNumber === 1 &&
      block.rect.y < 0.45 &&
      block.fontSize >= medianFont * 1.32 &&
      trimmed.length >= 14
    ) {
      role = 'title';
    } else if (
      SECTION_HEADING_RE.test(trimmed) ||
      /^\d+(?:\.\d+)*\.?\s+[A-Z][^\n]{2,90}$/.test(trimmed) ||
      (block.fontSize >= medianFont * 1.08 && trimmed.length <= 110 && !/[.?!。！？]$/.test(trimmed))
    ) {
      role = 'heading';
    } else if (prevRole === 'heading' && /^abstract\s*:?\s*$/i.test(prevText)) {
      role = 'abstract';
    }

    prevRole = role;
    prevText = trimmed;
    return { ...block, role };
  });
}

const REFERENCES_HEADING_RE = /^(?:\d+(?:\.\d+)*\.?\s*)?(?:references|bibliography|works cited|literature cited|参考文献)(?:\s*:?\s*$|\s+(?:\[1\]|1\.))/i;

function flattenOutline(nodes: OutlineNode[]): OutlineNode[] {
  const result: OutlineNode[] = [];
  for (const node of nodes) {
    result.push(node);
    if (node.children.length) result.push(...flattenOutline(node.children));
  }
  return result;
}

export function findReferencesStart(
  pagesText: PageTextData[],
  outline: OutlineNode[],
): { pageNumber: number; blockIndex: number } | null {
  if (!pagesText.length) return null;
  const minPreferredPage = pagesText.length <= 3 ? 1 : Math.ceil(pagesText.length * 0.4);

  for (const page of pagesText) {
    if (page.pageNumber < minPreferredPage) continue;
    const blocks = page.blocks ?? [];
    const idx = blocks.findIndex((b) =>
      REFERENCES_HEADING_RE.test(b.text.trim()) ||
      /(?:^|\n)\s*(?:references|bibliography|参考文献)\s*(?:\[1\]|1\.)/i.test(b.text),
    );
    if (idx !== -1) return { pageNumber: page.pageNumber, blockIndex: idx };
  }

  for (const item of flattenOutline(outline)) {
    if (item.page && REFERENCES_HEADING_RE.test(item.title.trim())) {
      const targetPage = pagesText.find((p) => p.pageNumber === item.page);
      const blocks = targetPage?.blocks ?? [];
      const idx = blocks.findIndex((b) =>
        REFERENCES_HEADING_RE.test(b.text.trim()) || /^(?:\[1\]\s+|1\.\s+[A-Z])/.test(b.text.trim()),
      );
      return { pageNumber: item.page, blockIndex: idx !== -1 ? idx : 0 };
    }
  }

  return null;
}

export function getTranslatableBlocksForPage(
  pagesText: PageTextData[],
  outline: OutlineNode[],
  pageNumber: number,
): PageTextBlock[] {
  const pageData = pagesText.find((p) => p.pageNumber === pageNumber);
  const blocks = pageData?.blocks ?? [];
  if (!blocks.length) return [];

  const refStart = findReferencesStart(pagesText, outline);
  const beforeRefs = !refStart
    ? blocks
    : pageNumber > refStart.pageNumber
      ? []
      : pageNumber === refStart.pageNumber
        ? blocks.slice(0, refStart.blockIndex)
        : blocks;

  return beforeRefs.filter((b) => b.role !== 'skip');
}
