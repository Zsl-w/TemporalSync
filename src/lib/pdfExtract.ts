import * as pdfjsLib from 'pdfjs-dist';
import type { NormalizedRect } from '../pages/PaperReader/types';
import type { ViewportSpan } from './pdfLayout';

export interface PdfStructLeaf {
  type: string;
  id: string;
}

export interface PdfStructNode {
  role: string;
  children: Array<PdfStructNode | PdfStructLeaf>;
}

export interface RichViewportSpan extends ViewportSpan {
  fontName: string;
  fontFamily: string;
  isBold: boolean;
  isItalic: boolean;
  isMathFont: boolean;
  isMonoFont: boolean;
  rotationDeg: number;
  mcid?: string;
  isArtifact?: boolean;
  hasEOL?: boolean;
  streamOrder?: number;
  fillRgb?: [number, number, number];
}

export interface HorizontalRule {
  y: number;
  x1: number;
  x2: number;
}

export interface VerticalRule {
  x: number;
  y1: number;
  y2: number;
}

export interface PageGraphicPrimitives {
  imageRects: NormalizedRect[];
  hRules: HorizontalRule[];
  vRules: VerticalRule[];
  shadedBoxes: NormalizedRect[];
  vectorBoxes?: NormalizedRect[];
}

export interface RawPageExtract {
  pageNumber: number;
  width: number;
  height: number;
  spans: RichViewportSpan[];
  primitives: PageGraphicPrimitives;
  structTree?: PdfStructNode | null;
}

const BOLD_FONT_RE = /(?:bold|black|heavy|demi|semibold|semi-bold|extrab|ultrab|cmbx|nimbusromno9l-medi|urwpalladiol-bold|[-_](?:med(?:i|ium)?|bd|bld)(?:\b|$)|(?:^|[^a-z])med(?:i|ium)?(?:[^a-z]|$))/i;
const ITALIC_FONT_RE = /(?:italic|oblique|slant|cmti|cmmi|[-_](?:it|obl)(?:\b|$)|it\d{0,2}$)/i;
const MATH_FONT_RE = /(?:cmmi|cmsy|cmex|math|symbol|mtex|mtsy|stix|cambriamath|msbm|msam|euclid|txsy|txmi|pxsy|pxmi|rsfso|eufm|fourier-ml|libertinusmath)/i;
const MONO_FONT_RE = /(?:mono|courier|cmtt|consolas|inconsolata|menlo|monaco|dejavusansmono|firacode|sourcecode|tt\d{0,2}$)/i;

// pdfjs-dist v6 DrawOPS numeric tags inside constructPath draw buffers
const DRAW_OP_MOVE_TO = 0;
const DRAW_OP_LINE_TO = 1;
const DRAW_OP_CURVE_TO = 2;
const DRAW_OP_QUAD_CURVE_TO = 3;
const DRAW_OP_CLOSE_PATH = 4;

interface Point2D {
  x: number;
  y: number;
}

interface TextStyleLike {
  fontFamily?: string;
  ascent?: number;
  descent?: number;
  vertical?: boolean;
}

export function classifyFontFlags(fontName: string, fontFamily: string): {
  isBold: boolean;
  isItalic: boolean;
  isMathFont: boolean;
  isMonoFont: boolean;
} {
  const combined = `${fontName} ${fontFamily}`.trim();
  const isMathFont = MATH_FONT_RE.test(combined);
  const isMonoFont = MONO_FONT_RE.test(combined);
  const isBold = BOLD_FONT_RE.test(combined);
  const isItalic = ITALIC_FONT_RE.test(combined);
  return { isBold, isItalic, isMathFont, isMonoFont };
}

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

