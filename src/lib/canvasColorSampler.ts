import type { NormalizedRect } from '../pages/PaperReader/types';

export interface SampledColors {
  bgColor: string;
  textColor: string;
  isDark: boolean;
}

const DEFAULT_SAMPLED_COLORS: SampledColors = {
  bgColor: '#ffffff',
  textColor: '#0f172a',
  isDark: false,
};

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function channelToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

function isValidRect(rect: NormalizedRect): boolean {
  return (
    Number.isFinite(rect.x)
    && Number.isFinite(rect.y)
    && Number.isFinite(rect.w)
    && Number.isFinite(rect.h)
    && rect.w > 0
    && rect.h > 0
  );
}

function contrastRatio(lumA: number, lumB: number): number {
  const hi = Math.max(lumA, lumB);
  const lo = Math.min(lumA, lumB);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Picks a crisp foreground ink color given background RGB and sampled interior
 * pixels. Preserves prominent chromatic ink (e.g. dark-red permission banners,
 * teal/blue journal headings) when contrast >= 3.6; otherwise uses charcoal or white.
 */
export function pickInkColorFromSamples(
  bgRgb: [number, number, number],
  fgSamples: Array<[number, number, number]>,
): string {
  const bgLum = relativeLuminance(bgRgb[0], bgRgb[1], bgRgb[2]);
  const isDark = bgLum < 0.2;
  const fallback = isDark ? '#f8fafc' : '#141414';

  const foreground: Array<[number, number, number]> = [];
  const chromatic: Array<[number, number, number]> = [];

  for (const px of fgSamples) {
    const dr = px[0] - bgRgb[0];
    const dg = px[1] - bgRgb[1];
    const db = px[2] - bgRgb[2];
    const dist = Math.hypot(dr, dg, db);
    if (dist <= 45) continue;
    foreground.push(px);
    const spread = Math.max(px[0], px[1], px[2]) - Math.min(px[0], px[1], px[2]);
    if (spread >= 42) chromatic.push(px);
  }

  if (foreground.length >= 3 && chromatic.length >= 3 && chromatic.length / foreground.length >= 0.3) {
    const cr = median(chromatic.map((p) => p[0]));
    const cg = median(chromatic.map((p) => p[1]));
    const cb = median(chromatic.map((p) => p[2]));
    const inkLum = relativeLuminance(cr, cg, cb);
    if (contrastRatio(bgLum, inkLum) >= 3.6) {
      return `rgb(${cr},${cg},${cb})`;
    }
  }

  return fallback;
}

function readPixelFromBuffer(
  data: Uint8ClampedArray,
  bufW: number,
  bufH: number,
  x: number,
  y: number,
): [number, number, number, number] | null {
  if (x < 0 || y < 0 || x >= bufW || y >= bufH) return null;
  const idx = (y * bufW + x) * 4;
  return [data[idx], data[idx + 1], data[idx + 2], data[idx + 3]];
}

function sampleRectFromBuffer(
  data: Uint8ClampedArray,
  bufW: number,
  bufH: number,
  offsetX: number,
  offsetY: number,
  canvasW: number,
  canvasH: number,
  rect: NormalizedRect,
): SampledColors {
  const maxX = canvasW - 1;
  const maxY = canvasH - 1;

  // Use a slight outset so samples hit surrounding background rather than glyphs inside the rect.
  const outset = Math.max(2, Math.round(Math.min(canvasW, canvasH) * 0.0025));
  const left = rect.x * canvasW;
  const right = (rect.x + rect.w) * canvasW;
  const top = rect.y * canvasH;
  const bottom = (rect.y + rect.h) * canvasH;

  const sampleTopY = clampInt(top - outset, 0, maxY);
  const sampleBottomY = clampInt(bottom + outset, 0, maxY);
  const sampleLeftX = clampInt(left - outset, 0, maxX);
  const sampleRightX = clampInt(right + outset, 0, maxX);

  const edgeSteps = 5; // 4 edges * 5 points = 20 samples
  const coords: Array<[number, number]> = [];

  for (let i = 0; i < edgeSteps; i++) {
    const t = (i + 0.5) / edgeSteps;
    const px = clampInt(left + (right - left) * t, 0, maxX);
    const py = clampInt(top + (bottom - top) * t, 0, maxY);
    coords.push([px, sampleTopY]);
    coords.push([px, sampleBottomY]);
    coords.push([sampleLeftX, py]);
    coords.push([sampleRightX, py]);
  }

  const reds: number[] = [];
  const greens: number[] = [];
  const blues: number[] = [];

  for (const [x, y] of coords) {
    const pixel = readPixelFromBuffer(data, bufW, bufH, x - offsetX, y - offsetY);
    if (!pixel || pixel[3] < 16) continue;
    reds.push(pixel[0]);
    greens.push(pixel[1]);
    blues.push(pixel[2]);
  }

  if (reds.length === 0) {
    return DEFAULT_SAMPLED_COLORS;
  }

  const r = median(reds);
  const g = median(greens);
  const b = median(blues);
  const lum = relativeLuminance(r, g, b);
  // WCAG crossover where contrast against #141414 equals contrast against #f8fafc (~0.192).
  const isDark = lum < 0.2;

  const fgSamples: Array<[number, number, number]> = [];
  const insetX = Math.max(0, (right - left) * 0.02);
  const insetY = Math.max(0, (bottom - top) * 0.04);
  const ix0 = clampInt(left + insetX, 0, maxX);
  const iy0 = clampInt(top + insetY, 0, maxY);
  const ix1 = clampInt(right - insetX, ix0, maxX);
  const iy1 = clampInt(bottom - insetY, iy0, maxY);
  const iw = Math.max(1, ix1 - ix0 + 1);
  const ih = Math.max(1, iy1 - iy0 + 1);
  const stepX = Math.max(1, Math.floor(iw / 40));
  const stepY = Math.max(1, Math.floor(ih / 16));
  for (let y = iy0; y <= iy1; y += stepY) {
    for (let x = ix0; x <= ix1; x += stepX) {
      const pixel = readPixelFromBuffer(data, bufW, bufH, x - offsetX, y - offsetY);
      if (!pixel || pixel[3] < 16) continue;
      fgSamples.push([pixel[0], pixel[1], pixel[2]]);
    }
  }

  return {
    bgColor: `rgb(${r},${g},${b})`,
    textColor: pickInkColorFromSamples([r, g, b], fgSamples),
    isDark,
  };
}

/**
 * Samples all block rects on a rendered PDF page canvas using a SINGLE
 * ctx.getImageData(0, 0, w, h) readback to avoid repeated GPU stalls.
 */
export function samplePageBlockColors(
  canvas: HTMLCanvasElement | null,
  items: ReadonlyArray<{ id: string; rect: NormalizedRect }>,
): Record<string, SampledColors> {
  const result: Record<string, SampledColors> = {};
  if (!canvas || canvas.width <= 0 || canvas.height <= 0 || items.length === 0) {
    return result;
  }

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  } catch {
    return result;
  }
  if (!ctx) return result;

  const w = canvas.width;
  const h = canvas.height;
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return result;
  }

  for (const item of items) {
    if (!isValidRect(item.rect)) {
      result[item.id] = DEFAULT_SAMPLED_COLORS;
      continue;
    }
    result[item.id] = sampleRectFromBuffer(data, w, h, 0, 0, w, h, item.rect);
  }
  return result;
}

