import { stitchSelectedText } from '../../shared/reader-validation';
import type {
  BlockRole,
  NormalizedRect,
  PageTextBlock,
  ProtectReason,
} from '../pages/PaperReader/types';
import type { PdfStructLeaf, PdfStructNode, RawPageExtract, RichViewportSpan } from './pdfExtract';

export interface StructLayoutResult {
  blocks: PageTextBlock[];
  coverageRatio: number;
  orphanSpans: RichViewportSpan[];
}

interface StructUnit {
  role: BlockRole;
  spans: RichViewportSpan[];
}

interface LocalLine {
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontHeight: number;
  text: string;
  boldRatio: number;
  italicRatio: number;
  inkHex?: string;
}

const PROTECTED_ROLES = new Set<BlockRole>([
  'author',
  'header_footer',
  'formula',
  'table_cell',
  'figure_label',
  'reference',
  'skip',
]);

const SKIP_ROLES = new Set(['artifact', 'header', 'footer', 'pagination']);
const BLOCK_INNER_ROLES = new Set(['p', 'lbody', 'h', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function roleToProtectReason(role: BlockRole): ProtectReason | undefined {
  switch (role) {
    case 'author':
      return 'author';
    case 'header_footer':
      return 'header_footer';
    case 'formula':
      return 'formula';
    case 'table_cell':
      return 'table';
    case 'figure_label':
      return 'figure_label';
    case 'reference':
      return 'reference';
    case 'skip':
      return 'metadata';
    default:
      return undefined;
  }
}

function normalizeRole(raw: string): string {
  return raw.replace(/^\//, '').trim().toLowerCase();
}

function isChromaticRgb(rgb: [number, number, number]): boolean {
  const max = Math.max(rgb[0], rgb[1], rgb[2]);
  const min = Math.min(rgb[0], rgb[1], rgb[2]);
  return max - min >= 28;
}

function rgbToHex(rgb: [number, number, number]): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

function dominantChromaticHex(spans: RichViewportSpan[]): string | undefined {
  let totalWeight = 0;
  let chromaticWeight = 0;
  const counts = new Map<string, { weight: number; r: number; g: number; b: number }>();

  for (const s of spans) {
    const w = Math.max(1, s.str.replace(/\s+/g, '').length);
    totalWeight += w;
    if (s.fillRgb && isChromaticRgb(s.fillRgb)) {
      chromaticWeight += w;
      const key = `${Math.round(s.fillRgb[0] / 32)}-${Math.round(s.fillRgb[1] / 32)}-${Math.round(s.fillRgb[2] / 32)}`;
      const cur = counts.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
      cur.weight += w;
      cur.r += s.fillRgb[0] * w;
      cur.g += s.fillRgb[1] * w;
      cur.b += s.fillRgb[2] * w;
      counts.set(key, cur);
    }
  }

  if (totalWeight === 0 || chromaticWeight / totalWeight < 0.6) return undefined;
  let best: { weight: number; r: number; g: number; b: number } | undefined;
  for (const entry of counts.values()) {
    if (!best || entry.weight > best.weight) best = entry;
  }
  if (!best) return undefined;
  return rgbToHex([best.r / best.weight, best.g / best.weight, best.b / best.weight]);
}

function isStructNode(item: PdfStructNode | PdfStructLeaf): item is PdfStructNode {
  return 'role' in item && typeof item.role === 'string';
}

function hasChildRole(node: PdfStructNode, roleSet: Set<string>): boolean {
  for (const child of node.children) {
    if (isStructNode(child)) {
      if (roleSet.has(normalizeRole(child.role))) return true;
      if (hasChildRole(child, roleSet)) return true;
    }
  }
  return false;
}

function groupSpansIntoLocalLines(spans: RichViewportSpan[]): LocalLine[] {
  if (!spans.length) return [];

  const byCenter = [...spans].sort((a, b) => {
    const cyA = (a.top + a.bottom) / 2;
    const cyB = (b.top + b.bottom) / 2;
    if (cyA !== cyB) return cyA - cyB;
    return a.left - b.left;
  });

  interface RowBucket {
    spans: RichViewportSpan[];
    mainTop: number;
    mainBottom: number;
    mainCy: number;
    mainFont: number;
  }

  const buckets: RowBucket[] = [];
  for (const span of byCenter) {
    const cy = (span.top + span.bottom) / 2;
    const spanH = Math.max(1, span.bottom - span.top);
    let best: RowBucket | null = null;
    let bestDist = Infinity;

    for (let i = buckets.length - 1; i >= 0; i--) {
      const row = buckets[i];
      const maxF = Math.max(row.mainFont, span.fontHeight);
      const dist = Math.abs(cy - row.mainCy);
      if (dist > maxF * 1.15) continue;
      const rowH = Math.max(1, row.mainBottom - row.mainTop);
      const vOverlap = Math.min(row.mainBottom, span.bottom) - Math.max(row.mainTop, span.top);
      const isSubOrSuper =
        span.fontHeight <= row.mainFont * 0.85 &&
        span.str.trim().length <= 16 &&
        cy >= row.mainTop - row.mainFont * 0.45 &&
        cy <= row.mainBottom + row.mainFont * 0.50;
      const isPromoter =
        (span.fontHeight > row.mainFont * 1.25 || (span.fontHeight > row.mainFont * 1.12 && span.str.trim().length > 6)) &&
        row.spans.every((r) => r.str.trim().length <= 16) &&
        row.mainCy >= span.top - span.fontHeight * 0.45 &&
        row.mainCy <= span.bottom + span.fontHeight * 0.50;
      const isNormal =
        span.fontHeight > row.mainFont * 0.80 &&
        (dist <= maxF * 0.48 || vOverlap >= 0.45 * Math.min(spanH, rowH));
      if ((isNormal || isSubOrSuper || isPromoter) && dist < bestDist) {
        bestDist = dist;
        best = row;
      }
    }

    if (best) {
      const promote =
        (span.fontHeight > best.mainFont * 1.25 || (span.fontHeight > best.mainFont * 1.12 && span.str.trim().length > 6)) &&
        best.spans.every((r) => r.str.trim().length <= 16);
      best.spans.push(span);
      if (promote) {
        best.mainTop = span.top;
        best.mainBottom = span.bottom;
        best.mainCy = cy;
        best.mainFont = span.fontHeight;
      } else if (span.fontHeight >= best.mainFont * 0.82) {
        best.mainTop = Math.min(best.mainTop, span.top);
        best.mainBottom = Math.max(best.mainBottom, span.bottom);
        best.mainCy = (best.mainTop + best.mainBottom) / 2;
        best.mainFont = Math.max(best.mainFont, span.fontHeight);
      }
    } else {
      buckets.push({
        spans: [span],
        mainTop: span.top,
        mainBottom: span.bottom,
        mainCy: cy,
        mainFont: span.fontHeight,
      });
    }
  }

  return buckets.map((bucket) => {
    const ordered = [...bucket.spans].sort((a, b) => a.left - b.left);
    const maxSpanFont = Math.max(...ordered.map((s) => s.fontHeight));
    const dominant = ordered.filter((s) => s.fontHeight >= maxSpanFont * 0.80);
    const fontBasis = dominant.length ? dominant : ordered;

    let fw = 0;
    let fs = 0;
    let cyw = 0;
    let cys = 0;
    for (const s of fontBasis) {
      const w = Math.max(1, s.str.replace(/\s+/g, '').length);
      fw += w;
      fs += s.fontHeight * w;
      cyw += w;
      cys += ((s.top + s.bottom) / 2) * w;
    }
    const fontHeight = fs / Math.max(1, fw);
    const mainCy = cys / Math.max(1, cyw);

    let text = '';
    for (let i = 0; i < ordered.length; i++) {
      const cur = ordered[i];
      const part = cur.str.trim();
      if (!part) continue;
      if (!text) {
        text = part;
        continue;
      }
      const prev = ordered[i - 1];
      const gap = cur.left - prev.right;
      const isScriptSpan = cur.fontHeight <= fontHeight * 0.82 && part.length <= 10 && !/^[,.;:!?)\]]+$/.test(part);
      if (isScriptSpan && gap <= fontHeight * 0.45) {
        const curCy = (cur.top + cur.bottom) / 2;
        if (curCy > mainCy + fontHeight * 0.14) {
          text += `_{${part}}`;
          continue;
        }
        if (curCy < mainCy - fontHeight * 0.16) {
          text += `^{${part}}`;
          continue;
        }
      }
      const isScriptPair = cur.fontHeight <= fontHeight * 0.82 || prev.fontHeight <= fontHeight * 0.82;
      const noSpacePunct = /^[,.;:!?)\]]/.test(part);
      const shouldInsertSpace = !noSpacePunct && (isScriptPair ? gap > fontHeight * 0.14 : gap > -fontHeight * 0.05);
      text += shouldInsertSpace ? ` ${part}` : part;
    }
    text = text.replace(/\s+/g, ' ').trim();

    let totalWeight = 0;
    let boldWeight = 0;
    let italicWeight = 0;
    for (const s of ordered) {
      const w = Math.max(1, s.str.replace(/\s+/g, '').length);
      totalWeight += w;
      if (s.isBold) boldWeight += w;
      if (s.isItalic) italicWeight += w;
    }
    const denom = Math.max(1, totalWeight);
    const inkHex = dominantChromaticHex(ordered);

    return {
      left: Math.min(...ordered.map((s) => s.left)),
      right: Math.max(...ordered.map((s) => s.right)),
      top: Math.min(...ordered.map((s) => s.top)),
      bottom: Math.max(...ordered.map((s) => s.bottom)),
      fontHeight,
      text,
      boldRatio: boldWeight / denom,
      italicRatio: italicWeight / denom,
      ...(inkHex ? { inkHex } : {}),
    };
  }).filter((l) => l.text.length > 0);
}

