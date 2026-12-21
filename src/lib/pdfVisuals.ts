import * as pdfjsLib from 'pdfjs-dist';
import type { NormalizedRect, PageTextBlock, PageVisualAnchor } from '../pages/PaperReader/types';
import type { HorizontalRule, PageGraphicPrimitives, RichViewportSpan } from './pdfExtract';

function multiplyMatrices(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function rectFromCtm(ctm: number[], viewportTransform: number[], pageW: number, pageH: number): NormalizedRect | null {
  const m = multiplyMatrices(viewportTransform, ctm);
  const corners = [
    [m[4], m[5]],
    [m[0] + m[4], m[1] + m[5]],
    [m[2] + m[4], m[3] + m[5]],
    [m[0] + m[2] + m[4], m[1] + m[3] + m[5]],
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const minX = Math.max(0, Math.min(...xs) / pageW);
  const maxX = Math.min(1, Math.max(...xs) / pageW);
  const minY = Math.max(0, Math.min(...ys) / pageH);
  const maxY = Math.min(1, Math.max(...ys) / pageH);
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 0.14 || h < 0.08) return null;
  if (minY < 0.09 && h < 0.12 && w < 0.28) return null;
  return { x: minX, y: minY, w, h };
}

function rectsOverlap(a: NormalizedRect, b: NormalizedRect, threshold = 0.35): boolean {
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ix <= 0 || iy <= 0) return false;
  const inter = ix * iy;
  const minArea = Math.min(a.w * a.h, b.w * b.h);
  return inter / Math.max(minArea, 1e-6) > threshold;
}

function rectContainsCenter(outer: NormalizedRect, inner: NormalizedRect): boolean {
  const cx = inner.x + inner.w / 2;
  const cy = inner.y + inner.h / 2;
  return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;
}

function horizOverlapRatio(x1a: number, x2a: number, x1b: number, x2b: number): number {
  const overlap = Math.min(x2a, x2b) - Math.max(x1a, x1b);
  if (overlap <= 0) return 0;
  const minW = Math.min(x2a - x1a, x2b - x1b);
  return overlap / Math.max(minW, 1e-6);
}

const CAPTION_TABLE_RE = /^\s*(?:(?:supplementary|supplemental|extended\s+data)\s+)?(?:table|e-?table)\b/i;
const CAPTION_LABEL_RE = /^(?:(?:supplementary|supplemental|extended\s+data)\s+)?(?:fig(?:ure|\.)?|table|e-?table|e-?fig(?:ure|\.)?|scheme|box|chart)\s*(?:[se]-?)?\d+[A-Za-z]?/i;
const CAPTION_PROSE_FOLLOW_RE = /^\s+(?:shows|presents|summarizes|lists|compares|displays|illustrates|depicts|reports|contains|gives|provides|indicates|demonstrates|is|was|are|were|and|or|in|of|for|to|with)\b/i;

function isVisualCaptionText(text: string): boolean {
  const plain = text.replace(/[_^]\{([^}]*)\}/g, '$1').trim();
  const match = plain.match(CAPTION_LABEL_RE);
  if (!match) return false;
  const rest = plain.slice(match[0].length);
  if (!rest.trim()) return true;
  if (/^\s*[:.\-–—]/.test(rest)) return true;
  if (CAPTION_PROSE_FOLLOW_RE.test(rest)) return false;
  return /^\s+\S/.test(rest);
}
const MATH_SYMBOL_RE = /[=∑∫√≤≥∈∀∂→←↔⇒⇔±×÷≈∝∞∏≠⊂⊆⊃⊇∪∩∇λμσθαβγδεφωρπΔΣΩΠ·′∗⟨⟩‖∥]/g;
const EQ_NUMBER_RE = /\((?:\d+(?:\.\d+)?|[A-Za-z]\.?\d+)\)\s*$/;
const NUMERIC_CELL_TOKEN_RE = /^[\d.,%±<>≤≥()=:/\-–—+eE]+$/;