/**
 * Samples ~20 pixels along the 4 outer edges and an interior grid of a normalized rect
 * on the rendered PDF canvas using one bounding-box getImageData call.
 */
export function sampleRectBackground(
  canvas: HTMLCanvasElement | null,
  rect: NormalizedRect,
): SampledColors {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0 || !isValidRect(rect)) {
    return DEFAULT_SAMPLED_COLORS;
  }

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  } catch {
    return DEFAULT_SAMPLED_COLORS;
  }
  if (!ctx) return DEFAULT_SAMPLED_COLORS;

  const w = canvas.width;
  const h = canvas.height;
  const maxX = w - 1;
  const maxY = h - 1;
  const outset = Math.max(2, Math.round(Math.min(w, h) * 0.0025));
  const rx0 = clampInt(rect.x * w - outset, 0, maxX);
  const ry0 = clampInt(rect.y * h - outset, 0, maxY);
  const rx1 = clampInt((rect.x + rect.w) * w + outset, rx0, maxX);
  const ry1 = clampInt((rect.y + rect.h) * h + outset, ry0, maxY);
  const rw = Math.max(1, rx1 - rx0 + 1);
  const rh = Math.max(1, ry1 - ry0 + 1);

  try {
    const imgData = ctx.getImageData(rx0, ry0, rw, rh).data;
    return sampleRectFromBuffer(imgData, rw, rh, rx0, ry0, w, h, rect);
  } catch {
    return DEFAULT_SAMPLED_COLORS;
  }
}

/**
 * Crops a normalized visual region (figure, table, display formula) from the
 * rendered PDF canvas at full resolution with subtle padding.
 */
export function cropVisualFromCanvas(
  canvas: HTMLCanvasElement | null,
  rect: NormalizedRect,
  padding = 0.008,
): string | null {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0 || !isValidRect(rect)) {
    return null;
  }

  const safePadding = Number.isFinite(padding) && padding >= 0 ? padding : 0;
  const x0 = Math.max(0, rect.x - safePadding);
  const y0 = Math.max(0, rect.y - safePadding);
  const x1 = Math.min(1, rect.x + rect.w + safePadding);
  const y1 = Math.min(1, rect.y + rect.h + safePadding);

  const sx = Math.floor(x0 * canvas.width);
  const sy = Math.floor(y0 * canvas.height);
  const sw = Math.ceil((x1 - x0) * canvas.width);
  const sh = Math.ceil((y1 - y0) * canvas.height);

  if (sw < 2 || sh < 2 || sx >= canvas.width || sy >= canvas.height) {
    return null;
  }

  const clampedW = Math.min(sw, canvas.width - sx);
  const clampedH = Math.min(sh, canvas.height - sy);
  if (clampedW < 2 || clampedH < 2) {
    return null;
  }

  try {
    const offscreen = document.createElement('canvas');
    offscreen.width = clampedW;
    offscreen.height = clampedH;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, clampedW, clampedH);
    ctx.drawImage(canvas, sx, sy, clampedW, clampedH, 0, 0, clampedW, clampedH);

    return offscreen.toDataURL('image/png');
  } catch {
    return null;
  }
}