function splitLinesByColumnBreak(spans: RichViewportSpan[], pageW: number): LocalLine[][] {
  // Preserve structural reading order to detect column jumps inside a single <P>
  const ordered = [...spans].sort((a, b) => (a.streamOrder ?? 0) - (b.streamOrder ?? 0));
  const rawChunks: RichViewportSpan[][] = [];
  let current: RichViewportSpan[] = [];
  let currentLineLeft = 0;

  for (const span of ordered) {
    if (!current.length) {
      current.push(span);
      currentLineLeft = span.left;
      continue;
    }
    const prev = current[current.length - 1];
    const maxF = Math.max(prev.fontHeight, span.fontHeight, 10);
    const sameVisualLine = Math.abs((span.top + span.bottom) / 2 - (prev.top + prev.bottom) / 2) <= maxF * 0.65;
    const jumpedUp = span.top < prev.top - maxF * 2.2;
    const shiftedHoriz = Math.abs(span.left - currentLineLeft) > pageW * 0.18;
    if (jumpedUp && shiftedHoriz) {
      rawChunks.push(current);
      current = [span];
      currentLineLeft = span.left;
    } else {
      current.push(span);
      if (sameVisualLine) {
        currentLineLeft = Math.min(currentLineLeft, span.left);
      } else {
        currentLineLeft = span.left;
      }
    }
  }
  if (current.length) rawChunks.push(current);

  return rawChunks
    .map((chunk) => groupSpansIntoLocalLines(chunk))
    .filter((lines) => lines.length > 0);
}