function applyMatrix(m: number[], x: number, y: number): Point2D {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

function normalizeRectFromPoints(
  points: Point2D[],
  viewportTransform: number[],
  ctm: number[],
  pageW: number,
  pageH: number,
): NormalizedRect | null {
  if (!points.length) return null;
  const full = multiplyMatrices(viewportTransform, ctm);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const tp = applyMatrix(full, p.x, p.y);
    if (tp.x < minX) minX = tp.x;
    if (tp.x > maxX) maxX = tp.x;
    if (tp.y < minY) minY = tp.y;
    if (tp.y > maxY) maxY = tp.y;
  }
  const nx1 = Math.max(0, minX / pageW);
  const ny1 = Math.max(0, minY / pageH);
  const nx2 = Math.min(1, maxX / pageW);
  const ny2 = Math.min(1, maxY / pageH);
  const w = nx2 - nx1;
  const h = ny2 - ny1;
  if (w < 0 || h < 0 || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  return { x: nx1, y: ny1, w, h };
}

function rectFromImageCtm(
  ctm: number[],
  viewportTransform: number[],
  pageW: number,
  pageH: number,
): NormalizedRect | null {
  const rect = normalizeRectFromPoints(
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ],
    viewportTransform,
    ctm,
    pageW,
    pageH,
  );
  if (!rect) return null;
  if (rect.w < 0.08 || rect.h < 0.05) return null;
  // Filter small publisher logos/badges in top banner
  if (rect.y < 0.09 && rect.h < 0.12 && rect.w < 0.28) return null;
  return rect;
}

function rectsOverlapSubstantially(a: NormalizedRect, b: NormalizedRect, threshold = 0.5): boolean {
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ix <= 0 || iy <= 0) return false;
  const inter = ix * iy;
  const minArea = Math.min(a.w * a.h, b.w * b.h);
  return inter / Math.max(minArea, 1e-6) > threshold;
}