interface RuleGroup {
  rules: HorizontalRule[];
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

function groupBooktabsRules(hRules: HorizontalRule[]): RuleGroup[] {
  const valid = hRules
    .filter((r) => r.x2 - r.x1 >= 0.14 && r.y >= 0.04 && r.y <= 0.96)
    .sort((a, b) => a.y - b.y || a.x1 - b.x1);

  const groups: RuleGroup[] = [];
  for (const rule of valid) {
    let best: RuleGroup | undefined;
    let bestGap = Infinity;
    for (const g of groups) {
      const overlap = horizOverlapRatio(g.x1, g.x2, rule.x1, rule.x2);
      if (overlap < 0.5) continue;
      const gap = rule.y - g.y2;
      const maxGap = overlap >= 0.72 ? 0.62 : 0.35;
      if (gap < -0.002 || gap > maxGap) continue;
      if (gap < bestGap) {
        bestGap = gap;
        best = g;
      }
    }
    if (best) {
      best.rules.push(rule);
      best.x1 = Math.min(best.x1, rule.x1);
      best.x2 = Math.max(best.x2, rule.x2);
      best.y2 = Math.max(best.y2, rule.y);
    } else {
      groups.push({ rules: [rule], x1: rule.x1, x2: rule.x2, y1: rule.y, y2: rule.y });
    }
  }

  return groups.filter((g) => g.rules.length >= 2 && g.y2 - g.y1 >= 0.025 && g.x2 - g.x1 >= 0.15);
}

interface NormalizedLine {
  left: number;
  right: number;
  top: number;
  bottom: number;
  text: string;
  mathFontRatio: number;
  mathSymbolRatio: number;
  totalChars: number;
  spanCount: number;
  numericSpanRatio: number;
}

function rowToNormalizedLine(ordered: RichViewportSpan[], safeW: number, safeH: number): NormalizedLine | null {
  const text = ordered.map((s) => s.str).join(' ').replace(/\s+/g, ' ').trim();
  if (!text.length) return null;
  const left = Math.min(...ordered.map((s) => s.left)) / safeW;
  const right = Math.max(...ordered.map((s) => s.right)) / safeW;
  const top = Math.min(...ordered.map((s) => s.top)) / safeH;
  const bottom = Math.max(...ordered.map((s) => s.bottom)) / safeH;

  let totalChars = 0;
  let mathFontChars = 0;
  let numericSpans = 0;
  for (const s of ordered) {
    const compact = s.str.replace(/\s+/g, '');
    const len = compact.length;
    if (!len) continue;
    totalChars += len;
    if (s.isMathFont) mathFontChars += len;
    if (NUMERIC_CELL_TOKEN_RE.test(compact)) numericSpans++;
  }
  const compactAll = text.replace(/\s+/g, '');
  const symbolMatches = compactAll.match(MATH_SYMBOL_RE)?.length ?? 0;

  return {
    left: Math.max(0, left),
    right: Math.min(1, right),
    top: Math.max(0, top),
    bottom: Math.min(1, bottom),
    text,
    mathFontRatio: totalChars > 0 ? mathFontChars / totalChars : 0,
    mathSymbolRatio: compactAll.length > 0 ? symbolMatches / compactAll.length : 0,
    totalChars: compactAll.length,
    spanCount: ordered.length,
    numericSpanRatio: ordered.length > 0 ? numericSpans / ordered.length : 0,
  };
}

function buildNormalizedLines(spans: RichViewportSpan[], pageW: number, pageH: number): NormalizedLine[] {
  if (!spans.length) return [];
  const safeW = Math.max(1, pageW);
  const safeH = Math.max(1, pageH);
  const sorted = [...spans].sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: RichViewportSpan[][] = [];

  for (const s of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last[0].bottom - s.bottom) <= Math.max(last[0].fontHeight, s.fontHeight) * 0.48) {
      last.push(s);
    } else {
      rows.push([s]);
    }
  }

  return rows
    .map((row) => rowToNormalizedLine([...row].sort((a, b) => a.left - b.left), safeW, safeH))
    .filter((line): line is NormalizedLine => line !== null);
}