function lineHeightRatioFor(lines: LocalLine[], fontHeight: number): number | undefined {
  if (lines.length < 2 || fontHeight <= 0) return undefined;
  const deltas: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const d = lines[i].bottom - lines[i - 1].bottom;
    if (d > fontHeight * 0.8 && d < fontHeight * 2.8) deltas.push(d);
  }
  if (!deltas.length) return undefined;
  const sorted = deltas.sort((a, b) => a - b);
  const ratio = sorted[Math.floor((sorted.length - 1) / 2)] / fontHeight;
  return Math.round(Math.min(2.5, Math.max(1.0, ratio)) * 100) / 100;
}

function rectForLines(lines: LocalLine[], safeW: number, safeH: number, fontHeight: number): {
  rect: NormalizedRect;
  lineRects: NormalizedRect[];
} {
  const padX = Math.max(0.003, (fontHeight / safeW) * 0.18);
  const padY = Math.max(0.0018, (fontHeight / safeH) * 0.12);
  const lineRects: NormalizedRect[] = lines.map((line) => {
    const lx = Math.max(0, line.left / safeW - padX);
    const ly = Math.max(0, line.top / safeH - padY);
    const lw = Math.min(1 - lx, (line.right - line.left) / safeW + padX * 2);
    const lh = Math.min(1 - ly, (line.bottom - line.top) / safeH + padY * 2);
    return { x: lx, y: ly, w: Math.max(0.002, lw), h: Math.max(0.002, lh) };
  });
  const x1 = Math.min(...lineRects.map((r) => r.x));
  const y1 = Math.min(...lineRects.map((r) => r.y));
  const x2 = Math.max(...lineRects.map((r) => r.x + r.w));
  const y2 = Math.max(...lineRects.map((r) => r.y + r.h));
  return {
    rect: { x: x1, y: y1, w: Math.max(0.004, x2 - x1), h: Math.max(0.003, y2 - y1) },
    lineRects,
  };
}