function parseColorToRgb(color: unknown): [number, number, number] | null {
  if (!color) return null;
  if (typeof color === 'string') {
    const trimmed = color.trim().toLowerCase();
    if (trimmed === 'transparent' || trimmed === 'none') return null;
    const hex6 = trimmed.match(/^#([0-9a-f]{6})$/);
    if (hex6) {
      const n = parseInt(hex6[1], 16);
      return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
    }
    const hex3 = trimmed.match(/^#([0-9a-f]{3})$/);
    if (hex3) {
      const s = hex3[1];
      return [parseInt(s[0] + s[0], 16), parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16)];
    }
    const rgb = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (rgb) {
      return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    }
    return null;
  }
  if (Array.isArray(color) || ArrayBuffer.isView(color)) {
    const arr = Array.from(color as ArrayLike<number>);
    if (arr.length === 1 && Number.isFinite(arr[0])) {
      const g = arr[0] <= 1 ? arr[0] * 255 : arr[0];
      return [g, g, g];
    }
    if (arr.length === 3 && arr.every((v) => Number.isFinite(v))) {
      const scale = arr.every((v) => v <= 1) ? 255 : 1;
      return [arr[0] * scale, arr[1] * scale, arr[2] * scale];
    }
    if (arr.length === 4 && arr.every((v) => Number.isFinite(v))) {
      const [c, m, y, k] = arr.map((v) => (v > 1 ? v / 255 : v));
      return [
        255 * (1 - c) * (1 - k),
        255 * (1 - m) * (1 - k),
        255 * (1 - y) * (1 - k),
      ];
    }
  }
  return null;
}

function isNonWhiteFill(rgb: [number, number, number] | null): boolean {
  if (!rgb) return false;
  const [r, g, b] = rgb;
  // Treat near-white (>= 248 on all channels) as background
  return !(r >= 248 && g >= 248 && b >= 248);
}

interface ParsedSubpath {
  points: Point2D[];
  isClosed: boolean;
  isRectLike: boolean;
}

function pushRuleOrBoxFromSubpath(
  subpath: ParsedSubpath,
  isStroked: boolean,
  isFilled: boolean,
  fillRgb: [number, number, number] | null,
  viewportTransform: number[],
  ctm: number[],
  pageW: number,
  pageH: number,
  hRules: HorizontalRule[],
  vRules: VerticalRule[],
  shadedBoxes: NormalizedRect[],
  vectorBoxes?: NormalizedRect[],
): void {
  const rect = normalizeRectFromPoints(subpath.points, viewportTransform, ctm, pageW, pageH);
  if (!rect) return;

  // Thin horizontal rule (stroked path or thin filled bar)
  if (rect.h <= 0.008 && rect.w >= 0.08 && (isStroked || isFilled)) {
    const y = rect.y + rect.h / 2;
    const x1 = rect.x;
    const x2 = rect.x + rect.w;
    if (!hRules.some((r) => Math.abs(r.y - y) <= 0.003 && Math.abs(r.x1 - x1) <= 0.01 && Math.abs(r.x2 - x2) <= 0.01)) {
      hRules.push({ y, x1, x2 });
    }
    return;
  }

  // Thin vertical rule (stroked path or thin filled bar)
  if (rect.w <= 0.008 && rect.h >= 0.08 && (isStroked || isFilled)) {
    const x = rect.x + rect.w / 2;
    const y1 = rect.y;
    const y2 = rect.y + rect.h;
    if (!vRules.some((r) => Math.abs(r.x - x) <= 0.003 && Math.abs(r.y1 - y1) <= 0.01 && Math.abs(r.y2 - y2) <= 0.01)) {
      vRules.push({ x, y1, y2 });
    }
    return;
  }

  // Filled non-white shaded box (exclude full-page white/background fills)
  if (
    isFilled &&
    isNonWhiteFill(fillRgb) &&
    subpath.isRectLike &&
    rect.w >= 0.15 &&
    rect.h >= 0.03 &&
    !(rect.w >= 0.92 && rect.h >= 0.92)
  ) {
    if (!shadedBoxes.some((b) => rectsOverlapSubstantially(b, rect, 0.85))) {
      shadedBoxes.push(rect);
    }
  }

  // Vector diagram boxes: smaller colored fills or stroked outer frames
  if (
    vectorBoxes &&
    subpath.isRectLike &&
    rect.w >= 0.06 &&
    rect.h >= 0.025 &&
    !(rect.w >= 0.92 && rect.h >= 0.92) &&
    ((isFilled && isNonWhiteFill(fillRgb)) || (isStroked && rect.w >= 0.16 && rect.h >= 0.06))
  ) {
    if (!vectorBoxes.some((b) => rectsOverlapSubstantially(b, rect, 0.85))) {
      vectorBoxes.push(rect);
    }
  }
}

function isSimpleRectPoints(points: Point2D[], isClosed: boolean): boolean {
  if (points.length < 4 || points.length > 5) return false;
  const xs = new Set(points.map((p) => Math.round(p.x * 10)));
  const ys = new Set(points.map((p) => Math.round(p.y * 10)));
  return (isClosed || points.length === 5) && xs.size === 2 && ys.size === 2;
}

function parseDrawOpsBuffer(data: ArrayLike<number>): ParsedSubpath[] {
  const subpaths: ParsedSubpath[] = [];
  let current: ParsedSubpath | null = null;
  let i = 0;

  while (i < data.length) {
    const op = data[i++];
    if (op === DRAW_OP_MOVE_TO && i + 1 < data.length) {
      if (current && current.points.length) subpaths.push(current);
      current = { points: [{ x: data[i], y: data[i + 1] }], isClosed: false, isRectLike: false };
      i += 2;
    } else if (op === DRAW_OP_LINE_TO && i + 1 < data.length) {
      if (!current) current = { points: [], isClosed: false, isRectLike: false };
      current.points.push({ x: data[i], y: data[i + 1] });
      i += 2;
    } else if (op === DRAW_OP_CURVE_TO && i + 5 < data.length) {
      if (!current) current = { points: [], isClosed: false, isRectLike: false };
      current.points.push({ x: data[i + 4], y: data[i + 5] });
      i += 6;
    } else if (op === DRAW_OP_QUAD_CURVE_TO && i + 3 < data.length) {
      if (!current) current = { points: [], isClosed: false, isRectLike: false };
      current.points.push({ x: data[i + 2], y: data[i + 3] });
      i += 4;
    } else if (op === DRAW_OP_CLOSE_PATH) {
      if (current) {
        current.isClosed = true;
        current.isRectLike = isSimpleRectPoints(current.points, true);
        subpaths.push(current);
        current = null;
      }
    } else {
      break;
    }
  }
  if (current && current.points.length) {
    current.isRectLike = isSimpleRectPoints(current.points, current.isClosed);
    subpaths.push(current);
  }
  return subpaths;
}

function parseLegacyConstructPath(
  ops: number[],
  coords: number[],
  OPS: typeof pdfjsLib.OPS,
): ParsedSubpath[] {
  const subpaths: ParsedSubpath[] = [];
  let current: ParsedSubpath | null = null;
  let ci = 0;

  for (const op of ops) {
    if (op === OPS.moveTo && ci + 1 < coords.length) {
      if (current && current.points.length) subpaths.push(current);
      current = { points: [{ x: coords[ci], y: coords[ci + 1] }], isClosed: false, isRectLike: false };
      ci += 2;
    } else if (op === OPS.lineTo && ci + 1 < coords.length) {
      if (!current) current = { points: [], isClosed: false, isRectLike: false };
      current.points.push({ x: coords[ci], y: coords[ci + 1] });
      ci += 2;
    } else if (op === OPS.rectangle && ci + 3 < coords.length) {
      if (current && current.points.length) subpaths.push(current);
      const [x, y, w, h] = [coords[ci], coords[ci + 1], coords[ci + 2], coords[ci + 3]];
      subpaths.push({
        points: [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
        isClosed: true,
        isRectLike: true,
      });
      current = null;
      ci += 4;
    } else if (op === OPS.curveTo && ci + 5 < coords.length) {
      if (!current) current = { points: [], isClosed: false, isRectLike: false };
      current.points.push({ x: coords[ci + 4], y: coords[ci + 5] });
      ci += 6;
    } else if ((op === OPS.curveTo2 || op === OPS.curveTo3) && ci + 3 < coords.length) {
      if (!current) current = { points: [], isClosed: false, isRectLike: false };
      current.points.push({ x: coords[ci + 2], y: coords[ci + 3] });
      ci += 4;
    } else if (op === OPS.closePath) {
      if (current) {
        current.isClosed = true;
        current.isRectLike = isSimpleRectPoints(current.points, true);
        subpaths.push(current);
        current = null;
      }
    }
  }
  if (current && current.points.length) {
    current.isRectLike = isSimpleRectPoints(current.points, current.isClosed);
    subpaths.push(current);
  }
  return subpaths;
}

function isStrokeOp(fn: number, OPS: typeof pdfjsLib.OPS): boolean {
  return (
    fn === OPS.stroke ||
    fn === OPS.closeStroke ||
    fn === OPS.fillStroke ||
    fn === OPS.eoFillStroke ||
    fn === OPS.closeFillStroke ||
    fn === OPS.closeEOFillStroke
  );
}

function isFillOp(fn: number, OPS: typeof pdfjsLib.OPS): boolean {
  return (
    fn === OPS.fill ||
    fn === OPS.eoFill ||
    fn === OPS.fillStroke ||
    fn === OPS.eoFillStroke ||
    fn === OPS.closeFillStroke ||
    fn === OPS.closeEOFillStroke
  );
}

export function computeSpanVerticalBounds(
  baselineY: number,
  fontHeight: number,
  style?: { ascent?: number; descent?: number },
): { top: number; bottom: number } {
  const rawAscent =
    style && typeof style.ascent === 'number' && Number.isFinite(style.ascent) && style.ascent > 0.2 && style.ascent <= 1.6
      ? style.ascent
      : 0.90;
  const rawDescent =
    style && typeof style.descent === 'number' && Number.isFinite(style.descent) && Math.abs(style.descent) <= 0.8
      ? Math.abs(style.descent)
      : 0.18;
  // Enforce safe vertical metric floors so capitals, superscripts, and descenders are always covered.
  const ascentRatio = Math.max(0.96, rawAscent);
  const descentRatio = Math.max(0.26, rawDescent);
  return {
    top: baselineY - fontHeight * ascentRatio,
    bottom: baselineY + fontHeight * descentRatio,
  };
}

function normalizeStructNode(raw: unknown): PdfStructNode | null {
  if (!raw || typeof raw !== 'object') return null;
  const node = raw as { role?: unknown; children?: unknown };
  if (typeof node.role !== 'string') return null;
  const children: Array<PdfStructNode | PdfStructLeaf> = [];
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      if (!child || typeof child !== 'object') continue;
      const c = child as { type?: unknown; id?: unknown; role?: unknown };
      if (typeof c.role === 'string') {
        const sub = normalizeStructNode(child);
        if (sub) children.push(sub);
      } else if (typeof c.id === 'string') {
        children.push({
          type: typeof c.type === 'string' ? c.type : 'content',
          id: c.id,
        });
      }
    }
  }
  return { role: node.role, children };
}