// Split rows horizontally across column gutters so display formulas never merge with adjacent-column prose.
function buildColumnSplitLines(spans: RichViewportSpan[], pageW: number, pageH: number): NormalizedLine[] {
  if (!spans.length) return [];
  const safeW = Math.max(1, pageW);
  const safeH = Math.max(1, pageH);
  const sorted = [...spans].sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: RichViewportSpan[][] = [];

  for (const s of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last[0].bottom - s.bottom) <= Math.max(last[0].fontHeight, s.fontHeight) * 0.48) {
      last.push(s);
    } else {
      rows.push([s]);
    }
  }

  const out: NormalizedLine[] = [];
  for (const row of rows) {
    const ordered = [...row].sort((a, b) => a.left - b.left);
    const segments: RichViewportSpan[][] = [[ordered[0]]];
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1];
      const curr = ordered[i];
      const gap = curr.left - prev.right;
      const maxFont = Math.max(prev.fontHeight, curr.fontHeight, 1);
      const isRightEqNum = EQ_NUMBER_RE.test(curr.str.trim()) && curr.str.trim().length <= 8;
      // Keep right-aligned equation numbers like (1) attached to the same-column equation.
      if (gap > maxFont * 3.2 && !(isRightEqNum && gap < safeW * 0.22)) {
        segments.push([curr]);
      } else {
        segments[segments.length - 1].push(curr);
      }
    }
    for (const seg of segments) {
      const line = rowToNormalizedLine(seg, safeW, safeH);
      if (line) out.push(line);
    }
  }
  return out;
}