export function extractBlocksFromStructTree(raw: RawPageExtract): StructLayoutResult | null {
  if (!raw.structTree) return null;

  const safeW = Math.max(1, raw.width);
  const safeH = Math.max(1, raw.height);
  const activeSpans = raw.spans.filter((s) => !s.isArtifact && Math.abs(s.rotationDeg) <= 45 && s.str.trim().length > 0);
  if (!activeSpans.length) return null;

  const spansByMcid = new Map<string, RichViewportSpan[]>();
  let totalNonArtifactChars = 0;
  for (const s of activeSpans) {
    totalNonArtifactChars += s.str.replace(/\s+/g, '').length;
    if (!s.mcid) continue;
    const list = spansByMcid.get(s.mcid);
    if (list) list.push(s);
    else spansByMcid.set(s.mcid, [s]);
  }
  if (!spansByMcid.size) return null;

  const consumedMcids = new Set<string>();
  const artifactMcids = new Set<string>();
  const units: StructUnit[] = [];

  const collectMcids = (node: PdfStructNode | PdfStructLeaf, out: string[], skipCaption = false): void => {
    if (!isStructNode(node)) {
      out.push(node.id);
      return;
    }
    const r = normalizeRole(node.role);
    if (SKIP_ROLES.has(r)) {
      for (const ch of node.children) {
        const tmp: string[] = [];
        collectMcids(ch, tmp, false);
        for (const id of tmp) artifactMcids.add(id);
      }
      return;
    }
    if (skipCaption && r === 'caption') return;
    for (const ch of node.children) collectMcids(ch, out, skipCaption);
  };

  const emitUnit = (role: BlockRole, mcids: string[]): void => {
    const collected: RichViewportSpan[] = [];
    for (const id of mcids) {
      if (artifactMcids.has(id) || consumedMcids.has(id)) continue;
      const list = spansByMcid.get(id);
      if (list?.length) {
        collected.push(...list);
        consumedMcids.add(id);
      }
    }
    if (collected.length) units.push({ role, spans: collected });
  };

  const walk = (node: PdfStructNode | PdfStructLeaf): void => {
    if (!isStructNode(node)) return;
    const role = normalizeRole(node.role);

    if (SKIP_ROLES.has(role)) {
      const ids: string[] = [];
      collectMcids(node, ids, false);
      for (const id of ids) artifactMcids.add(id);
      return;
    }

    if (role === 'title') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('title', ids);
      return;
    }
    if (role === 'h' || role === 'h1') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('heading1', ids);
      return;
    }
    if (role === 'h2') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('heading2', ids);
      return;
    }
    if (role === 'h3' || role === 'h4' || role === 'h5' || role === 'h6') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('heading3', ids);
      return;
    }
    if (role === 'caption') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('caption', ids);
      return;
    }
    if (role === 'note') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('footnote', ids);
      return;
    }
    if (role === 'formula') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('formula', ids);
      return;
    }
    if (role === 'bibentry') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('reference', ids);
      return;
    }
    if (role === 'table') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('table_cell', ids);
      return;
    }
    if (role === 'figure') {
      // Extract nested Caption separately so figure captions remain translatable
      const extractCaptions = (n: PdfStructNode): void => {
        for (const ch of n.children) {
          if (!isStructNode(ch)) continue;
          if (normalizeRole(ch.role) === 'caption') {
            const cIds: string[] = [];
            collectMcids(ch, cIds);
            emitUnit('caption', cIds);
          } else {
            extractCaptions(ch);
          }
        }
      };
      extractCaptions(node);
      const figIds: string[] = [];
      collectMcids(node, figIds, true);
      emitUnit('figure_label', figIds);
      return;
    }
    if (role === 'li') {
      if (hasChildRole(node, BLOCK_INNER_ROLES)) {
        for (const ch of node.children) walk(ch);
      } else {
        const ids: string[] = [];
        collectMcids(node, ids);
        emitUnit('body', ids);
      }
      return;
    }
    if (role === 'p' || role === 'blockquote' || role === 'quote' || role === 'lbody') {
      const ids: string[] = [];
      collectMcids(node, ids);
      emitUnit('body', ids);
      return;
    }

    for (const ch of node.children) walk(ch);
  };

  walk(raw.structTree);

  const blocks: PageTextBlock[] = [];
  for (const unit of units) {
    const chunkedLines = unit.role === 'body' || unit.role === 'reference'
      ? splitLinesByColumnBreak(unit.spans, safeW)
      : [groupSpansIntoLocalLines(unit.spans)].filter((ls) => ls.length > 0);

    let prevBlockInUnit: PageTextBlock | undefined;
    for (const lines of chunkedLines) {
      const sourceLines = lines.map((l) => l.text);
      const joined = stitchSelectedText(sourceLines.join('\n')).trim();
      if (!joined) continue;

      const avgFont = lines.reduce((sum, l) => sum + l.fontHeight * Math.max(1, l.text.length), 0)
        / Math.max(1, lines.reduce((sum, l) => sum + Math.max(1, l.text.length), 0));
      const { rect, lineRects } = rectForLines(lines, safeW, safeH, avgFont);
      const charTotal = Math.max(1, lines.reduce((sum, l) => sum + Math.max(1, l.text.length), 0));
      const avgBold = lines.reduce((sum, l) => sum + l.boldRatio * Math.max(1, l.text.length), 0) / charTotal;
      const avgItalic = lines.reduce((sum, l) => sum + l.italicRatio * Math.max(1, l.text.length), 0) / charTotal;
      const lineHeightRatio = lineHeightRatioFor(lines, avgFont);
      const inkHex = lines.find((l) => l.inkHex)?.inkHex;
      const isProtected = PROTECTED_ROLES.has(unit.role);
      const protectReason = isProtected ? roleToProtectReason(unit.role) : undefined;
      const idx = blocks.length;
      const id = `p${raw.pageNumber}-b${idx}`;

      const block: PageTextBlock = {
        id,
        pageNumber: raw.pageNumber,
        index: idx,
        text: joined,
        rect,
        lineRects,
        sourceLines,
        fontSize: avgFont / safeH,
        role: unit.role,
        translatable: !isProtected,
        ...(protectReason ? { protectReason } : {}),
        fontWeight: avgBold >= 0.6 ? 'bold' : 'normal',
        fontStyle: avgItalic >= 0.6 ? 'italic' : 'normal',
        ...(lineHeightRatio !== undefined ? { lineHeightRatio } : {}),
        ...(inkHex ? { inkHex } : {}),
        layoutSource: 'struct-tree',
      };

      if (prevBlockInUnit) {
        prevBlockInUnit.continuedByBlockId = id;
        block.continuationOfBlockId = prevBlockInUnit.id;
      }
      prevBlockInUnit = block;
      blocks.push(block);
    }
  }

  let coveredChars = 0;
  for (const s of activeSpans) {
    if (s.mcid && consumedMcids.has(s.mcid)) {
      coveredChars += s.str.replace(/\s+/g, '').length;
    }
  }
  const artifactRefChars = activeSpans
    .filter((s) => s.mcid && artifactMcids.has(s.mcid))
    .reduce((sum, s) => sum + s.str.replace(/\s+/g, '').length, 0);
  const denom = Math.max(1, totalNonArtifactChars - artifactRefChars);
  const coverageRatio = coveredChars / denom;

  // Quality gate: reject degenerate or low-coverage StructTrees
  if (coverageRatio < 0.72) return null;
  if (blocks.length < 2 && totalNonArtifactChars >= 600) return null;
  if (blocks.some((b) => b.role === 'body' && b.rect.h > 0.65 && b.text.length > 2200)) return null;

  const orphanSpans = activeSpans.filter(
    (s) => !s.mcid || (!consumedMcids.has(s.mcid) && !artifactMcids.has(s.mcid)),
  );

  return { blocks, coverageRatio, orphanSpans };
}
