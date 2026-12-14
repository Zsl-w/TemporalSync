import * as pdfjsLib from 'pdfjs-dist';
import type { NormalizedRect, PageTextBlock, PageVisualAnchor } from '../pages/PaperReader/types';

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
  // Unit square [0,1]x[0,1] in image space transformed to viewport pixels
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
  // Filter small publisher logos/badges in top banner
  if (minY < 0.09 && h < 0.12 && w < 0.28) return null;
  return { x: minX, y: minY, w, h };
}

function rectsOverlap(a: NormalizedRect, b: NormalizedRect): boolean {
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ix <= 0 || iy <= 0) return false;
  const inter = ix * iy;
  const minArea = Math.min(a.w * a.h, b.w * b.h);
  return inter / Math.max(minArea, 1e-6) > 0.35;
}

export async function extractPageVisualAnchors(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  blocks: PageTextBlock[],
): Promise<PageVisualAnchor[]> {
  const candidates: NormalizedRect[] = [];
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const pageW = Math.max(1, viewport.width);
  const pageH = Math.max(1, viewport.height);

  // Method A: Extract raster image XObject bounds via PDF operator list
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
        if (rect && !candidates.some((c) => rectsOverlap(c, rect))) {
          candidates.push(rect);
        }
      }
    }
  } catch {
    // Some PDFs fail operator list inspection; caption-guided fallback still works.
  }

  // Method B: Caption-guided graphic gap detection (handles vector diagrams & tables)
  const visuals: PageVisualAnchor[] = [];
  const captions = blocks.filter((b) => b.role === 'caption');

  for (let i = 0; i < captions.length; i++) {
    const cap = captions[i];
    const isTable = /^\s*table\b/i.test(cap.text);
    const kind: 'figure' | 'table' = isTable ? 'table' : 'figure';
    const labelMatch = cap.text.match(/^(?:Fig(?:ure|\.)?|Table|Scheme|Box|Chart)\s*\d+[A-Za-z]?/i);
    const label = labelMatch ? labelMatch[0] : (isTable ? 'Table' : 'Figure');

    // Check if an extracted raster image sits right above/below this caption
    const matchedImage = candidates.find((img) => {
      const horizOverlap = Math.min(img.x + img.w, cap.rect.x + cap.rect.w) - Math.max(img.x, cap.rect.x);
      const nearHoriz = horizOverlap > 0.08 || (img.w > 0.45 && cap.rect.w > 0.45);
      if (!nearHoriz) return false;
      if (isTable) return img.y >= cap.rect.y && img.y <= cap.rect.y + cap.rect.h + 0.08;
      return img.y + img.h <= cap.rect.y + 0.03 && cap.rect.y - (img.y + img.h) <= 0.08;
    });

    if (matchedImage) {
      visuals.push({
        id: `p${pageNumber}-v${visuals.length}`,
        pageNumber,
        kind,
        rect: matchedImage,
        captionBlockId: cap.id,
        label,
      });
      continue;
    }

    // Fallback: measure non-text gap above Figure caption or below Table caption
    const capX1 = cap.rect.x;
    const capX2 = cap.rect.x + cap.rect.w;
    if (!isTable) {
      const aboveBlocks = blocks.filter((b) =>
        b.id !== cap.id &&
        b.rect.y + b.rect.h <= cap.rect.y + 0.005 &&
        (Math.min(b.rect.x + b.rect.w, capX2) - Math.max(b.rect.x, capX1)) > 0.05,
      );
      const topBound = aboveBlocks.length
        ? Math.max(...aboveBlocks.map((b) => b.rect.y + b.rect.h)) + 0.006
        : 0.06;
      const gapH = cap.rect.y - topBound - 0.006;
      if (gapH >= 0.12) {
        visuals.push({
          id: `p${pageNumber}-v${visuals.length}`,
          pageNumber,
          kind: 'figure',
          rect: {
            x: Math.max(0.04, capX1 - 0.01),
            y: topBound,
            w: Math.min(0.92, Math.max(cap.rect.w + 0.02, 0.42)),
            h: Math.min(0.65, gapH),
          },
          captionBlockId: cap.id,
          label,
        });
      }
    } else {
      const belowBlocks = blocks.filter((b) =>
        b.id !== cap.id &&
        b.rect.y >= cap.rect.y + cap.rect.h - 0.005 &&
        (Math.min(b.rect.x + b.rect.w, capX2) - Math.max(b.rect.x, capX1)) > 0.05,
      );
      const bottomBound = belowBlocks.length
        ? Math.min(...belowBlocks.map((b) => b.rect.y)) - 0.006
        : 0.92;
      const topY = cap.rect.y + cap.rect.h + 0.004;
      const gapH = bottomBound - topY;
      if (gapH >= 0.09) {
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
  }

  // Also include standalone significant raster images that didn't match a caption
  for (const img of candidates) {
    if (visuals.some((v) => rectsOverlap(v.rect, img))) continue;
    visuals.push({
      id: `p${pageNumber}-v${visuals.length}`,
      pageNumber,
      kind: 'figure',
      rect: img,
      label: 'Figure',
    });
  }

  return visuals.sort((a, b) => a.rect.y - b.rect.y);
}