function hasTableLikeContent(lines: NormalizedLine[], rect: NormalizedRect, shadedBoxes: NormalizedRect[]): boolean {
  const inside = lines.filter((l) => rectContainsCenter(rect, { x: l.left, y: l.top, w: l.right - l.left, h: l.bottom - l.top }));
  if (!inside.length) return false;
  const avgLineLen = inside.reduce((sum, l) => sum + l.text.length, 0) / inside.length;
  const proseLineCount = inside.filter((l) => l.text.length >= 55 && l.numericSpanRatio < 0.20 && l.spanCount <= 4).length;
  if (inside.length >= 2 && proseLineCount / inside.length >= 0.65 && avgLineLen >= 55) return false;
  if (shadedBoxes.some((b) => rectsOverlap(b, rect, 0.35))) return true;
  const multiColOrNumeric = inside.filter((l) => l.spanCount >= 2 || l.numericSpanRatio >= 0.35 || /[0-9]\s*(?:±|\(|%)/.test(l.text));
  return multiColOrNumeric.length >= 2 || (inside.length >= 2 && multiColOrNumeric.length >= 1);
}

function isDisplayFormulaLine(line: NormalizedLine): boolean {
  if (CAPTION_LABEL_RE.test(line.text)) return false;
  if (line.totalChars < 2) return false;
  const widthNorm = line.right - line.left;
  const centerOffset = Math.abs((line.left + line.right) / 2 - 0.5);
  const hasEqNumber = EQ_NUMBER_RE.test(line.text);
  const hasEquals = /[=≈≤≥<>≡∝→]/.test(line.text);
  const longAlphaWords = (line.text.match(/\b[A-Za-z]{4,}\b/g) ?? []).length;

  // Exclude ordinary prose sentences that happen to contain a few symbols.
  if (!hasEqNumber && longAlphaWords >= 4 && line.mathFontRatio < 0.45) return false;
  if (!hasEqNumber && longAlphaWords >= 8 && line.mathFontRatio < 0.45) return false;

  if (hasEqNumber && (line.mathFontRatio >= 0.12 || line.mathSymbolRatio >= 0.05 || (hasEquals && widthNorm < 0.85))) {
    return true;
  }
  if (line.mathFontRatio >= 0.35 && (widthNorm < 0.78 || centerOffset < 0.14) && (hasEquals || line.mathSymbolRatio >= 0.06)) {
    return true;
  }
  if (line.mathSymbolRatio >= 0.14 && hasEquals && (widthNorm < 0.72 || centerOffset < 0.12)) {
    return true;
  }
  if (line.mathFontRatio >= 0.6 && widthNorm < 0.65 && line.totalChars >= 3) {
    return true;
  }
  return false;
}

export function detectVisualAnchorsFromPrimitives(
  pageNumber: number,
  pageW: number,
  pageH: number,
  spans: RichViewportSpan[],
  blocks: PageTextBlock[],
  primitives: PageGraphicPrimitives,
): PageVisualAnchor[] {
  const safeW = Math.max(1, pageW);
  const safeH = Math.max(1, pageH);
  const lines = buildNormalizedLines(spans, safeW, safeH);
  const imageCandidates = primitives.imageRects.filter((r) =>
    r.w >= 0.14 &&
    r.h >= 0.08 &&
    !(r.y < 0.09 && r.h < 0.12 && r.w < 0.28),
  );

  const captions = blocks.filter((b) =>
    b.role === 'caption' || isVisualCaptionText(b.text.trim()),
  );
  const tableCaptions = captions.filter((c) => CAPTION_TABLE_RE.test(c.text));
  const figureCaptions = captions.filter((c) => !CAPTION_TABLE_RE.test(c.text));

  const visuals: PageVisualAnchor[] = [];
  const claimedCaptionIds = new Set<string>();
  const claimedImages = new Set<number>();

  // 1. Table detection from booktabs / aligned horizontal rules
  const ruleGroups = groupBooktabsRules(primitives.hRules);
  for (const group of ruleGroups) {
    const groupRect: NormalizedRect = {
      x: Math.max(0, group.x1 - 0.008),
      y: Math.max(0, group.y1 - 0.006),
      w: Math.min(1, group.x2 - group.x1 + 0.016),
      h: Math.min(1, group.y2 - group.y1 + 0.012),
    };

    // Match nearby Table caption immediately above (or overlapping horizontally)
    const matchedCap = tableCaptions.find((cap) => {
      if (claimedCaptionIds.has(cap.id)) return false;
      const horiz = horizOverlapRatio(group.x1, group.x2, cap.rect.x, cap.rect.x + cap.rect.w);
      if (horiz < 0.25 && !(groupRect.w > 0.45 && cap.rect.w > 0.4)) return false;
      const gapBelowCap = group.y1 - (cap.rect.y + cap.rect.h);
      const gapAboveCap = cap.rect.y - group.y2;
      return (gapBelowCap >= -0.01 && gapBelowCap <= 0.08) || (gapAboveCap >= -0.01 && gapAboveCap <= 0.06);
    });

    // Reject spurious 2-rule pairs (e.g. header/footer dividers) with no caption and no table content
    if (!matchedCap) {
      if (groupRect.h > 0.78) continue;
      if (group.rules.length < 3 && !hasTableLikeContent(lines, groupRect, primitives.shadedBoxes)) continue;
      if (!hasTableLikeContent(lines, groupRect, primitives.shadedBoxes)) continue;
    }

    // Clamp top below caption if caption sits above so caption stays translatable
    let y = groupRect.y;
    let h = groupRect.h;
    if (matchedCap && matchedCap.rect.y + matchedCap.rect.h <= group.y1 + 0.015) {
      const capBottom = matchedCap.rect.y + matchedCap.rect.h + 0.003;
      if (capBottom > y) {
        h = Math.max(0.02, y + h - capBottom);
        y = capBottom;
      }
    }

    if (matchedCap) claimedCaptionIds.add(matchedCap.id);
    const labelMatch = matchedCap?.text.match(CAPTION_LABEL_RE);
    visuals.push({
      id: `p${pageNumber}-v${visuals.length}`,
      pageNumber,
      kind: 'table',
      rect: { x: groupRect.x, y, w: Math.min(1 - groupRect.x, groupRect.w), h: Math.min(1 - y, h) },
      ...(matchedCap ? { captionBlockId: matchedCap.id } : {}),
      label: labelMatch ? labelMatch[0] : 'Table',
    });
  }

  // 2. Remaining Table captions: image match, dense numeric cluster, or gap detection
  for (const cap of tableCaptions) {
    if (claimedCaptionIds.has(cap.id)) continue;
    const labelMatch = cap.text.match(CAPTION_LABEL_RE);
    const label = labelMatch ? labelMatch[0] : 'Table';

    const imgIdx = imageCandidates.findIndex((img, idx) => {
      if (claimedImages.has(idx)) return false;
      const horizOverlap = Math.min(img.x + img.w, cap.rect.x + cap.rect.w) - Math.max(img.x, cap.rect.x);
      const nearHoriz = horizOverlap > 0.08 || (img.w > 0.45 && cap.rect.w > 0.45);
      return nearHoriz && img.y >= cap.rect.y && img.y <= cap.rect.y + cap.rect.h + 0.08;
    });
    if (imgIdx !== -1) {
      claimedImages.add(imgIdx);
      claimedCaptionIds.add(cap.id);
      visuals.push({
        id: `p${pageNumber}-v${visuals.length}`,
        pageNumber,
        kind: 'table',
        rect: imageCandidates[imgIdx],
        captionBlockId: cap.id,
        label,
      });
      continue;
    }

    // Dense multi-column / numeric cluster below caption
    const capBottom = cap.rect.y + cap.rect.h;
    const isStandaloneLabel = cap.text.trim().length <= 24;
    const tableLines = lines.filter((l) =>
      l.top >= capBottom - 0.004 &&
      l.top <= capBottom + 0.78 &&
      horizOverlapRatio(l.left, l.right, cap.rect.x, Math.max(cap.rect.x + cap.rect.w, 0.85)) > 0.15,
    ).sort((a, b) => a.top - b.top);

    const clusterLines: NormalizedLine[] = [];
    let skippedTitleLines = 0;
    for (const line of tableLines) {
      const isTableRow = line.numericSpanRatio >= 0.25 || line.spanCount >= 3 || /[0-9]\s*(?:±|\(|%)/.test(line.text);
      const isHeaderRow = clusterLines.length === 0 && line.spanCount >= 2 && line.text.length < 140;
      if (isTableRow || isHeaderRow) {
        if (clusterLines.length && line.top - clusterLines[clusterLines.length - 1].bottom > 0.05) break;
        clusterLines.push(line);
      } else if (
        clusterLines.length === 0 &&
        isStandaloneLabel &&
        skippedTitleLines < 2 &&
        line.text.length < 140 &&
        line.top - capBottom < 0.04 * (skippedTitleLines + 1)
      ) {
        skippedTitleLines++;
        continue;
      } else if (clusterLines.length >= 2) {
        break;
      } else {
        break;
      }
    }

    if (clusterLines.length >= 2) {
      const x1 = Math.max(0.02, Math.min(...clusterLines.map((l) => l.left)) - 0.008);
      const x2 = Math.min(0.98, Math.max(...clusterLines.map((l) => l.right)) + 0.008);
      const y1 = Math.max(capBottom + 0.003, Math.min(...clusterLines.map((l) => l.top)) - 0.005);
      const y2 = Math.min(0.98, Math.max(...clusterLines.map((l) => l.bottom)) + 0.006);
      claimedCaptionIds.add(cap.id);
      visuals.push({
        id: `p${pageNumber}-v${visuals.length}`,
        pageNumber,
        kind: 'table',
        rect: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
        captionBlockId: cap.id,
        label,
      });
      continue;
    }

    // Gap fallback below Table caption
    const capX1 = cap.rect.x;
    const capX2 = cap.rect.x + cap.rect.w;
    const belowBlocks = blocks.filter((b) =>
      b.id !== cap.id &&
      b.rect.y >= capBottom - 0.005 &&
      (Math.min(b.rect.x + b.rect.w, capX2) - Math.max(b.rect.x, capX1)) > 0.05,
    );
    const bottomBound = belowBlocks.length
      ? Math.min(...belowBlocks.map((b) => b.rect.y)) - 0.006
      : 0.92;
    const topY = capBottom + 0.004;
    const gapH = bottomBound - topY;
    if (gapH >= 0.09) {
      claimedCaptionIds.add(cap.id);
      visuals.push({
        id: `p${pageNumber}-v${visuals.length}`,
        pageNumber,
        kind: 'table',
        rect: {
          x: Math.max(0.04, capX1 - 0.01),
          y: topY,
          w: Math.min(0.92, Math.max(cap.rect.w + 0.02, 0.45)),
          h: Math.min(0.65, gapH),
        },
        captionBlockId: cap.id,
        label,
      });
    }
  }

  // 3. Figure detection from raster imageRects + caption-guided gap detection
  for (const cap of figureCaptions) {
    if (claimedCaptionIds.has(cap.id)) continue;
    const labelMatch = cap.text.match(CAPTION_LABEL_RE);
    const label = labelMatch ? labelMatch[0] : 'Figure';

    const imgIdx = imageCandidates.findIndex((img, idx) => {
      if (claimedImages.has(idx)) return false;
      const horizOverlap = Math.min(img.x + img.w, cap.rect.x + cap.rect.w) - Math.max(img.x, cap.rect.x);
      const nearHoriz = horizOverlap > 0.08 || (img.w > 0.45 && cap.rect.w > 0.45);
      if (!nearHoriz) return false;
      return img.y + img.h <= cap.rect.y + 0.03 && cap.rect.y - (img.y + img.h) <= 0.08;
    });

    if (imgIdx !== -1) {
      claimedImages.add(imgIdx);
      claimedCaptionIds.add(cap.id);
      visuals.push({
        id: `p${pageNumber}-v${visuals.length}`,
        pageNumber,
        kind: 'figure',
        rect: imageCandidates[imgIdx],
        captionBlockId: cap.id,
        label,
      });
      continue;
    }

    // Vector diagram box detection above Figure caption (e.g. stroked diagram frames + colored stage boxes)
    const capX1 = cap.rect.x;
    const capX2 = cap.rect.x + cap.rect.w;
    const candidateVectorBoxes = [...(primitives.vectorBoxes ?? []), ...primitives.shadedBoxes].filter((box) => {
      if (box.y + box.h > cap.rect.y + 0.02 || cap.rect.y - (box.y + box.h) > 0.08) return false;
      const horizOverlap = Math.min(box.x + box.w, capX2) - Math.max(box.x, capX1);
      if (horizOverlap < 0.04 && !(box.w > 0.3 && cap.rect.w > 0.3)) return false;
      // Reject prose callout boxes (like shaded Abstract)
      const hasLongProse = blocks.some((b) =>
        b.id !== cap.id &&
        b.text.trim().length >= 120 &&
        rectContainsCenter(box, b.rect),
      );
      return !hasLongProse;
    });

    if (candidateVectorBoxes.length > 0) {
      const vx1 = Math.max(0.02, Math.min(...candidateVectorBoxes.map((b) => b.x)) - 0.004);
      const vy1 = Math.max(0.02, Math.min(...candidateVectorBoxes.map((b) => b.y)) - 0.004);
      const vx2 = Math.min(0.98, Math.max(...candidateVectorBoxes.map((b) => b.x + b.w)) + 0.004);
      const vy2 = Math.min(cap.rect.y - 0.002, Math.max(...candidateVectorBoxes.map((b) => b.y + b.h)) + 0.004);
      const figRect: NormalizedRect = { x: vx1, y: vy1, w: vx2 - vx1, h: vy2 - vy1 };
      if (figRect.w >= 0.14 && figRect.h >= 0.05 && !visuals.some((v) => rectsOverlap(v.rect, figRect, 0.5))) {
        claimedCaptionIds.add(cap.id);
        visuals.push({
          id: `p${pageNumber}-v${visuals.length}`,
          pageNumber,
          kind: 'figure',
          rect: figRect,
          captionBlockId: cap.id,
          label,
        });
        continue;
      }
    }

    // Caption-guided gap detection above Figure caption (also captures vector diagrams with short labels)
    const aboveBlocks = blocks.filter((b) =>
      b.id !== cap.id &&
      b.rect.y + b.rect.h <= cap.rect.y + 0.005 &&
      (Math.min(b.rect.x + b.rect.w, capX2) - Math.max(b.rect.x, capX1)) > 0.05 &&
      b.text.trim().length >= 30 &&
      !candidateVectorBoxes.some((box) => rectContainsCenter(box, b.rect)),
    );
    const topBound = aboveBlocks.length
      ? Math.max(...aboveBlocks.map((b) => b.rect.y + b.rect.h)) + 0.006
      : 0.06;
    const gapH = cap.rect.y - topBound - 0.006;
    if (gapH >= 0.10) {
      const figRect: NormalizedRect = {
        x: Math.max(0.04, capX1 - 0.01),
        y: topBound,
        w: Math.min(0.92, Math.max(cap.rect.w + 0.02, 0.42)),
        h: Math.min(0.65, gapH),
      };
      if (!visuals.some((v) => rectsOverlap(v.rect, figRect, 0.5))) {
        claimedCaptionIds.add(cap.id);
        visuals.push({
          id: `p${pageNumber}-v${visuals.length}`,
          pageNumber,
          kind: 'figure',
          rect: figRect,
          captionBlockId: cap.id,
          label,
        });
      }
    }
  }

  // Standalone significant raster images without a caption match
  for (let i = 0; i < imageCandidates.length; i++) {
    if (claimedImages.has(i)) continue;
    const img = imageCandidates[i];
    if (visuals.some((v) => rectsOverlap(v.rect, img))) continue;
    visuals.push({
      id: `p${pageNumber}-v${visuals.length}`,
      pageNumber,
      kind: 'figure',
      rect: img,
      label: 'Figure',
    });
  }

  // 4. Display formula detection (outside already-claimed figure/table regions, split across column gutters)
  const splitLines = buildColumnSplitLines(spans, safeW, safeH);
  const formulaLines = splitLines.filter((line) => {
    const lineRect: NormalizedRect = {
      x: line.left,
      y: line.top,
      w: Math.max(0.001, line.right - line.left),
      h: Math.max(0.001, line.bottom - line.top),
    };
    if (visuals.some((v) => rectContainsCenter(v.rect, lineRect))) return false;
    return isDisplayFormulaLine(line);
  });

  // Merge vertically adjacent formula lines in the same column into single anchors
  const formulaGroups: NormalizedLine[][] = [];
  for (const line of formulaLines) {
    let targetGroup: NormalizedLine[] | undefined;
    for (let i = formulaGroups.length - 1; i >= 0; i--) {
      const group = formulaGroups[i];
      const prev = group[group.length - 1];
      if (line.top - prev.bottom > 0.025 || line.top < prev.top - 0.005) continue;
      const gLeft = Math.min(...group.map((l) => l.left));
      const gRight = Math.max(...group.map((l) => l.right));
      const gCenter = (gLeft + gRight) / 2;
      const lineCenter = (line.left + line.right) / 2;
      const hasHorizOverlap = horizOverlapRatio(gLeft, gRight, line.left, line.right) >= 0.15;
      const sameColumn = Math.abs(gCenter - lineCenter) <= 0.22;
      if (hasHorizOverlap && sameColumn) {
        targetGroup = group;
        break;
      }
    }
    if (targetGroup) {
      targetGroup.push(line);
    } else {
      formulaGroups.push([line]);
    }
  }

  for (const group of formulaGroups) {
    const x1 = Math.max(0, Math.min(...group.map((l) => l.left)) - 0.006);
    const x2 = Math.min(1, Math.max(...group.map((l) => l.right)) + 0.006);
    const y1 = Math.max(0, Math.min(...group.map((l) => l.top)) - 0.004);
    const y2 = Math.min(1, Math.max(...group.map((l) => l.bottom)) + 0.004);
    const eqMatch = group.map((l) => l.text.match(EQ_NUMBER_RE)?.[0]?.trim()).find(Boolean);
    visuals.push({
      id: `p${pageNumber}-v${visuals.length}`,
      pageNumber,
      kind: 'formula',
      rect: { x: x1, y: y1, w: Math.min(1 - x1, x2 - x1), h: Math.min(1 - y1, y2 - y1) },
      label: eqMatch || 'Formula',
    });
  }

  return visuals
    .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)
    .map((v, idx) => ({ ...v, id: `p${pageNumber}-v${idx}` }));
}

export async function extractPageVisualAnchors(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  blocks: PageTextBlock[],
  preExtracted?: {
    primitives: PageGraphicPrimitives;
    spans: RichViewportSpan[];
    pageW: number;
    pageH: number;
  },
): Promise<PageVisualAnchor[]> {
  if (preExtracted) {
    return detectVisualAnchorsFromPrimitives(
      pageNumber,
      preExtracted.pageW,
      preExtracted.pageH,
      preExtracted.spans,
      blocks,
      preExtracted.primitives,
    );
  }

  // Backward-compatible 3-arg path: extract image XObject bounds only
  const imageRects: NormalizedRect[] = [];
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const pageW = Math.max(1, viewport.width);
  const pageH = Math.max(1, viewport.height);

  try {
    const ops = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    const stack: number[][] = [];
    let ctm = [1, 0, 0, 1, 0, 0];

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];
      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrices(ctm, args as number[]);
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject
      ) {
        const rect = rectFromCtm(ctm, viewport.transform, pageW, pageH);
        if (rect && !imageRects.some((c) => rectsOverlap(c, rect))) {
          imageRects.push(rect);
        }
      }
    }
  } catch {
    // Caption-guided fallback still works even if operator list fails.
  }

  return detectVisualAnchorsFromPrimitives(pageNumber, pageW, pageH, [], blocks, {
    imageRects,
    hRules: [],
    vRules: [],
    shadedBoxes: [],
  });
}