export async function extractPageSpansAndPrimitives(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
): Promise<RawPageExtract> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const width = Math.max(1, viewport.width);
  const height = Math.max(1, viewport.height);

  const [content, rawStructTree] = await Promise.all([
    page.getTextContent({ includeMarkedContent: true }),
    typeof page.getStructTree === 'function'
      ? page.getStructTree().catch(() => null)
      : Promise.resolve(null),
  ]);
  const structTree = normalizeStructNode(rawStructTree);
  const styles = (content.styles ?? {}) as Record<string, TextStyleLike>;
  const spans: RichViewportSpan[] = [];
  const mcStack: { id?: string; isArtifact: boolean }[] = [];
  let streamOrder = 0;

  for (const item of content.items) {
    if ('type' in item) {
      const mc = item as { type: string; id?: string; tag?: string };
      if (mc.type === 'beginMarkedContentProps' || mc.type === 'beginMarkedContent') {
        const parentArtifact = mcStack.some((m) => m.isArtifact);
        const tag = typeof mc.tag === 'string' ? mc.tag : '';
        mcStack.push({
          id: typeof mc.id === 'string' && mc.id ? mc.id : undefined,
          isArtifact: parentArtifact || tag === 'Artifact',
        });
      } else if (mc.type === 'endMarkedContent') {
        mcStack.pop();
      }
      continue;
    }

    if (!('str' in item) || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const rotationDeg = (Math.atan2(tx[1], tx[0]) * 180) / Math.PI;
    const normX = tx[4] / width;
    // Drop vertical/rotated margin stamps (e.g. arXiv side stamps) only in narrow outer margins.
    if (Math.abs(rotationDeg) > 45 && (normX < 0.08 || normX > 0.92)) continue;

    const fontName = typeof item.fontName === 'string' ? item.fontName : '';
    const style = fontName ? styles[fontName] : undefined;
    const fontFamily = typeof style?.fontFamily === 'string' ? style.fontFamily : '';
    const flags = classifyFontFlags(fontName, fontFamily);

    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(tx[3]) || Math.abs(item.height) || 10;
    const { top, bottom } = computeSpanVerticalBounds(tx[5], fontHeight, style);
    const left = tx[4];
    const spanWidth = Math.max(item.width * viewport.scale, fontHeight * 0.32 * item.str.length);

    let mcid: string | undefined;
    for (let k = mcStack.length - 1; k >= 0; k--) {
      if (mcStack[k].id) {
        mcid = mcStack[k].id;
        break;
      }
    }
    const isArtifact = mcStack.some((m) => m.isArtifact);
    const hasEOL = Boolean((item as { hasEOL?: boolean }).hasEOL);

    spans.push({
      str: item.str,
      left,
      right: left + spanWidth,
      top,
      bottom,
      fontHeight,
      fontName,
      fontFamily,
      ...flags,
      rotationDeg,
      ...(mcid ? { mcid } : {}),
      ...(isArtifact ? { isArtifact } : {}),
      ...(hasEOL ? { hasEOL } : {}),
      streamOrder: streamOrder++,
    });
  }

  const imageRects: NormalizedRect[] = [];
  const hRules: HorizontalRule[] = [];
  const vRules: VerticalRule[] = [];
  const shadedBoxes: NormalizedRect[] = [];
  const vectorBoxes: NormalizedRect[] = [];
  const textColorSamples: { x: number; y: number; rgb: [number, number, number] }[] = [];

  try {
    const ops = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    const stack: {
      ctm: number[];
      fillRgb: [number, number, number] | null;
      textFontSize: number;
      textHorizScale: number;
    }[] = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    let fillRgb: [number, number, number] | null = [0, 0, 0];
    let textMatrix = [1, 0, 0, 1, 0, 0];
    let textLineMatrix = [1, 0, 0, 1, 0, 0];
    let textLeading = 0;
    let textFontSize = 10;
    let textHorizScale = 100;
    let pendingSubpaths: ParsedSubpath[] = [];
    let currentSubpath: ParsedSubpath | null = null;

    const estimateGlyphAdvance = (glyphOrStr: unknown): number => {
      if (typeof glyphOrStr === 'string') {
        return glyphOrStr.length * 0.5 * textFontSize * (textHorizScale / 100);
      }
      if (typeof glyphOrStr === 'number' && Number.isFinite(glyphOrStr)) {
        return (-glyphOrStr / 1000) * textFontSize * (textHorizScale / 100);
      }
      if (Array.isArray(glyphOrStr)) {
        let total = 0;
        for (const item of glyphOrStr) {
          if (typeof item === 'number' && Number.isFinite(item)) {
            total += (-item / 1000) * textFontSize * (textHorizScale / 100);
          } else if (item && typeof item === 'object') {
            const g = item as { width?: unknown };
            if (typeof g.width === 'number' && Number.isFinite(g.width)) {
              total += (g.width / 1000) * textFontSize * (textHorizScale / 100);
            } else {
              total += 0.5 * textFontSize * (textHorizScale / 100);
            }
          }
        }
        return total;
      }
      return 0;
    };

    const recordTextColor = (advanceArg?: unknown): void => {
      if (fillRgb) {
        const full = multiplyMatrices(viewport.transform, ctm);
        const pt = applyMatrix(full, textMatrix[4], textMatrix[5]);
        textColorSamples.push({ x: pt.x, y: pt.y, rgb: [fillRgb[0], fillRgb[1], fillRgb[2]] });
      }
      if (advanceArg !== undefined) {
        const dx = estimateGlyphAdvance(advanceArg);
        if (dx !== 0 && Number.isFinite(dx)) {
          textMatrix = multiplyMatrices(textMatrix, [1, 0, 0, 1, dx, 0]);
        }
      }
    };

    const flushPending = (stroked: boolean, filled: boolean): void => {
      if (currentSubpath && currentSubpath.points.length) {
        currentSubpath.isRectLike = isSimpleRectPoints(currentSubpath.points, currentSubpath.isClosed);
        pendingSubpaths.push(currentSubpath);
        currentSubpath = null;
      }
      for (const sp of pendingSubpaths) {
        pushRuleOrBoxFromSubpath(sp, stroked, filled, fillRgb, viewport.transform, ctm, width, height, hRules, vRules, shadedBoxes, vectorBoxes);
      }
      pendingSubpaths = [];
    };

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];

      if (fn === OPS.save) {
        stack.push({
          ctm: [...ctm],
          fillRgb: fillRgb ? [...fillRgb] : null,
          textFontSize,
          textHorizScale,
        });
      } else if (fn === OPS.restore) {
        const saved = stack.pop();
        ctm = saved?.ctm ?? [1, 0, 0, 1, 0, 0];
        fillRgb = saved ? saved.fillRgb : [0, 0, 0];
        textFontSize = saved?.textFontSize ?? 10;
        textHorizScale = saved?.textHorizScale ?? 100;
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyMatrices(ctm, args as number[]);
      } else if (fn === OPS.setFillRGBColor && Array.isArray(args) && args.length >= 1) {
        fillRgb = args.length >= 3 ? parseColorToRgb(args.slice(0, 3)) : parseColorToRgb(args[0]);
      } else if (fn === OPS.setFillGray && Array.isArray(args) && args.length >= 1) {
        fillRgb = parseColorToRgb([Number(args[0])]);
      } else if (fn === OPS.setFillCMYKColor && Array.isArray(args) && args.length >= 4) {
        fillRgb = parseColorToRgb(args.slice(0, 4));
      } else if (fn === OPS.setFillTransparent) {
        fillRgb = null;
      } else if (fn === OPS.setFont && Array.isArray(args) && args.length >= 2) {
        const size = Number(args[1]);
        if (Number.isFinite(size) && size !== 0) textFontSize = Math.abs(size);
      } else if (fn === OPS.setHScale && Array.isArray(args) && args.length >= 1) {
        const scaleVal = Number(args[0]);
        if (Number.isFinite(scaleVal) && scaleVal > 0) textHorizScale = scaleVal;
      } else if (fn === OPS.beginText) {
        textMatrix = [1, 0, 0, 1, 0, 0];
        textLineMatrix = [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.setTextMatrix && Array.isArray(args) && args.length >= 6) {
        const m = args.slice(0, 6).map(Number);
        textMatrix = m;
        textLineMatrix = [...m];
      } else if (fn === OPS.setLeading && Array.isArray(args) && args.length >= 1) {
        textLeading = Number(args[0]) || 0;
      } else if (fn === OPS.moveText && Array.isArray(args) && args.length >= 2) {
        const tx = Number(args[0]) || 0;
        const ty = Number(args[1]) || 0;
        textLineMatrix = multiplyMatrices(textLineMatrix, [1, 0, 0, 1, tx, ty]);
        textMatrix = [...textLineMatrix];
      } else if (fn === OPS.setLeadingMoveText && Array.isArray(args) && args.length >= 2) {
        const tx = Number(args[0]) || 0;
        const ty = Number(args[1]) || 0;
        textLeading = -ty;
        textLineMatrix = multiplyMatrices(textLineMatrix, [1, 0, 0, 1, tx, ty]);
        textMatrix = [...textLineMatrix];
      } else if (fn === OPS.nextLine) {
        textLineMatrix = multiplyMatrices(textLineMatrix, [1, 0, 0, 1, 0, -textLeading]);
        textMatrix = [...textLineMatrix];
      } else if (
        fn === OPS.nextLineShowText ||
        fn === OPS.nextLineSetSpacingShowText
      ) {
        textLineMatrix = multiplyMatrices(textLineMatrix, [1, 0, 0, 1, 0, -textLeading]);
        textMatrix = [...textLineMatrix];
        recordTextColor(Array.isArray(args) ? args[args.length - 1] : undefined);
      } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
        recordTextColor(Array.isArray(args) ? args[0] : undefined);
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject
      ) {
        const rect = rectFromImageCtm(ctm, viewport.transform, width, height);
        if (rect && !imageRects.some((r) => rectsOverlapSubstantially(r, rect, 0.35))) {
          imageRects.push(rect);
        }
      } else if (fn === OPS.constructPath && Array.isArray(args) && args.length >= 2) {
        // pdfjs-dist v6 format: [paintOp, [Float32Array drawOps], minMax]
        if (typeof args[0] === 'number' && Array.isArray(args[1])) {
          const paintOp = args[0];
          const stroked = isStrokeOp(paintOp, OPS);
          const filled = isFillOp(paintOp, OPS);
          const drawBuf = args[1][0] as ArrayLike<number> | undefined;
          if (drawBuf && (stroked || filled)) {
            const subpaths = parseDrawOpsBuffer(drawBuf);
            for (const sp of subpaths) {
              pushRuleOrBoxFromSubpath(sp, stroked, filled, fillRgb, viewport.transform, ctm, width, height, hRules, vRules, shadedBoxes, vectorBoxes);
            }
          }
          pendingSubpaths = [];
          currentSubpath = null;
        } else if (Array.isArray(args[0]) && Array.isArray(args[1])) {
          // Legacy pdfjs format: [opsArray, coordsArray, minMax]
          const subpaths = parseLegacyConstructPath(args[0] as number[], args[1] as number[], OPS);
          pendingSubpaths.push(...subpaths);
        }
      } else if (fn === OPS.moveTo && Array.isArray(args) && args.length >= 2) {
        if (currentSubpath && currentSubpath.points.length) pendingSubpaths.push(currentSubpath);
        currentSubpath = { points: [{ x: Number(args[0]), y: Number(args[1]) }], isClosed: false, isRectLike: false };
      } else if (fn === OPS.lineTo && Array.isArray(args) && args.length >= 2) {
        if (!currentSubpath) currentSubpath = { points: [], isClosed: false, isRectLike: false };
        currentSubpath.points.push({ x: Number(args[0]), y: Number(args[1]) });
      } else if (fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
        const [x, y, w, h] = [Number(args[0]), Number(args[1]), Number(args[2]), Number(args[3])];
        pendingSubpaths.push({
          points: [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + h },
            { x, y: y + h },
          ],
          isClosed: true,
          isRectLike: true,
        });
        currentSubpath = null;
      } else if (fn === OPS.closePath && currentSubpath) {
        currentSubpath.isClosed = true;
        currentSubpath.isRectLike = isSimpleRectPoints(currentSubpath.points, true);
        pendingSubpaths.push(currentSubpath);
        currentSubpath = null;
      } else if (isStrokeOp(fn, OPS) || isFillOp(fn, OPS)) {
        flushPending(isStrokeOp(fn, OPS), isFillOp(fn, OPS));
      } else if (fn === OPS.endPath) {
        pendingSubpaths = [];
        currentSubpath = null;
      }
    }
  } catch {
    // Malformed PDF operator lists must never crash text extraction.
  }

  // Match spans to the closest text fill color sample on the same baseline.
  if (textColorSamples.length > 0) {
    for (const span of spans) {
      const baselineY = span.bottom - span.fontHeight * 0.26;
      const yTol = Math.max(span.fontHeight * 0.7, 6);
      const xTol = Math.max(span.fontHeight * 3, 36);
      let bestRgb: [number, number, number] | undefined;
      let bestDist = Infinity;
      for (const sample of textColorSamples) {
        const dy = Math.abs(sample.y - baselineY);
        if (dy > yTol) continue;
        const dx = Math.abs(sample.x - span.left);
        if (dx > xTol) continue;
        const dist = dy * 4 + dx;
        if (dist < bestDist) {
          bestDist = dist;
          bestRgb = sample.rgb;
        }
      }
      if (bestRgb) {
        span.fillRgb = bestRgb;
      }
    }
  }

  // Enrich font flags using page.commonObjs now that getOperatorList has resolved font descriptors.
  const commonObjs = page.commonObjs;
  if (commonObjs && typeof commonObjs.has === 'function') {
    for (const span of spans) {
      if (!span.fontName) continue;
      try {
        if (!commonObjs.has(span.fontName)) continue;
        const fontObj = commonObjs.get(span.fontName) as {
          name?: string;
          bold?: boolean;
          black?: boolean;
          italic?: boolean;
        } | null | undefined;
        if (!fontObj || typeof fontObj !== 'object') continue;
        const realName = typeof fontObj.name === 'string' ? fontObj.name : '';
        if (realName) {
          const flags = classifyFontFlags(realName, span.fontFamily);
          span.fontName = realName;
          span.isBold = flags.isBold || fontObj.bold === true || fontObj.black === true;
          span.isItalic = flags.isItalic || fontObj.italic === true;
          span.isMathFont = flags.isMathFont;
          span.isMonoFont = flags.isMonoFont;
        } else {
          if (fontObj.bold === true || fontObj.black === true) span.isBold = true;
          if (fontObj.italic === true) span.isItalic = true;
        }
      } catch {
        // Ignore unresolved font entries.
      }
    }
  }

  return {
    pageNumber,
    width,
    height,
    spans,
    primitives: {
      imageRects,
      hRules,
      vRules,
      shadedBoxes,
      vectorBoxes,
    },
    structTree,
  };
}
