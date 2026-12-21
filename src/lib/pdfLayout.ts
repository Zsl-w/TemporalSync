import { stitchSelectedText } from '../../shared/reader-validation';
import type {
  BlockRole,
  NormalizedRect,
  OutlineNode,
  PageTextBlock,
  PageTextData,
  PageVisualAnchor,
  ProtectReason,
} from '../pages/PaperReader/types';
import type { RawPageExtract } from './pdfExtract';
import { extractBlocksFromStructTree } from './pdfStructLayout';
import { detectVisualAnchorsFromPrimitives } from './pdfVisuals';

export const BLOCKS_VERSION = 19;

export interface ViewportSpan {
  str: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontHeight: number;
  fontName?: string;
  fontFamily?: string;
  isBold?: boolean;
  isItalic?: boolean;
  isMathFont?: boolean;
  isMonoFont?: boolean;
  rotationDeg?: number;
  mcid?: string;
  isArtifact?: boolean;
  hasEOL?: boolean;
  streamOrder?: number;
  fillRgb?: [number, number, number];
}

export interface DocumentStyleProfile {
  bodyFontSize: number;
  bodyFontName: string;
  bodyFontFamily: string;
  bodyColorBucket: string;
}

interface LineSegment {
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontHeight: number;
  text: string;
  boldRatio: number;
  italicRatio: number;
  mathRatio: number;
  monoRatio: number;
  chromaticRatio: number;
  dominantFontName: string;
  inkHex?: string;
  spans: ViewportSpan[];
  columnIndex?: number;
}

interface LayoutRegion {
  segments: LineSegment[];
  left: number;
  right: number;
  top: number;
  bottom: number;
  columnIndex?: number;
}

interface ParagraphCluster {
  left: number;
  right: number;
  top: number;
  bottom: number;
  fontHeight: number;
  lines: LineSegment[];
  lastLineRight: number;
  lastLineEndedSentence: boolean;
  columnIndex?: number;
}

const SECTION_HEADING_RE = /^(?:\d+(?:\.\d+)*\.?\s*|[IVX]{1,4}\.\s*)?(?:abstract|introduction|background|background\s+and\s+objectives?|objectives?|purpose|study\s+design|setting|participants?|patients?\s+and\s+methods?|interventions?|main\s+outcomes?\s+and\s+measures?|related\s+work|methods?|methodology|materials?\s+and\s+methods?|experiments?|experimental\s+setup|results?|discussion|conclusions?|significance|summary|highlights|key\s+points|clinical\s+implications|limitations?|trial\s+registration|study\s+funding|disclosures?|conflicts?\s+of\s+interest|competing\s+interests?|ethics(?:\s+(?:statement|approval))?|data\s+availability|code\s+availability|acknowledg?ments?|author\s+contributions?|funding|glossary|references|bibliography|works\s+cited|literature\s+cited|参考文献|摘要|引言|绪论|方法|实验|结果|讨论|结论|致谢)\s*:?\s*$/i;

const APPENDIX_HEADING_RE = /^(?:appendix(?:\s+[a-z0-9]+)?|supplementary(?:\s+(?:information|materials?|data|note|notes|methods?|text|figures?|tables?))?|supporting\s+information|附录(?:\s*[a-z0-9一二三四五]+)?)(?:\s*[:.\-–—]\s*.*|\s+[A-Z0-9].*)?$/i;

const NUMBERED_H3_RE = /^(?:\d+\.\d+\.\d+(?:\.\d+)*\.?\s+|[A-Z]\.\d+\.\d+\.?\s+)[A-Za-z][^\n]{1,95}$/;
const NUMBERED_H2_RE = /^(?:\d+\.\d+\.?\s+|[IVX]{1,4}\.[A-Z0-9]\.?\s+|[A-Z]\.\d+\.?\s+)[A-Za-z][^\n]{1,95}$/;
const NUMBERED_H1_RE = /^(?:\d+\.?\s+|[IVX]{1,4}\.\s+)[A-Z][^\n]{1,95}$/;

const SKIP_STRIP_RE = /^(?:contents lists available at|journal homepage:|elsevier\b|plos one\s*\||received\s+\d+|accepted\s+\d+|available online\s+\d+|\*?\s*corresponding author|e-?mail address:|1568-9972\/|https?:\/\/(?:dx\.)?doi\.org\/|arxiv:\d{4}\.\d+|article info$|keywords?:?$|equally contributing|©\s*\d{4})/i;
const CORRESPONDENCE_RE = /(?:^correspondence\b|^\*?\s*corresponding\s+author\b|^(?:e-?mail\s+address)\s*:|^(?:[\d*†‡§¹²³⁴⁵⁶⁷⁸⁹]+\s+)?equally\s+contributing\b)/i;
const EMAIL_ADDRESS_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const PUBLISHER_METADATA_RE = /(?:^(?:research\s+article|original\s+article|review\s+article|brief\s+report|clinical\s+trial|case\s+report|open\s+access)(?:\s*[|·•/]?\s*(?:open\s+access|research\s+article|review\s+article))?$|^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*10\.)|\bdoi\s*:\s*10\.\d{4,9}\/|\breceived\s+\d+\s+[a-z]+\s+\d{4}\b|\bavailable\s+online\s+\d+\s+[a-z]+\s+\d{4}\b|\bpublished\s+by\s+(?:elsevier|springer|wiley|nature|oxford|taylor\s*&\s*francis|sage|ieee|acm|plos|wolters\s+kluwer|lippincott|american\s+academy|bmj|jama|massachusetts\s+medical)\b|\bon\s+behalf\s+of\s+the\b|\bcreative\s+commons\s+attribution\b|\bcc\s*by(?:-[a-z]+)*\b|\barticle\s+processing\s+charge\b|\bcopyright\s*©|\bopen\s+access\s+article\s+under\s+the\s+cc\s+by\b|\b\d{4}-\d{3}[\dx]\s*\/\s*©|\b©\s*\d{4}\s+the\s+authors\b)/i;
const INSTITUTION_KEYWORD_RE = /\b(?:department\s+of|university|universiteit|universit[aàeé]|institute|hospital|medical\s+cent(?:er|re)|research\s+council|school\s+of|faculty\s+of|college\s+of|cent(?:er|re)\s+for|clinic|laborator(?:y|ies))\b/gi;
const CAPTION_LABEL_PREFIX_RE = /^(?:(?:supplementary|supplemental|extended\s+data)\s+)?(?:fig(?:ure|\.)?|table|e-?table|e-?fig(?:ure|\.)?|scheme|box|chart)\s*(?:[se]-?)?\d+[a-z]?/i;
const CAPTION_PROSE_FOLLOW_RE = /^\s+(?:shows|presents|summarizes|lists|compares|displays|illustrates|depicts|reports|contains|gives|provides|indicates|demonstrates|is|was|are|were|and|or|in|of|for|to|with)\b/i;

export function isCaptionText(trimmed: string): boolean {
  const plain = trimmed.replace(/[_^]\{([^}]*)\}/g, '$1').trim();
  const match = plain.match(CAPTION_LABEL_PREFIX_RE);
  if (!match) return false;
  const rest = plain.slice(match[0].length);
  if (!rest.trim()) return true; // standalone "Table 1", "Table S1", "eTable 1", "Figure 2"
  if (/^\s*[:.\-–—]/.test(rest)) return true;
  if (CAPTION_PROSE_FOLLOW_RE.test(rest)) return false;
  return /^\s+\S/.test(rest);
}

const REFERENCES_HEADING_RE = /^(?:\d+(?:\.\d+)*\.?\s*|[IVX]{1,4}\.\s*)?(?:references|reference\s+list|bibliography|works\s+cited|literature\s+cited|references\s+and\s+notes|参考文献)(?:\s*\([^)]{1,24}\))?(?:\s*:?\s*$|\s+(?:\[\s*1\s*\]|1[.)]?\s+[A-Z]))/i;
const REF_NUMBERED_PREFIX_RE = /^(?:\[\s*\d{1,3}\s*\]|\d{1,3}[.)])\s+/;
const REF_AUTHOR_INITIALS_RE = /\b[A-Z][a-zA-Z\u00C0-\u024F'-]{1,22}(?:\s+[A-Z]{1,3}|,\s*[A-Z]\.(?:\s*[A-Z]\.)?)(?=[,.;]|\s+and\b|\s+&\b|\s+et\s+al\b)/g;
const REF_JOURNAL_CITE_RE = /\b(?:19|20)\d{2}\s*[;,]\s*\d{1,4}(?:\s*\([^)]{1,12}\))?\s*:\s*[eEsS]?\d+(?:\s*[-–—]\s*[eEsS]?\d+)?/;
const REF_DOI_OR_ID_RE = /\b(?:doi\s*:\s*10\.\d{4,9}\/|https?:\/\/(?:dx\.)?doi\.org\/10\.|pmid\s*:\s*\d+|pmcid\s*:\s*pmc\d+|arxiv\s*:\s*\d{4}\.\d{4,5})/i;
const REF_TAIL_EXCLUDE_RE = /^(?:abstract|introduction|methods?|results?|discussion|conclusions?|funding|acknowledg|data\s+availability|copyright|this\s+is\s+an\s+open\s+access)/i;

export function isReferenceEntryBlock(trimmed: string, pageNumber: number, totalPages: number): boolean {
  const plain = trimmed.replace(/[_^]\{([^}]*)\}/g, '$1').replace(/\s+/g, ' ').trim();
  if (!plain || isCaptionText(plain) || SECTION_HEADING_RE.test(plain)) return false;

  const isNumbered = REF_NUMBERED_PREFIX_RE.test(plain);
  if (isNumbered && plain.length <= 1200) {
    const authorMatches = plain.match(REF_AUTHOR_INITIALS_RE)?.length ?? 0;
    if (authorMatches >= 2) return true;
    if (
      REF_JOURNAL_CITE_RE.test(plain) ||
      REF_DOI_OR_ID_RE.test(plain) ||
      /\bpp?\.\s*\d+\s*[-–—]\s*\d+/i.test(plain)
    ) {
      return true;
    }
    if (
      /^(?:\[\s*\d{1,3}\s*\]|\d{1,3}[.)])\s+[A-Z][a-zA-Z\u00C0-\u024F'-]{1,22}(?:\s+[A-Z]{1,3}|,\s*[A-Z]\.)[.,]/.test(plain) &&
      (/\bet\s+al\.?/i.test(plain) || /\b(?:19|20)\d{2}\b/.test(plain))
    ) {
      return true;
    }
  }

  const minBackPage = Math.max(2, Math.ceil(totalPages * 0.4));
  // Hanging-indent reference continuation tail (e.g. split lines 2–3 containing journal/DOI)
  if (
    plain.length <= 480 &&
    !REF_TAIL_EXCLUDE_RE.test(plain) &&
    (REF_JOURNAL_CITE_RE.test(plain) || (REF_DOI_OR_ID_RE.test(plain) && /\b(?:19|20)\d{2}\b/.test(plain) && pageNumber >= minBackPage)) &&
    (plain.match(/[.?!]\s+[A-Z][a-z]{3,}/g)?.length ?? 0) <= 2
  ) {
    return true;
  }

  // Unnumbered APA/Harvard reference entry in second half of document
  const minApaPage = Math.max(2, Math.ceil(totalPages * 0.45));
  if (
    pageNumber >= minApaPage &&
    plain.length <= 1000 &&
    /^[A-Z][a-zA-Z\u00C0-\u024F'-]{1,22},\s+[A-Z]\./.test(plain) &&
    (/\((?:19|20)\d{2}[a-z]?\)/.test(plain) || REF_JOURNAL_CITE_RE.test(plain) || REF_DOI_OR_ID_RE.test(plain))
  ) {
    return true;
  }

  return false;
}
const PURE_PAGE_NUMBER_RE = /^(?:page\s*)?\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?$/i;
const FOOTNOTE_START_RE = /^(?:[\d*†‡§¹²³⁴⁵⁶⁷⁸⁹]+[\s.)]|[a-z]\))\s*\S+/i;
const AFFILIATION_HINT_RE = /(?:university|institute|department|hospital|college|school\s+of|laboratory|laboratories|center\s+for|centre\s+for|faculty\s+of|academy|research|google|microsoft|meta\s+ai|openai|deepmind|inc\.|corp\.|ltd\.|china|usa|united\s+states|united\s+kingdom|germany|france|japan|canada|australia|@)/i;
const CONTINUATION_PHRASE_RE = /^(?:and|or|but|however|therefore|thus|moreover|furthermore|which|that|where|while|with|from|into|than|as\s+well|in\s+addition|for\s+example|e\.g\.|i\.e\.)\b/i;
const MATH_SYMBOL_RE = /[=∑∫√≤≥∈∀∂→←↔⇒⇔±×÷≈∝∞∏≠⊂⊆⊃⊇∪∩∇λμσθαβγδεφωρπΔΣΩΠ·′∗⟨⟩‖∥]/g;
const EQ_NUMBER_RE = /\((?:\d+(?:\.\d+)?|[A-Za-z]\.?\d+)\)\s*$/;

const PROTECTED_ROLES = new Set<BlockRole>([
  'author',
  'header_footer',
  'formula',
  'table_cell',
  'figure_label',
  'reference',
  'skip',
]);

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

function spanColorBucket(rgb?: [number, number, number]): string {
  if (!rgb) return 'dark';
  const max = Math.max(rgb[0], rgb[1], rgb[2]);
  const min = Math.min(rgb[0], rgb[1], rgb[2]);
  if (max - min < 28) return 'dark';
  return `${Math.round(rgb[0] / 48)}-${Math.round(rgb[1] / 48)}-${Math.round(rgb[2] / 48)}`;
}

function rgbToHex(rgb: [number, number, number]): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

const SUBSET_PREFIX_RE = /^[A-Z]{6}\+/;
const OPAQUE_PDFJS_FONT_RE = /^g_d\d+_f\d+$/i;

function canonicalFontName(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || OPAQUE_PDFJS_FONT_RE.test(trimmed)) return '';
  return trimmed.replace(SUBSET_PREFIX_RE, '');
}

export function buildDocumentStyleProfile(rawPages: { spans: ViewportSpan[] }[]): DocumentStyleProfile {
  const buckets = new Map<string, {
    weight: number;
    fontSize: number;
    fontName: string;
    fontFamily: string;
    colorBucket: string;
  }>();

  for (const page of rawPages) {
    for (const s of page.spans) {
      if (s.isArtifact) continue;
      if (typeof s.rotationDeg === 'number' && Math.abs(s.rotationDeg) > 45) continue;
      if (s.fontHeight < 6.5 || s.fontHeight > 14.5) continue;
      const compact = s.str.replace(/\s+/g, '');
      if (!compact) continue;
      const roundedSize = Math.round(s.fontHeight * 10) / 10;
      const fontName = canonicalFontName(s.fontName);
      const fontFamily = s.fontFamily ?? '';
      const colorBucket = spanColorBucket(s.fillRgb);
      const key = `${fontName || fontFamily}|${roundedSize}|${s.isBold ? 1 : 0}|${s.isItalic ? 1 : 0}|${colorBucket}`;
      const existing = buckets.get(key);
      if (existing) {
        existing.weight += compact.length;
      } else {
        buckets.set(key, {
          weight: compact.length,
          fontSize: roundedSize,
          fontName,
          fontFamily,
          colorBucket,
        });
      }
    }
  }

  let best: { weight: number; fontSize: number; fontName: string; fontFamily: string; colorBucket: string } | undefined;
  for (const b of buckets.values()) {
    if (!best || b.weight > best.weight) best = b;
  }

  if (!best) {
    return { bodyFontSize: 10, bodyFontName: '', bodyFontFamily: '', bodyColorBucket: 'dark' };
  }
  return {
    bodyFontSize: best.fontSize,
    bodyFontName: best.fontName,
    bodyFontFamily: best.fontFamily,
    bodyColorBucket: best.colorBucket,
  };
}

function isLineDistinctFromBody(seg: LineSegment, profile?: DocumentStyleProfile): boolean {
  if (!profile) return false;
  const trimmed = seg.text.trim();
  if (!trimmed || isCaptionText(trimmed)) return false;
  if (seg.boldRatio >= 0.60 && trimmed.length <= 105 && !/[.?!。！？]$/.test(trimmed)) return true;
  if (
    profile.bodyColorBucket === 'dark' &&
    seg.chromaticRatio >= 0.60 &&
    trimmed.length <= 65 &&
    !/[,;.?!。！？]$/.test(trimmed)
  ) {
    return true;
  }
  if (seg.fontHeight >= profile.bodyFontSize * 1.14) return true;
  if (
    profile.bodyFontName &&
    seg.dominantFontName &&
    seg.dominantFontName !== profile.bodyFontName &&
    seg.fontHeight >= profile.bodyFontSize * 0.94 &&
    trimmed.length <= 75 &&
    !/[,;.?!。！？]$/.test(trimmed)
  ) {
    return true;
  }
  return false;
}

function buildSegment(spans: ViewportSpan[]): LineSegment {
  const ordered = [...spans].sort((a, b) => a.left - b.left);
  const maxSpanFont = Math.max(...ordered.map((s) => s.fontHeight));
  const dominant = ordered.filter((s) => s.fontHeight >= maxSpanFont * 0.80);
  const fontBasis = dominant.length ? dominant : ordered;

  let fontBasisWeight = 0;
  let fontBasisSum = 0;
  let mainCyWeight = 0;
  let mainCySum = 0;
  for (const s of fontBasis) {
    const w = Math.max(1, s.str.replace(/\s+/g, '').length);
    fontBasisWeight += w;
    fontBasisSum += s.fontHeight * w;
    mainCyWeight += w;
    mainCySum += ((s.top + s.bottom) / 2) * w;
  }
  const fontHeight = fontBasisSum / Math.max(1, fontBasisWeight);
  const mainCy = mainCySum / Math.max(1, mainCyWeight);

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
    const isScriptSpan = cur.fontHeight <= fontHeight * 0.80 && part.length <= 10 && !/^[,.;:!?)\]]+$/.test(part);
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
    const isScriptPair = cur.fontHeight <= fontHeight * 0.80 || prev.fontHeight <= fontHeight * 0.80;
    const noSpacePunct = /^[,.;:!?)\]]/.test(part);
    const shouldInsertSpace = !noSpacePunct && (isScriptPair ? gap > fontHeight * 0.14 : gap > -fontHeight * 0.05);
    text += shouldInsertSpace ? ` ${part}` : part;
  }
  text = text.replace(/\s+/g, ' ').trim();

  const left = Math.min(...ordered.map((s) => s.left));
  const right = Math.max(...ordered.map((s) => s.right));
  const top = Math.min(...ordered.map((s) => s.top));
  const bottom = Math.max(...ordered.map((s) => s.bottom));

  let totalWeight = 0;
  let boldWeight = 0;
  let italicWeight = 0;
  let mathWeight = 0;
  let monoWeight = 0;
  let chromaticWeight = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  const fontCounts = new Map<string, number>();

  for (const s of ordered) {
    const compact = s.str.replace(/\s+/g, '');
    const w = Math.max(1, compact.length);
    totalWeight += w;
    if (s.isBold) boldWeight += w;
    if (s.isItalic) italicWeight += w;
    if (s.isMathFont) mathWeight += w;
    if (s.isMonoFont) monoWeight += w;
    const canonFont = canonicalFontName(s.fontName);
    if (canonFont) {
      fontCounts.set(canonFont, (fontCounts.get(canonFont) ?? 0) + w);
    }
    if (s.fillRgb && spanColorBucket(s.fillRgb) !== 'dark') {
      chromaticWeight += w;
      rSum += s.fillRgb[0] * w;
      gSum += s.fillRgb[1] * w;
      bSum += s.fillRgb[2] * w;
    }
  }

  let dominantFontName = '';
  let bestFontW = -1;
  for (const [fn, fw] of fontCounts.entries()) {
    if (fw > bestFontW) {
      bestFontW = fw;
      dominantFontName = fn;
    }
  }

  const denom = Math.max(1, totalWeight);
  const chromaticRatio = chromaticWeight / denom;
  const inkHex = chromaticWeight > 0 && chromaticRatio >= 0.6
    ? rgbToHex([rSum / chromaticWeight, gSum / chromaticWeight, bSum / chromaticWeight])
    : undefined;

  return {
    left,
    right,
    top,
    bottom,
    fontHeight,
    text,
    boldRatio: boldWeight / denom,
    italicRatio: italicWeight / denom,
    mathRatio: mathWeight / denom,
    monoRatio: monoWeight / denom,
    chromaticRatio,
    dominantFontName,
    ...(inkHex ? { inkHex } : {}),
    spans: ordered,
  };
}

interface RowBucket {
  spans: ViewportSpan[];
  mainTop: number;
  mainBottom: number;
  mainCy: number;
  mainFont: number;
}

function buildLineSegments(spans: ViewportSpan[], fallbackGutterX: number | null): LineSegment[] {
  const filtered = spans.filter((s) => {
    if (!s.str.trim()) return false;
    if (typeof s.rotationDeg === 'number' && Math.abs(s.rotationDeg) > 45) return false;
    return true;
  });
  if (!filtered.length) return [];

  // Transitive sort by vertical center; promotes larger body spans when a raised superscript starts a row.
  const byCenter = [...filtered].sort((a, b) => {
    const cyA = (a.top + a.bottom) / 2;
    const cyB = (b.top + b.bottom) / 2;
    if (cyA !== cyB) return cyA - cyB;
    return a.left - b.left;
  });

  const hasHorizontalNeighbor = (row: RowBucket, span: ViewportSpan, maxF: number): boolean => {
    const tol = Math.max(maxF * 1.4, 12);
    return row.spans.some((r) => r.left <= span.right + tol && r.right >= span.left - tol);
  };

  const rowBuckets: RowBucket[] = [];
  for (const span of byCenter) {
    const cy = (span.top + span.bottom) / 2;
    const spanH = Math.max(1, span.bottom - span.top);
    let bestRow: RowBucket | null = null;
    let bestDist = Infinity;

    for (let i = rowBuckets.length - 1; i >= 0; i--) {
      const row = rowBuckets[i];
      const maxF = Math.max(row.mainFont, span.fontHeight);
      const dist = Math.abs(cy - row.mainCy);
      if (dist > maxF * 1.15) continue;

      const rowH = Math.max(1, row.mainBottom - row.mainTop);
      const vOverlap = Math.min(row.mainBottom, span.bottom) - Math.max(row.mainTop, span.top);
      const nearHoriz = hasHorizontalNeighbor(row, span, maxF);
      const isSubOrSuperOfRow =
        nearHoriz &&
        span.fontHeight <= row.mainFont * 0.85 &&
        span.str.trim().length <= 16 &&
        cy >= row.mainTop - row.mainFont * 0.45 &&
        cy <= row.mainBottom + row.mainFont * 0.50;
      const isBodyPromoter =
        nearHoriz &&
        (span.fontHeight > row.mainFont * 1.25 || (span.fontHeight > row.mainFont * 1.12 && span.str.trim().length > 6)) &&
        row.spans.every((r) => r.str.trim().length <= 16) &&
        row.mainCy >= span.top - span.fontHeight * 0.45 &&
        row.mainCy <= span.bottom + span.fontHeight * 0.50;
      const isNormalMatch =
        span.fontHeight > row.mainFont * 0.80 &&
        (dist <= maxF * 0.48 || vOverlap >= 0.45 * Math.min(spanH, rowH));

      if ((isNormalMatch || isSubOrSuperOfRow || isBodyPromoter) && dist < bestDist) {
        bestDist = dist;
        bestRow = row;
      }
    }

    if (bestRow) {
      const isPromoter =
        (span.fontHeight > bestRow.mainFont * 1.25 || (span.fontHeight > bestRow.mainFont * 1.12 && span.str.trim().length > 6)) &&
        bestRow.spans.every((r) => r.str.trim().length <= 16);
      bestRow.spans.push(span);
      if (isPromoter) {
        bestRow.mainTop = span.top;
        bestRow.mainBottom = span.bottom;
        bestRow.mainCy = cy;
        bestRow.mainFont = span.fontHeight;
      } else if (span.fontHeight >= bestRow.mainFont * 0.82) {
        bestRow.mainTop = Math.min(bestRow.mainTop, span.top);
        bestRow.mainBottom = Math.max(bestRow.mainBottom, span.bottom);
        bestRow.mainCy = (bestRow.mainTop + bestRow.mainBottom) / 2;
        bestRow.mainFont = Math.max(bestRow.mainFont, span.fontHeight);
      }
    } else {
      rowBuckets.push({
        spans: [span],
        mainTop: span.top,
        mainBottom: span.bottom,
        mainCy: cy,
        mainFont: span.fontHeight,
      });
    }
  }

  // Re-attach any orphaned small superscript/subscript bucket (e.g. a raised footnote "4"
  // sorted before its host line) to the closest horizontally adjacent larger row.
  const absorbedBuckets = new Set<number>();
  for (let i = 0; i < rowBuckets.length; i++) {
    const orb = rowBuckets[i];
    if (orb.spans.length !== 1) continue;
    const sp = orb.spans[0];
    if (sp.str.trim().length > 16) continue;
    let targetIdx = -1;
    let bestDist = Infinity;
    for (let j = 0; j < rowBuckets.length; j++) {
      if (i === j || absorbedBuckets.has(j)) continue;
      const host = rowBuckets[j];
      if (host.mainFont <= orb.mainFont * 1.12) continue;
      const dist = Math.abs(orb.mainCy - host.mainCy);
      if (dist > host.mainFont * 1.15) continue;
      if (orb.mainCy < host.mainTop - host.mainFont * 0.45 || orb.mainCy > host.mainBottom + host.mainFont * 0.50) continue;
      if (!hasHorizontalNeighbor(host, sp, host.mainFont)) continue;
      if (dist < bestDist) {
        bestDist = dist;
        targetIdx = j;
      }
    }
    if (targetIdx !== -1) {
      rowBuckets[targetIdx].spans.push(sp);
      absorbedBuckets.add(i);
    }
  }

  const rows = rowBuckets.filter((_, idx) => !absorbedBuckets.has(idx)).map((r) => r.spans);

  const sortedRows = rows.map((row) => [...row].sort((a, b) => a.left - b.left));
  const rowCenterYs = sortedRows.map((row) => {
    const minTop = Math.min(...row.map((s) => s.top));
    const maxBottom = Math.max(...row.map((s) => s.bottom));
    return (minTop + maxBottom) / 2;
  });

  const alignsWithVerticalChannel = (rowIdx: number, mid: number, gap: number, minFont: number): boolean => {
    const refY = rowCenterYs[rowIdx];
    let totalNearby = 0;
    let crossing = 0;
    let bothSides = 0;
    for (let rj = 0; rj < sortedRows.length; rj++) {
      if (rj === rowIdx) continue;
      if (Math.abs(rowCenterYs[rj] - refY) > 220) continue;
      totalNearby++;
      const other = sortedRows[rj];
      let hasLeft = false;
      let hasRight = false;
      let crosses = false;
      for (const s of other) {
        if (s.left < mid && s.right > mid) crosses = true;
        if (s.right <= mid + 2) hasLeft = true;
        if (s.left >= mid - 2) hasRight = true;
      }
      if (crosses) crossing++;
      if (hasLeft && hasRight) bothSides++;
    }
    if (totalNearby === 1) {
      return crossing === 0 && bothSides === 1 && gap >= Math.max(minFont * 2.2, 18);
    }
    // Also detect multi-row contiguous column channels (ignoring full-width headers/abstracts above or below).
    let contiguous = 1;
    const isOpenChannelRow = (rj: number): boolean => {
      if (Math.abs(rowCenterYs[rj] - refY) > 220) return false;
      const other = sortedRows[rj];
      let hasLeft = false;
      let hasRight = false;
      for (const s of other) {
        if (s.left < mid && s.right > mid) return false;
        if (s.right <= mid + 2) hasLeft = true;
        if (s.left >= mid - 2) hasRight = true;
      }
      return hasLeft && hasRight;
    };
    for (let rj = rowIdx - 1; rj >= 0 && isOpenChannelRow(rj); rj--) contiguous++;
    for (let rj = rowIdx + 1; rj < sortedRows.length && isOpenChannelRow(rj); rj++) contiguous++;
    if (contiguous >= 3) return true;
    return totalNearby >= 2 && crossing <= Math.max(0, Math.floor(totalNearby * 0.12)) && bothSides >= 2;
  };

  const hasLocalChannelAt = (rowIdx: number, x: number, rowFont: number): boolean => {
    const refY = rowCenterYs[rowIdx];
    const isOpenAt = (rj: number): boolean => {
      if (Math.abs(rowCenterYs[rj] - refY) > 220) return false;
      const other = sortedRows[rj];
      let hasLeft = false;
      let hasRight = false;
      for (const s of other) {
        if (s.left < x - 2 && s.right > x + 2) return false;
        if (s.right <= x + 2) hasLeft = true;
        if (s.left >= x - 2) hasRight = true;
      }
      return hasLeft && hasRight;
    };
    let contiguousOpen = isOpenAt(rowIdx) ? 1 : 0;
    for (let rj = rowIdx - 1; rj >= 0 && isOpenAt(rj); rj--) contiguousOpen++;
    for (let rj = rowIdx + 1; rj < sortedRows.length && isOpenAt(rj); rj++) contiguousOpen++;
    if (contiguousOpen >= 2) return true;

    const adjDist = Math.max(rowFont * 2.2, 22);
    for (let rj = 0; rj < sortedRows.length; rj++) {
      if (rj === rowIdx) continue;
      if (Math.abs(rj - rowIdx) === 1 || Math.abs(rowCenterYs[rj] - refY) <= adjDist) {
        if (sortedRows[rj].some((s) => s.left < x - 2 && s.right > x + 2)) {
          return false;
        }
      }
    }
    return true;
  };

  const segments: LineSegment[] = [];
  for (let ri = 0; ri < sortedRows.length; ri++) {
    const sorted = sortedRows[ri];
    let group: ViewportSpan[] = [];
    for (const span of sorted) {
      const prev = group[group.length - 1];
      if (prev) {
        const rowFont = Math.max(prev.fontHeight, span.fontHeight);
        const gap = span.left - prev.right;
        const softThreshold = Math.max(rowFont * 1.15, 9);
        const hardThreshold = Math.max(rowFont * 4.5, 42);
        const crossesFallbackGutter =
          fallbackGutterX !== null &&
          gap >= Math.max(rowFont * 1.15, 10) &&
          prev.right <= fallbackGutterX + 2 &&
          span.left >= fallbackGutterX - 2 &&
          hasLocalChannelAt(ri, fallbackGutterX, rowFont);
        const mid = (prev.right + span.left) / 2;
        const shouldSplit =
          crossesFallbackGutter ||
          gap > hardThreshold ||
          (gap > softThreshold && alignsWithVerticalChannel(ri, mid, gap, rowFont));
        if (shouldSplit) {
          const seg = buildSegment(group);
          if (seg.text) segments.push(seg);
          group = [span];
          continue;
        }
      }
      group.push(span);
    }
    if (group.length) {
      const seg = buildSegment(group);
      if (seg.text) segments.push(seg);
    }
  }

  return segments;
}

function computeMedian(values: number[], fallback: number): number {
  if (!values.length) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

function findVerticalValleys(
  segments: LineSegment[],
  regionLeft: number,
  regionRight: number,
  minColWidth: number,
  minValleyWidth: number,
  maxCross = 0,
): { start: number; end: number; mid: number }[] {
  const startX = Math.floor(regionLeft + minColWidth);
  const endX = Math.ceil(regionRight - minColWidth);
  if (endX <= startX) return [];

  const valleys: { start: number; end: number; mid: number }[] = [];
  let curStart = -1;
  let curEnd = -1;
  const step = 2;

  for (let x = startX; x <= endX; x += step) {
    let cross = 0;
    for (const seg of segments) {
      if (seg.left < x && seg.right > x) {
        cross++;
        if (cross > maxCross) break;
      }
    }
    if (cross <= maxCross) {
      if (curStart === -1) curStart = x;
      curEnd = x;
    } else if (curStart !== -1) {
      if (curEnd - curStart >= minValleyWidth) {
        valleys.push({ start: curStart, end: curEnd, mid: (curStart + curEnd) / 2 });
      }
      curStart = -1;
      curEnd = -1;
    }
  }
  if (curStart !== -1 && curEnd - curStart >= minValleyWidth) {
    valleys.push({ start: curStart, end: curEnd, mid: (curStart + curEnd) / 2 });
  }
  return valleys;
}

function findHorizontalValleys(
  segments: LineSegment[],
  minGap: number,
): { start: number; end: number; mid: number; gap: number }[] {
  if (segments.length < 2) return [];
  const intervals = segments
    .map((s) => ({ top: s.top, bottom: s.bottom }))
    .sort((a, b) => a.top - b.top);

  const merged: { top: number; bottom: number }[] = [];
  for (const iv of intervals) {
    const last = merged[merged.length - 1];
    if (last && iv.top <= last.bottom) {
      last.bottom = Math.max(last.bottom, iv.bottom);
    } else {
      merged.push({ ...iv });
    }
  }

  const valleys: { start: number; end: number; mid: number; gap: number }[] = [];
  for (let i = 0; i < merged.length - 1; i++) {
    const gap = merged[i + 1].top - merged[i].bottom;
    if (gap >= minGap) {
      valleys.push({
        start: merged[i].bottom,
        end: merged[i + 1].top,
        mid: (merged[i].bottom + merged[i + 1].top) / 2,
        gap,
      });
    }
  }
  return valleys;
}

function regionHasCleanColumnSplit(
  segments: LineSegment[],
  minColWidth: number,
  minValleyWidth: number,
): boolean {
  if (segments.length < 4) return false;
  const left = Math.min(...segments.map((s) => s.left));
  const right = Math.max(...segments.map((s) => s.right));
  const valleys = findVerticalValleys(segments, left, right, minColWidth, minValleyWidth, 0);
  if (!valleys.length) return false;
  const leftSide = segments.filter((s) => (s.left + s.right) / 2 < valleys[0].mid);
  const rightSide = segments.filter((s) => (s.left + s.right) / 2 >= valleys[0].mid);
  return leftSide.length >= 2 && rightSide.length >= 2;
}

function segmentRegionXYCut(
  segments: LineSegment[],
  pageW: number,
  pageH: number,
  medianFont: number,
  spanningVisualRects: NormalizedRect[],
  depth = 0,
): LayoutRegion[] {
  if (!segments.length) return [];
  const left = Math.min(...segments.map((s) => s.left));
  const right = Math.max(...segments.map((s) => s.right));
  const top = Math.min(...segments.map((s) => s.top));
  const bottom = Math.max(...segments.map((s) => s.bottom));
  const regionW = right - left;

  if (segments.length <= 2 || depth >= 6) {
    return [{ segments, left, right, top, bottom }];
  }

  // Exclude full-width spanning figures/tables when testing column cuts
  const cutCandidates = segments.filter((seg) => {
    const cx = (seg.left + seg.right) / 2 / Math.max(1, pageW);
    const cy = (seg.top + seg.bottom) / 2 / Math.max(1, pageH);
    return !spanningVisualRects.some((r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h);
  });

  const minColWidth = Math.max(50, regionW * 0.14);
  const minValleyWidth = Math.max(6, medianFont * 0.65);

  // 1. Try clean simultaneous V-cut (handles 2-col, 3-col, asymmetric left sidebar + wide body)
  const vValleys = findVerticalValleys(cutCandidates, left, right, minColWidth, minValleyWidth, 0);
  if (vValleys.length >= 1 && regionW > minColWidth * 2.1) {
    const buckets: LineSegment[][] = Array.from({ length: vValleys.length + 1 }, () => []);
    let spanningCount = 0;

    for (const seg of segments) {
      const crossesAny = vValleys.some((v) => seg.left < v.mid - 2 && seg.right > v.mid + 2);
      if (crossesAny) {
        spanningCount++;
        continue;
      }
      const center = (seg.left + seg.right) / 2;
      let colIdx = vValleys.findIndex((v) => center < v.mid);
      if (colIdx === -1) colIdx = vValleys.length;
      buckets[colIdx].push(seg);
    }

    const nonEmpty = buckets.filter((b) => b.length > 0);
    // Require genuine multi-column balance (at least 2 cols with >= 2 lines each, and no spanning text inside)
    const substantiveCols = buckets.filter((b) => b.length >= 2);
    if (spanningCount === 0 && nonEmpty.length >= 2 && substantiveCols.length >= 2) {
      // Ensure columns actually overlap vertically (otherwise it's a single-column staggered layout)
      const colRanges = nonEmpty.map((b) => ({
        top: Math.min(...b.map((s) => s.top)),
        bottom: Math.max(...b.map((s) => s.bottom)),
      }));
      let hasVerticalOverlap = false;
      for (let i = 0; i < colRanges.length; i++) {
        for (let j = i + 1; j < colRanges.length; j++) {
          const ov = Math.min(colRanges[i].bottom, colRanges[j].bottom) - Math.max(colRanges[i].top, colRanges[j].top);
          if (ov > 0) hasVerticalOverlap = true;
        }
      }
      if (hasVerticalOverlap) {
        const result: LayoutRegion[] = [];
        for (let colIdx = 0; colIdx < buckets.length; colIdx++) {
          const colSegs = buckets[colIdx];
          if (!colSegs.length) continue;
          const subRegions = segmentRegionXYCut(colSegs, pageW, pageH, medianFont, spanningVisualRects, depth + 1);
          for (const sr of subRegions) {
            sr.columnIndex = sr.columnIndex !== undefined ? sr.columnIndex : colIdx;
            sr.segments.forEach((s) => {
              s.columnIndex = sr.columnIndex;
            });
            result.push(sr);
          }
        }
        return result;
      }
    }
  }

  // 2. Try H-cut: prefer gutter-transition splits (separating spanning title/table/abstract from multi-col body),
  //    or major horizontal whitespace bands.
  const hValleys = findHorizontalValleys(segments, Math.max(medianFont * 0.75, 5));
  if (hValleys.length >= 1) {
    let bestValley: { start: number; end: number; mid: number; gap: number } | null = null;
    let bestScore = -1;

    for (const v of hValleys) {
      const above = segments.filter((s) => s.bottom <= v.mid + 1);
      const below = segments.filter((s) => s.top >= v.mid - 1);
      if (!above.length || !below.length) continue;

      const aboveHasCols = regionHasCleanColumnSplit(above, minColWidth, minValleyWidth);
      const belowHasCols = regionHasCleanColumnSplit(below, minColWidth, minValleyWidth);
      const isTransition = !(depth >= 1 && regionW < pageW * 0.55) && aboveHasCols !== belowHasCols;
      const isMajorGap = v.gap >= Math.max(medianFont * 1.4, 14);

      if (!isTransition && !isMajorGap) continue;
      // Score strongly favors transitions between full-width and multi-column bands, then larger gaps.
      const score = (isTransition ? 10_000 : 0) + v.gap;
      if (score > bestScore) {
        bestScore = score;
        bestValley = v;
      }
    }

    if (bestValley) {
      const above = segments.filter((s) => s.bottom <= bestValley.mid + 1);
      const below = segments.filter((s) => s.top >= bestValley.mid - 1);
      if (above.length && below.length) {
        return [
          ...segmentRegionXYCut(above, pageW, pageH, medianFont, spanningVisualRects, depth + 1),
          ...segmentRegionXYCut(below, pageW, pageH, medianFont, spanningVisualRects, depth + 1),
        ];
      }
    }
  }

  return [{ segments, left, right, top, bottom }];
}

function isHeadingLikeLine(seg: LineSegment, regionWidth: number, pageW: number): boolean {
  const trimmed = seg.text.trim();
  if (!trimmed) return false;
  if (isCaptionText(trimmed)) return false;
  if (SECTION_HEADING_RE.test(trimmed)) return true;
  if (APPENDIX_HEADING_RE.test(trimmed) && trimmed.length <= 100 && !/[.?!。！？]$/.test(trimmed)) return true;
  if (NUMBERED_H3_RE.test(trimmed) && !/[.?!。！？]$/.test(trimmed)) return true;
  if (NUMBERED_H2_RE.test(trimmed) && !/[.?!。！？]$/.test(trimmed)) return true;
  if (NUMBERED_H1_RE.test(trimmed) && !/[.?!。！？]$/.test(trimmed)) return true;

  const segWidth = seg.right - seg.left;
  const effectiveRegionW = Math.max(regionWidth, pageW * 0.25);
  if (
    seg.boldRatio >= 0.7 &&
    trimmed.length <= 115 &&
    !/[.?!。！？]$/.test(trimmed) &&
    (segWidth < effectiveRegionW * 0.85 || trimmed.length <= 72)
  ) {
    return true;
  }
  return false;
}

function isProseOrHeading(text: string): boolean {
  const trimmed = text.trim();
  if (SECTION_HEADING_RE.test(trimmed)) return true;
  if (APPENDIX_HEADING_RE.test(trimmed)) return true;
  if (trimmed.length >= 20) return true;
  if (/^\d+(?:\.\d+)*\.?\s+[A-Za-z]/.test(trimmed) && trimmed.length >= 6) return true;
  if (EQ_NUMBER_RE.test(trimmed) && (MATH_SYMBOL_RE.test(trimmed) || /[=<>]/.test(trimmed))) return true;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length >= 2 && /[A-Za-z]{3,}/.test(trimmed) && !/^[\d.,%<>=\s+-]+$/.test(trimmed);
}

function isProseOrLabel(text: string): boolean {
  if (isProseOrHeading(text)) return true;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (PURE_PAGE_NUMBER_RE.test(trimmed)) return true;
  return trimmed.length >= 2 && trimmed.length < 20;
}

function computeLineAlignment(
  lines: LineSegment[],
  regionLeft: number,
  regionRight: number,
): 'left' | 'center' | 'right' | 'justify' {
  const regionW = Math.max(1, regionRight - regionLeft);
  if (lines.length >= 3) {
    const lefts = lines.map((l) => l.left);
    const rights = lines.slice(0, -1).map((l) => l.right);
    const leftSpread = Math.max(...lefts) - Math.min(...lefts);
    const rightSpread = Math.max(...rights) - Math.min(...rights);
    const avgFill = rights.reduce((s, r, i) => s + (r - lefts[i]), 0) / Math.max(1, rights.length) / regionW;
    if (leftSpread <= 6 && rightSpread <= 8 && avgFill >= 0.78) return 'justify';
  }
  const blockLeft = Math.min(...lines.map((l) => l.left));
  const blockRight = Math.max(...lines.map((l) => l.right));
  const blockW = blockRight - blockLeft;
  if (blockW < regionW * 0.85) {
    const leftMargin = blockLeft - regionLeft;
    const rightMargin = regionRight - blockRight;
    if (leftMargin > regionW * 0.08 && rightMargin > regionW * 0.08 && Math.abs(leftMargin - rightMargin) <= regionW * 0.08) {
      return 'center';
    }
    if (rightMargin <= 12 && leftMargin > regionW * 0.35) return 'right';
  }
  return 'left';
}

function computeLineHeightRatio(lines: LineSegment[], fontHeight: number): number | undefined {
  if (lines.length < 2 || fontHeight <= 0) return undefined;
  const deltas: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const d = lines[i].bottom - lines[i - 1].bottom;
    if (d > fontHeight * 0.8 && d < fontHeight * 2.8) deltas.push(d);
  }
  if (!deltas.length) return undefined;
  const ratio = computeMedian(deltas, fontHeight * 1.2) / fontHeight;
  return Math.round(Math.min(2.5, Math.max(1.0, ratio)) * 100) / 100;
}

function segmentSpansBandFirst(
  spans: ViewportSpan[],
  pageW: number,
  pageH: number,
  fallbackGutterX: number | null,
  spanningVisualRects: NormalizedRect[],
): LayoutRegion[] {
  const safeW = Math.max(1, pageW);
  const safeH = Math.max(1, pageH);
  const filtered = spans.filter((s) => {
    if (s.isArtifact) return false;
    if (!s.str.trim()) return false;
    if (typeof s.rotationDeg === 'number' && Math.abs(s.rotationDeg) > 45) return false;
    return true;
  });
  if (!filtered.length) return [];

  // Build horizontal segments safely (guarded local-channel gutter checks prevent mid-line slicing)
  const segments = buildLineSegments(filtered, fallbackGutterX);
  if (!segments.length) return [];
  const medianFont = computeMedian(segments.map((s) => s.fontHeight), 10);

  // Detect candidate gutter X on this page first, then fall back to doc-level gutter
  const candidateGutter = detectColumnGutter(filtered, safeW, safeH) ?? fallbackGutterX;
  if (candidateGutter === null) {
    return segmentRegionXYCut(segments, safeW, safeH, medianFont, spanningVisualRects);
  }

  // Group segments into vertical rows (by vertical center overlap)
  const sortedSegs = [...segments].sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: LineSegment[][] = [];
  for (const seg of sortedSegs) {
    const cy = (seg.top + seg.bottom) / 2;
    const last = rows[rows.length - 1];
    if (last) {
      const refTop = Math.min(...last.map((s) => s.top));
      const refBottom = Math.max(...last.map((s) => s.bottom));
      const refCy = (refTop + refBottom) / 2;
      const maxF = Math.max(medianFont, seg.fontHeight);
      if (Math.abs(cy - refCy) <= maxF * 0.65) {
        last.push(seg);
        continue;
      }
    }
    rows.push([seg]);
  }

  // Classify each row as crossing candidate gutter (full-width) vs open (multi-col candidate)
  const rowMeta = rows.map((rowSegs) => {
    const crossesGutter = rowSegs.some((s) => s.left < candidateGutter - 2 && s.right > candidateGutter + 2);
    const hasLeft = rowSegs.some((s) => s.right <= candidateGutter + 2);
    const hasRight = rowSegs.some((s) => s.left >= candidateGutter - 2);
    return { rowSegs, crossesGutter, bothSides: !crossesGutter && hasLeft && hasRight };
  });

  // Classify rows into true multi-column runs (>= 2 rows with spans on both sides of gutter)
  // vs full-width bands (keeping short trailing lines like "WM = white matter." attached above!).
  const rawBands: { isMultiCol: boolean; segments: LineSegment[] }[] = [];
  let i = 0;
  while (i < rowMeta.length) {
    if (rowMeta[i].crossesGutter) {
      const segs: LineSegment[] = [];
      while (i < rowMeta.length && rowMeta[i].crossesGutter) {
        segs.push(...rowMeta[i].rowSegs);
        i++;
      }
      rawBands.push({ isMultiCol: false, segments: segs });
      continue;
    }

    let j = i;
    let bothCount = 0;
    while (j < rowMeta.length && !rowMeta[j].crossesGutter) {
      if (rowMeta[j].bothSides) bothCount++;
      j++;
    }
    // Trim leading non-bothSides rows (e.g. a short trailing line of the preceding full-width paragraph)
    // so they remain in the preceding full-width band instead of getting split into the multi-col band.
    let multiStart = i;
    if (bothCount >= 2) {
      while (multiStart < j && !rowMeta[multiStart].bothSides) multiStart++;
      if (multiStart > i) {
        const prefixSegs: LineSegment[] = [];
        for (let k = i; k < multiStart; k++) prefixSegs.push(...rowMeta[k].rowSegs);
        rawBands.push({ isMultiCol: false, segments: prefixSegs });
      }
      const multiSegs: LineSegment[] = [];
      for (let k = multiStart; k < j; k++) multiSegs.push(...rowMeta[k].rowSegs);
      rawBands.push({ isMultiCol: true, segments: multiSegs });
    } else {
      const segs: LineSegment[] = [];
      for (let k = i; k < j; k++) segs.push(...rowMeta[k].rowSegs);
      rawBands.push({ isMultiCol: false, segments: segs });
    }
    i = j;
  }

  // Merge consecutive full-width bands so short trailing lines cluster with lines above
  const bands: { isMultiCol: boolean; segments: LineSegment[] }[] = [];
  for (const b of rawBands) {
    const prev = bands[bands.length - 1];
    if (prev && !prev.isMultiCol && !b.isMultiCol) {
      prev.segments.push(...b.segments);
    } else {
      bands.push({ isMultiCol: b.isMultiCol, segments: [...b.segments] });
    }
  }

  const regions: LayoutRegion[] = [];
  for (const band of bands) {
    if (!band.segments.length) continue;
    if (band.isMultiCol) {
      regions.push(...segmentRegionXYCut(band.segments, safeW, safeH, medianFont, spanningVisualRects));
    } else {
      const left = Math.min(...band.segments.map((s) => s.left));
      const right = Math.max(...band.segments.map((s) => s.right));
      const top = Math.min(...band.segments.map((s) => s.top));
      const bottom = Math.max(...band.segments.map((s) => s.bottom));
      regions.push({ segments: band.segments, left, right, top, bottom });
    }
  }
  return regions;
}

function clusterRegionIntoBlocks(
  region: LayoutRegion,
  pageW: number,
  pageH: number,
  pageNumber: number,
  startIndex: number,
  keepShortLabels: boolean,
  styleProfile?: DocumentStyleProfile,
): PageTextBlock[] {
  const safeW = Math.max(1, pageW);
  const safeH = Math.max(1, pageH);
  const sorted = [...region.segments].sort((a, b) => a.top - b.top || a.left - b.left);
  if (!sorted.length) return [];

  const regionW = Math.max(1, region.right - region.left);
  const positiveGaps: number[] = [];
  const fonts = sorted.map((s) => s.fontHeight);
  const medianFont = computeMedian(fonts, 10);

  const baselineDeltas: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i].top - sorted[i - 1].bottom;
    if (gap > 0 && gap <= medianFont * 2.5) positiveGaps.push(gap);
    const delta = sorted[i].bottom - sorted[i - 1].bottom;
    if (delta > medianFont * 0.75 && delta <= medianFont * 2.6) baselineDeltas.push(delta);
  }
  const hasReliableGap = positiveGaps.length >= 3;
  const medianLineGap = computeMedian(positiveGaps, medianFont * 0.45);
  const hasReliableBaseline = baselineDeltas.length >= 3;
  const medianBaselineDelta = computeMedian(baselineDeltas, medianFont * 1.2);

  const SENTENCE_END_RE = /[.?!。！？](?:\s*(?:\^\{[^}]+\}|\[[\d,\s–-]+\]|['"”’)\]]))*$/;
  const clusters: ParagraphCluster[] = [];

  for (const seg of sorted) {
    const segTrim = seg.text.trim();
    const segDistinctStyle = isLineDistinctFromBody(seg, styleProfile);
    const segHeadingLike = isHeadingLikeLine(seg, regionW, safeW) || (segDistinctStyle && segTrim.length <= 115 && !SENTENCE_END_RE.test(segTrim));
    const segIsCaptionStart = isCaptionText(segTrim);
    const segIsBulletStart = BULLET_START_RE.test(segTrim);
    const segWidth = Math.max(1, seg.right - seg.left);
    let target: ParagraphCluster | undefined;

    for (let i = clusters.length - 1; i >= 0; i--) {
      if (segIsCaptionStart || segIsBulletStart) break;
      const cluster = clusters[i];
      const firstLine = cluster.lines[0];
      const firstDistinctStyle = isLineDistinctFromBody(firstLine, styleProfile);
      const clusterHeadingLike = isHeadingLikeLine(firstLine, regionW, safeW) || (firstDistinctStyle && firstLine.text.trim().length <= 115 && !SENTENCE_END_RE.test(firstLine.text.trim()));
      const clusterIsCaption = isCaptionText(firstLine.text.trim());
      const maxFont = Math.max(cluster.fontHeight, seg.fontHeight);
      const verticalGap = seg.top - cluster.bottom;
      const clusterWidth = Math.max(1, cluster.right - cluster.left);
      const overlap = Math.min(seg.right, cluster.right) - Math.max(seg.left, cluster.left);
      const overlapRatio = overlap / Math.min(segWidth, clusterWidth);
      const leftAligned = Math.abs(seg.left - cluster.left) <= Math.max(maxFont * 2.2, 18);
      const prevLine = cluster.lines[cluster.lines.length - 1];
      const prevLineText = prevLine?.text.trim() ?? '';
      const baselineDelta = prevLine ? seg.bottom - prevLine.bottom : 0;

      // Merge wrapped multi-line headings while keeping distinct sections/body separate.
      const clusterCharTotal = Math.max(1, cluster.lines.reduce((s, l) => s + Math.max(1, l.text.length), 0));
      const clusterBold =
        cluster.lines.reduce((s, l) => s + l.boldRatio * Math.max(1, l.text.length), 0) / clusterCharTotal;
      const clusterItalic =
        cluster.lines.reduce((s, l) => s + l.italicRatio * Math.max(1, l.text.length), 0) / clusterCharTotal;
      const prevIsStandaloneSection = SECTION_HEADING_RE.test(firstLine.text.trim());
      const segStartsNewSection =
        SECTION_HEADING_RE.test(segTrim) ||
        NUMBERED_H1_RE.test(segTrim) ||
        NUMBERED_H2_RE.test(segTrim) ||
        NUMBERED_H3_RE.test(segTrim) ||
        APPENDIX_HEADING_RE.test(segTrim);
      const refBodyFont = styleProfile?.bodyFontSize ?? medianFont;
      const sameHeadingEmphasis =
        (clusterBold >= 0.6 && seg.boldRatio >= 0.6) ||
        (clusterBold < 0.35 && seg.boldRatio < 0.35 && clusterItalic >= 0.6 && seg.italicRatio >= 0.6) ||
        (cluster.fontHeight > refBodyFont * 1.12 &&
          seg.fontHeight > refBodyFont * 1.12 &&
          Math.abs(clusterBold - seg.boldRatio) < 0.3 &&
          Math.abs(clusterItalic - seg.italicRatio) < 0.3);
      const isHeadingContinuation =
        clusterHeadingLike &&
        !clusterIsCaption &&
        !prevIsStandaloneSection &&
        cluster.lines.length <= 2 &&
        !segStartsNewSection &&
        !SENTENCE_END_RE.test(prevLineText) &&
        Math.abs(seg.fontHeight - cluster.fontHeight) <= maxFont * 0.10 &&
        sameHeadingEmphasis &&
        verticalGap >= -maxFont * 0.5 &&
        verticalGap <= maxFont * 0.95 &&
        (overlapRatio >= 0.25 || leftAligned);

      if (isHeadingContinuation) {
        target = cluster;
        break;
      }

      if (segHeadingLike) break;

      // Never jump backwards over an intervening same-column block!
      const blocksBelowSeg = overlap > safeW * 0.02;

      // HARD-SEPARATE bold/numbered/keyword headings from body lines below!
      if (clusterHeadingLike && !clusterIsCaption) {
        if (blocksBelowSeg) break;
        continue;
      }

      const maxVerticalGap = hasReliableGap
        ? Math.max(medianLineGap * 1.55, maxFont * 0.52)
        : Math.max(medianLineGap * 1.38, maxFont * 0.9);
      const isHyphenContinuation =
        /[A-Za-z]-$/.test(prevLineText) &&
        /^[a-z]/.test(segTrim) &&
        verticalGap <= Math.max(maxVerticalGap * 1.4, maxFont * 1.5);
      const baselineBreak =
        hasReliableBaseline &&
        !isHyphenContinuation &&
        baselineDelta > medianBaselineDelta * 1.24;
      if (baselineBreak) {
        if (blocksBelowSeg) break;
        continue;
      }
      if (!isHyphenContinuation && (verticalGap > maxVerticalGap || verticalGap < -maxFont * 0.5)) {
        if (blocksBelowSeg) break;
        continue;
      }
      if (isHyphenContinuation && verticalGap < -maxFont * 0.5) {
        if (blocksBelowSeg) break;
        continue;
      }

      // Tighten font-size merge tolerance to 0.12
      if (Math.abs(seg.fontHeight - cluster.fontHeight) > maxFont * 0.12) {
        if (blocksBelowSeg) break;
        continue;
      }

      // Break if transitioning from normal body into predominantly bold heading-like line or vice versa
      if (!clusterIsCaption && clusterBold >= 0.7 && seg.boldRatio < 0.35) {
        if (blocksBelowSeg) break;
        continue;
      }
      if (!clusterIsCaption && clusterBold < 0.35 && seg.boldRatio >= 0.7 && segWidth < regionW * 0.85) {
        if (blocksBelowSeg) break;
        continue;
      }

      // Keep short different-font standalone subheadings (e.g. "Background and Objectives") separate from body.
      const firstFontName = firstLine.spans[0]?.fontName;
      const segFontName = seg.spans[0]?.fontName;
      if (
        !clusterIsCaption &&
        cluster.lines.length === 1 &&
        firstLine.text.trim().length <= 70 &&
        clusterWidth < regionW * 0.68 &&
        !/[.?!,;:]$/.test(prevLineText) &&
        firstFontName &&
        segFontName &&
        firstFontName !== segFontName
      ) {
        if (blocksBelowSeg) break;
        continue;
      }

      if (overlapRatio < 0.35 && !leftAligned) continue;

      const isCenteredContinuation =
        !cluster.lastLineEndedSentence &&
        segWidth < clusterWidth * 0.85 &&
        Math.abs((seg.left + seg.right) / 2 - (cluster.left + cluster.right) / 2) <= maxFont * 2.5;
      const indentedStart =
        !isCenteredContinuation &&
        (seg.left - cluster.left > maxFont * 0.85 ||
          (cluster.lastLineEndedSentence && seg.left - cluster.left > maxFont * 0.65));
      // Typesetting fit-test (PyMuPDF/BabelDOC rule): break if next line's first word could have fit on prev line.
      const firstWord = segTrim.split(/\s+/)[0] ?? '';
      const firstWordW = firstWord.length * seg.fontHeight * 0.50;
      const colRight = Math.max(cluster.right, region.right);
      const shortPrevLine =
        cluster.lines.length >= 1 &&
        cluster.lastLineEndedSentence &&
        cluster.lastLineRight + firstWordW + seg.fontHeight * 0.45 < colRight - 2;
      if (!isHyphenContinuation && (indentedStart || shortPrevLine)) {
        if (blocksBelowSeg) break;
        continue;
      }

      // Only merge into the immediately compatible preceding cluster
      target = cluster;
      break;
    }

    const endedSentence = SENTENCE_END_RE.test(seg.text.trim());
    if (target) {
      target.left = Math.min(target.left, seg.left);
      target.right = Math.max(target.right, seg.right);
      target.bottom = Math.max(target.bottom, seg.bottom);
      target.lines.push(seg);
      target.lastLineRight = seg.right;
      target.lastLineEndedSentence = endedSentence;
    } else {
      clusters.push({
        left: seg.left,
        right: seg.right,
        top: seg.top,
        bottom: seg.bottom,
        fontHeight: seg.fontHeight,
        lines: [seg],
        lastLineRight: seg.right,
        lastLineEndedSentence: endedSentence,
        columnIndex: region.columnIndex,
      });
    }
  }

  const blocks: PageTextBlock[] = [];
  for (const cluster of clusters) {
    const joined = stitchSelectedText(cluster.lines.map((l) => l.text).join('\n'));
    if (!(keepShortLabels ? isProseOrLabel(joined) : isProseOrHeading(joined))) continue;

    const padX = Math.max(0.004, (cluster.fontHeight / safeW) * 0.22);
    const padY = Math.max(0.0026, (cluster.fontHeight / safeH) * 0.20);
    const x = Math.max(0, cluster.left / safeW - padX);
    const y = Math.max(0, cluster.top / safeH - padY);
    const w = Math.min(1 - x, (cluster.right - cluster.left) / safeW + padX * 2);
    const h = Math.min(1 - y, (cluster.bottom - cluster.top) / safeH + padY * 2);
    if (w <= 0.008 || h <= 0.005) continue;

    const charTotal = Math.max(1, cluster.lines.reduce((s, l) => s + Math.max(1, l.text.length), 0));
    const avgBold = cluster.lines.reduce((s, l) => s + l.boldRatio * Math.max(1, l.text.length), 0) / charTotal;
    const avgItalic = cluster.lines.reduce((s, l) => s + l.italicRatio * Math.max(1, l.text.length), 0) / charTotal;
    const lineHeightRatio = computeLineHeightRatio(cluster.lines, cluster.fontHeight);
    const alignment = computeLineAlignment(cluster.lines, region.left, region.right);

    const lineRects: NormalizedRect[] = cluster.lines.map((line) => {
      const lpX = Math.max(0.003, (line.fontHeight / safeW) * 0.18);
      const lpY = Math.max(0.0018, (line.fontHeight / safeH) * 0.14);
      const lx = Math.max(0, line.left / safeW - lpX);
      const ly = Math.max(0, line.top / safeH - lpY);
      const lw = Math.min(1 - lx, (line.right - line.left) / safeW + lpX * 2);
      const lh = Math.min(1 - ly, (line.bottom - line.top) / safeH + lpY * 2);
      return { x: lx, y: ly, w: Math.max(0.002, lw), h: Math.max(0.002, lh) };
    });
    const sourceLines = cluster.lines.map((l) => l.text);
    const inkHex = cluster.lines.find((l) => l.inkHex)?.inkHex;

    const idx = startIndex + blocks.length;
    blocks.push({
      id: `p${pageNumber}-b${idx}`,
      pageNumber,
      index: idx,
      text: joined,
      rect: { x, y, w, h },
      lineRects,
      sourceLines,
      fontSize: cluster.fontHeight / safeH,
      fontWeight: avgBold >= 0.6 ? 'bold' : 'normal',
      fontStyle: avgItalic >= 0.6 ? 'italic' : 'normal',
      alignment,
      ...(lineHeightRatio !== undefined ? { lineHeightRatio } : {}),
      ...(cluster.columnIndex !== undefined ? { columnIndex: cluster.columnIndex } : {}),
      ...(inkHex ? { inkHex } : {}),
      layoutSource: 'geometric',
    });
  }

  return blocks;
}

function clampLineRectsToRect(block: PageTextBlock): void {
  if (!block.lineRects?.length) return;
  const maxY = block.rect.y + block.rect.h;
  const maxX = block.rect.x + block.rect.w;
  const nextRects: NormalizedRect[] = [];
  for (const lr of block.lineRects) {
    if (lr.y >= maxY) continue;
    const ny = Math.max(block.rect.y, lr.y);
    const nBot = Math.min(maxY, lr.y + lr.h);
    if (nBot <= ny) continue;
    const nx = Math.max(block.rect.x, lr.x);
    const nRight = Math.min(maxX, lr.x + lr.w);
    nextRects.push({
      x: nx,
      y: ny,
      w: Math.max(0.002, nRight - nx),
      h: Math.max(0.002, nBot - ny),
    });
  }
  block.lineRects = nextRects;
}

function isMergeProtectedRole(role?: BlockRole): boolean {
  return role === 'table_cell' || role === 'formula' || role === 'figure_label';
}

function isBlockProtectedForMerge(block: PageTextBlock): boolean {
  return block.translatable === false || Boolean(block.role && PROTECTED_ROLES.has(block.role));
}

export function resolveOverlappingBlocks(
  blocks: PageTextBlock[],
  mergedIdMap?: Map<string, string>,
): PageTextBlock[] {
  const working = blocks.map((b) => ({
    ...b,
    rect: { ...b.rect },
    ...(b.lineRects ? { lineRects: b.lineRects.map((lr) => ({ ...lr })) } : {}),
    ...(b.sourceLines ? { sourceLines: [...b.sourceLines] } : {}),
  }));
  const dropped = new Set<number>();

  // Pass 1: Merge deeply nested compatible blocks in (top, left) order
  for (let i = 0; i < working.length; i++) {
    if (dropped.has(i) || working[i].role === 'skip') continue;
    for (let j = i + 1; j < working.length; j++) {
      if (dropped.has(j) || working[j].role === 'skip') continue;
      const a = working[i];
      const b = working[j];
      const ix = Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x);
      const iy = Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h) - Math.max(a.rect.y, b.rect.y);
      if (ix <= 0.01 || iy <= 0.003) continue;

      const minH = Math.min(a.rect.h, b.rect.h);
      const deeplyOverlapping = iy >= minH * 0.45;
      if (!deeplyOverlapping) continue;
      if (isMergeProtectedRole(a.role) || isMergeProtectedRole(b.role)) continue;
      if (a.role === 'header_footer' || b.role === 'header_footer') continue;
      // Never merge across protected/translatable boundaries.
      if (isBlockProtectedForMerge(a) !== isBlockProtectedForMerge(b)) continue;

      // Merge into the larger/earlier container block in vertical line order
      const aLines = a.sourceLines ?? [a.text];
      const aRects = a.lineRects ?? [a.rect];
      const bLines = b.sourceLines ?? [b.text];
      const bRects = b.lineRects ?? [b.rect];
      const items: { text: string; rect: NormalizedRect }[] = [];
      for (let k = 0; k < aLines.length; k++) items.push({ text: aLines[k], rect: aRects[k] ?? a.rect });
      for (let k = 0; k < bLines.length; k++) items.push({ text: bLines[k], rect: bRects[k] ?? b.rect });
      items.sort((p, q) => p.rect.y - q.rect.y || p.rect.x - q.rect.x);

      const deduped: { text: string; rect: NormalizedRect }[] = [];
      for (const it of items) {
        const dup = deduped.some(
          (d) => d.text.trim() === it.text.trim() && Math.abs(d.rect.y - it.rect.y) < 0.006,
        );
        if (!dup) deduped.push(it);
      }

      const x1 = Math.min(a.rect.x, b.rect.x);
      const y1 = Math.min(a.rect.y, b.rect.y);
      const x2 = Math.max(a.rect.x + a.rect.w, b.rect.x + b.rect.w);
      const y2 = Math.max(a.rect.y + a.rect.h, b.rect.y + b.rect.h);
      a.rect = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      a.sourceLines = deduped.map((d) => d.text);
      a.lineRects = deduped.map((d) => d.rect);
      a.text = stitchSelectedText(a.sourceLines.join('\n'));
      mergedIdMap?.set(b.id, a.id);
      dropped.add(j);
    }
  }

  const remaining = working.filter((_, idx) => !dropped.has(idx));

  // Pass 2: Trim minor vertical (or equal-y horizontal) overlaps between stacked/adjacent blocks
  for (let i = 0; i < remaining.length; i++) {
    const a = remaining[i];
    if (a.role === 'skip') continue;
    for (let j = i + 1; j < remaining.length; j++) {
      const b = remaining[j];
      if (b.role === 'skip') continue;
      const ix = Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x);
      const iy = Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h) - Math.max(a.rect.y, b.rect.y);
      if (ix <= 0.01 || iy <= 0.003) continue;

      const topBlock = a.rect.y <= b.rect.y ? a : b;
      const botBlock = a.rect.y <= b.rect.y ? b : a;
      if (isMergeProtectedRole(topBlock.role) && isMergeProtectedRole(botBlock.role)) continue;

      if (botBlock.rect.y > topBlock.rect.y) {
        const topBottom = topBlock.rect.y + topBlock.rect.h;
        if (topBottom > botBlock.rect.y) {
          const mid = (botBlock.rect.y + Math.min(topBottom, botBlock.rect.y + botBlock.rect.h)) / 2;
          const nextTopH = Math.max(0.005, mid - topBlock.rect.y);
          const botEnd = botBlock.rect.y + botBlock.rect.h;
          const nextBotY = Math.min(botEnd - 0.005, mid);
          topBlock.rect.h = nextTopH;
          botBlock.rect.y = nextBotY;
          botBlock.rect.h = Math.max(0.005, botEnd - nextBotY);
          clampLineRectsToRect(topBlock);
          clampLineRectsToRect(botBlock);
        }
      } else {
        // Equal rect.y: split horizontally when side-by-side, else split vertically.
        const leftBlock = a.rect.x <= b.rect.x ? a : b;
        const rightBlock = a.rect.x <= b.rect.x ? b : a;
        if (rightBlock.rect.x > leftBlock.rect.x + 0.005) {
          const leftEnd = leftBlock.rect.x + leftBlock.rect.w;
          const rightEnd = rightBlock.rect.x + rightBlock.rect.w;
          const midX = (rightBlock.rect.x + Math.min(leftEnd, rightEnd)) / 2;
          leftBlock.rect.w = Math.max(0.005, midX - leftBlock.rect.x);
          const nextRightX = Math.min(rightEnd - 0.005, midX);
          rightBlock.rect.x = nextRightX;
          rightBlock.rect.w = Math.max(0.005, rightEnd - nextRightX);
          clampLineRectsToRect(leftBlock);
          clampLineRectsToRect(rightBlock);
        } else {
          const shorter = leftBlock.rect.h <= rightBlock.rect.h ? leftBlock : rightBlock;
          const taller = shorter === leftBlock ? rightBlock : leftBlock;
          const tallerEnd = taller.rect.y + taller.rect.h;
          const splitY = Math.min(tallerEnd - 0.005, shorter.rect.y + shorter.rect.h);
          if (splitY > taller.rect.y + 0.005) {
            shorter.rect.h = Math.max(0.005, splitY - shorter.rect.y);
            taller.rect.y = splitY;
            taller.rect.h = Math.max(0.005, tallerEnd - splitY);
            clampLineRectsToRect(shorter);
            clampLineRectsToRect(taller);
          }
        }
      }
    }
  }

  return remaining;
}

function preventConsecutiveVerticalOverlap(blocks: PageTextBlock[]): void {
  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    for (let j = i + 1; j < blocks.length; j++) {
      const next = blocks[j];
      const horizOverlap = Math.min(cur.rect.x + cur.rect.w, next.rect.x + next.rect.w) - Math.max(cur.rect.x, next.rect.x);
      if (horizOverlap <= 0.02) continue;
      // Do not let a narrower side/nested fragment chop a wider block's height.
      if (next.rect.w < cur.rect.w * 0.65 && next.rect.y < cur.rect.y + cur.rect.h - 0.004) {
        continue;
      }
      if (next.rect.y > cur.rect.y) {
        const maxBottom = next.rect.y;
        if (cur.rect.y + cur.rect.h > maxBottom) {
          cur.rect.h = Math.max(0.005, maxBottom - cur.rect.y);
          clampLineRectsToRect(cur);
        }
        break;
      }
    }
  }
}

function isNumericTableCell(trimmed: string): boolean {
  if (trimmed.length >= 100) return false;
  if (isCaptionText(trimmed) || SECTION_HEADING_RE.test(trimmed)) return false;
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

function isTabularBlock(block: PageTextBlock): boolean {
  const lines = block.sourceLines;
  if (!lines || lines.length < 2) return false;
  const trimmed = block.text.trim();
  if (isCaptionText(trimmed) || SECTION_HEADING_RE.test(trimmed)) return false;
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  if (nonEmpty.length < 2) return false;
  const avgLen = nonEmpty.reduce((sum, l) => sum + l.length, 0) / nonEmpty.length;
  if (avgLen >= 85) return false;
  const statTokenRe = /(?:±|%|\bp\s*[<>=≤≥]\s*0?\.\d+|\(IQR\)|\bn\s*=\s*\d+|\d+(?:\.\d+)?\s*\(\d+(?:\.\d+)?)/gi;
  let tableLikeCount = 0;
  let proseStopwords = 0;
  let totalWords = 0;
  for (const line of nonEmpty) {
    const tokens = line.match(statTokenRe)?.length ?? 0;
    if (isNumericTableCell(line) || tokens >= 2) tableLikeCount++;
    proseStopwords += line.match(new RegExp(PROSE_STOPWORD_RE.source, 'gi'))?.length ?? 0;
    totalWords += line.match(/\b[A-Za-z]{2,}\b/g)?.length ?? 0;
  }
  const stopwordDensity = totalWords > 0 ? proseStopwords / totalWords : 0;
  return tableLikeCount / nonEmpty.length >= 0.65 && stopwordDensity <= 0.12;
}

function isFormulaText(trimmed: string): boolean {
  if (isCaptionText(trimmed) || SECTION_HEADING_RE.test(trimmed)) return false;
  const compact = trimmed.replace(/\s+/g, '');
  if (compact.length < 3) return false;
  const symbolMatches = compact.match(MATH_SYMBOL_RE)?.length ?? 0;
  const ratio = symbolMatches / compact.length;
  const hasEqNum = EQ_NUMBER_RE.test(trimmed);
  const longWords = (trimmed.match(/\b[A-Za-z]{4,}\b/g) ?? []).length;
  if (hasEqNum && (ratio >= 0.06 || /[=<>≈≤≥]/.test(trimmed)) && longWords < 8) return true;
  if (ratio >= 0.16 && /[=≈≤≥<>→]/.test(trimmed) && longWords < 6) return true;
  return false;
}

function classifyHeadingLevel(trimmed: string, fontSize: number, docMedianFont: number): BlockRole {
  if (APPENDIX_HEADING_RE.test(trimmed) && trimmed.length <= 100 && !/[.?!。！？]$/.test(trimmed)) {
    return 'appendix_heading';
  }
  if (NUMBERED_H3_RE.test(trimmed)) return 'heading3';
  if (NUMBERED_H2_RE.test(trimmed)) return 'heading2';
  if (NUMBERED_H1_RE.test(trimmed) || SECTION_HEADING_RE.test(trimmed)) return 'heading1';
  if (fontSize >= docMedianFont * 1.18) return 'heading1';
  return 'heading2';
}

function normalizeHeaderFooterKey(text: string): string {
  return text.toLowerCase().replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
}

const BULLET_START_RE = /^[•●▪▫◦‣]\s+\S+/;

const PROSE_STOPWORD_RE = /\b(?:the|is|are|was|were|be|been|have|has|had|this|that|these|those|which|with|from|into|during|using|because|although|however|therefore|showed|evaluated|assessed|investigated|results|methods)\b/i;

function isAuthorLikeBlock(trimmed: string): boolean {
  const plain = trimmed.replace(/[_^]\{([^}]*)\}/g, '$1');
  if (plain.length > 1200) return false;
  if (isCaptionText(plain) || SECTION_HEADING_RE.test(plain)) return false;
  if (AFFILIATION_HINT_RE.test(plain)) return true;
  if (/[*∗†‡§¹²³⁴⁵⁶⁷⁸⁹]/.test(plain) && /[A-Z][a-z]+/.test(plain)) return true;
  // Multi-author lists with numeric superscripts (e.g. "Alice Smith, 1,2 Bob Jones, 3 ... and Carol Lee 1,4")
  // Ignore single-letter middle initials (e.g. "Menno M. Schoonheim") and degree/title abbreviations when counting sentence breaks.
  const sanitizedForSentences = plain.replace(/\b(?:M\.D\.|Ph\.D\.|Dr\.|Prof\.)/g, (m) => m.replace(/\./g, ''));
  const periodSentences = (sanitizedForSentences.match(/\b[A-Za-z]{2,}[.?!]\s+[A-Z]/g) ?? []).length;
  if (periodSentences < 2 && !/[.?!。！？]\s*$/.test(plain)) {
    const capTokens = plain.match(/\b[A-Z][a-z]{1,20}\b/g) ?? [];
    const commas = (plain.match(/,/g) ?? []).length;
    if (commas >= 2 && capTokens.length >= 4 && (/\d/.test(plain) || /\band\s+[A-Z][a-z]+/.test(plain))) {
      return true;
    }
    if (commas >= 1 && capTokens.length >= 2 && plain.length < 220) return true;
  }
  // Comma-separated author lists ending with a period (e.g. "J. Men, A. Smith, J. Wang.")
  if (periodSentences === 0 && plain.length <= 400 && !PROSE_STOPWORD_RE.test(plain)) {
    const capTokens = plain.match(/\b[A-Z][a-z]{1,20}\b/g) ?? [];
    const commas = (plain.match(/,/g) ?? []).length;
    if (commas >= 1 && capTokens.length >= 2) return true;
  }
  // Space-separated arXiv-style author rows (e.g. "Ashish Vaswani* Noam Shazeer* Niki Parmar*")
  if (periodSentences === 0 && plain.length <= 360 && !PROSE_STOPWORD_RE.test(plain)) {
    const namePairs = plain.match(/\b[A-Z][a-z]+\s+[A-Z][a-z]+/g) ?? [];
    if (namePairs.length >= 2) return true;
  }
  return false;
}

function isAffiliationListBlock(trimmed: string): boolean {
  const plain = trimmed.replace(/[_^]\{([^}]*)\}/g, '$1');
  if (plain.length < 40 || plain.length > 3500) return false;
  const instMatches = plain.match(INSTITUTION_KEYWORD_RE)?.length ?? 0;
  if (instMatches < 2) return false;
  const semicolons = (plain.match(/;/g) ?? []).length;
  const numberedMarkers = (plain.match(/(?:^|[;\s])\d{1,2}\s*[A-Z]/g) ?? []).length;
  return semicolons >= 2 || numberedMarkers >= 2;
}

function rectIntersectionRatioOfBlock(blockRect: NormalizedRect, anchorRect: NormalizedRect): {
  ratio: number;
  centerInside: boolean;
} {
  const ix = Math.min(blockRect.x + blockRect.w, anchorRect.x + anchorRect.w) - Math.max(blockRect.x, anchorRect.x);
  const iy = Math.min(blockRect.y + blockRect.h, anchorRect.y + anchorRect.h) - Math.max(blockRect.y, anchorRect.y);
  const inter = ix > 0 && iy > 0 ? ix * iy : 0;
  const area = Math.max(blockRect.w * blockRect.h, 1e-6);
  const cx = blockRect.x + blockRect.w / 2;
  const cy = blockRect.y + blockRect.h / 2;
  const centerInside = cx >= anchorRect.x && cx <= anchorRect.x + anchorRect.w && cy >= anchorRect.y && cy <= anchorRect.y + anchorRect.h;
  return { ratio: inter / area, centerInside };
}

function assignLegacySinglePageRoles(blocks: PageTextBlock[], pageNumber: number): PageTextBlock[] {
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
    } else if (isCaptionText(trimmed)) {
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
      NUMBERED_H1_RE.test(trimmed) ||
      NUMBERED_H2_RE.test(trimmed) ||
      NUMBERED_H3_RE.test(trimmed) ||
      (block.fontWeight === 'bold' && trimmed.length <= 110 && !/[.?!。！？]$/.test(trimmed)) ||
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

function applyTranslatableFlag(block: PageTextBlock, role: BlockRole): PageTextBlock {
  const isProtected = PROTECTED_ROLES.has(role);
  const protectReason = isProtected ? roleToProtectReason(role) : undefined;
  return {
    ...block,
    role,
    translatable: !isProtected,
    ...(protectReason ? { protectReason } : { protectReason: undefined }),
  };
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
  const fallbackGutterX =
    detectedGutter ?? (fallbackGutterRatio && fallbackGutterRatio > 0 ? fallbackGutterRatio * safeW : null);

  const segments = buildLineSegments(spans, fallbackGutterX);
  if (!segments.length) return [];
  const regions = segmentSpansBandFirst(spans, safeW, safeH, fallbackGutterX, []);
  const styleProfile = buildDocumentStyleProfile([{ spans }]);

  const blocks: PageTextBlock[] = [];
  for (const region of regions) {
    const regionBlocks = clusterRegionIntoBlocks(region, safeW, safeH, pageNumber, blocks.length, false, styleProfile);
    blocks.push(...regionBlocks);
  }
  const resolved = resolveOverlappingBlocks(blocks);
  return assignLegacySinglePageRoles(resolved, pageNumber);
}

export function buildDocumentLayout(rawPages: RawPageExtract[], outline: OutlineNode[]): PageTextData[] {
  if (!rawPages.length) return [];

  // Phase 0: Document-wide typographic style profile (font family, size, color)
  const styleProfile = buildDocumentStyleProfile(rawPages);

  // Phase 1: Layer 1 Native StructTree priority, with Layer 2 Band-First fallback + orphan recovery
  const pageDrafts: { raw: RawPageExtract; blocks: PageTextBlock[]; hasStructTree: boolean }[] = [];
  const gutterRatios: number[] = [];
  for (const raw of rawPages) {
    const g = detectColumnGutter(raw.spans, Math.max(1, raw.width), Math.max(1, raw.height));
    if (g !== null) gutterRatios.push(g / Math.max(1, raw.width));
  }
  const docGutterRatio =
    gutterRatios.length >= 2 || gutterRatios.length >= Math.ceil(rawPages.length * 0.3)
      ? computeMedian(gutterRatios, 0)
      : null;

  for (const raw of rawPages) {
    const safeW = Math.max(1, raw.width);
    const safeH = Math.max(1, raw.height);
    const fallbackGutterX = docGutterRatio && docGutterRatio > 0 ? docGutterRatio * safeW : null;

    // Exclude wide spanning images / shaded boxes when finding column cuts
    const spanningVisualRects = [
      ...raw.primitives.imageRects,
      ...raw.primitives.shadedBoxes,
    ].filter((r) => r.w >= 0.55);

    const structResult = extractBlocksFromStructTree(raw);
    if (structResult) {
      const merged = [...structResult.blocks];
      if (structResult.orphanSpans.length > 0) {
        const orphanRegions = segmentSpansBandFirst(
          structResult.orphanSpans,
          safeW,
          safeH,
          fallbackGutterX,
          spanningVisualRects,
        );
        const orphanBlocks: PageTextBlock[] = [];
        for (const region of orphanRegions) {
          orphanBlocks.push(...clusterRegionIntoBlocks(region, safeW, safeH, raw.pageNumber, merged.length + orphanBlocks.length, true, styleProfile));
        }
        for (const ob of orphanBlocks) {
          const overlapsExisting = merged.some((mb) => {
            const { ratio, centerInside } = rectIntersectionRatioOfBlock(ob.rect, mb.rect);
            return ratio >= 0.45 || centerInside;
          });
          if (!overlapsExisting) merged.push(ob);
        }
      }
      preventConsecutiveVerticalOverlap(merged);
      pageDrafts.push({ raw, blocks: merged, hasStructTree: true });
      continue;
    }

    const regions = segmentSpansBandFirst(raw.spans, safeW, safeH, fallbackGutterX, spanningVisualRects);
    const blocks: PageTextBlock[] = [];
    for (const region of regions) {
      blocks.push(...clusterRegionIntoBlocks(region, safeW, safeH, raw.pageNumber, blocks.length, true, styleProfile));
    }
    preventConsecutiveVerticalOverlap(blocks);
    pageDrafts.push({ raw, blocks, hasStructTree: false });
  }

  // Phase 2A: Document-wide body font median
  const allLongBlockFonts = pageDrafts
    .flatMap((d) => d.blocks)
    .filter((b) => b.text.trim().length >= 60)
    .map((b) => b.fontSize);
  const docMedianFont = computeMedian(allLongBlockFonts, 0.011);

  // Phase 2B: Repeated header/footer detection across >= 3 distinct pages
  const edgeTextPages = new Map<string, Set<number>>();
  for (const draft of pageDrafts) {
    for (const b of draft.blocks) {
      const trimmed = b.text.trim();
      const inEdgeBand = b.rect.y < 0.07 || b.rect.y + b.rect.h > 0.93;
      if (!inEdgeBand || trimmed.length >= 150) continue;
      const key = normalizeHeaderFooterKey(trimmed);
      if (!key) continue;
      let pages = edgeTextPages.get(key);
      if (!pages) {
        pages = new Set<number>();
        edgeTextPages.set(key, pages);
      }
      pages.add(draft.raw.pageNumber);
    }
  }

  // Phase 2C: Per-page visual anchors + semantic role classification
  const pages: PageTextData[] = [];
  for (const draft of pageDrafts) {
    const { raw } = draft;
    const blocks = draft.blocks;
    const lowerFootnoteRules = raw.primitives.hRules.filter((r) => r.y >= 0.72 && r.y <= 0.92 && r.x2 - r.x1 >= 0.08);
    const lowestRuleY = lowerFootnoteRules.length ? Math.min(...lowerFootnoteRules.map((r) => r.y)) : Infinity;

    // Pre-mark captions so visual anchor detection uses them accurately
    const preAnnotated = blocks.map((b) =>
      isCaptionText(b.text.trim()) ? { ...b, role: 'caption' as BlockRole } : b,
    );
    const visuals: PageVisualAnchor[] = detectVisualAnchorsFromPrimitives(
      raw.pageNumber,
      raw.width,
      raw.height,
      raw.spans,
      preAnnotated,
      raw.primitives,
    );

    // Identify page-1 title candidates BEFORE role pass so page-1 title is never killed as header
    const page1TitleFont =
      raw.pageNumber === 1
        ? Math.max(
            0,
            ...blocks
              .filter((b) => {
                const t = b.text.trim();
                const repeatCount = edgeTextPages.get(normalizeHeaderFooterKey(t))?.size ?? 0;
                return (
                  b.rect.y < 0.45 &&
                  b.fontSize >= docMedianFont * 1.25 &&
                  t.length >= 10 &&
                  repeatCount < 3 &&
                  !SKIP_STRIP_RE.test(t) &&
                  !SECTION_HEADING_RE.test(t) &&
                  !isCaptionText(t)
                );
              })
              .map((b) => b.fontSize),
          )
        : 0;

    let seenTitle = false;
    let seenFirstSection = false;
    let prevRole: BlockRole | null = null;
    let prevBlock: PageTextBlock | null = null;
    let prevText = '';
    const classified: PageTextBlock[] = [];

    for (const block of blocks) {
      const trimmed = block.text.trim();
      const inEdgeBand = block.rect.y < 0.07 || block.rect.y + block.rect.h > 0.93;
      const edgeKey = normalizeHeaderFooterKey(trimmed);
      const repeatCount = edgeKey ? (edgeTextPages.get(edgeKey)?.size ?? 0) : 0;
      const isRepeatedEdge = inEdgeBand && repeatCount >= 3;
      const isPurePageNum = PURE_PAGE_NUMBER_RE.test(trimmed) && (inEdgeBand || trimmed.length <= 4);
      const isShortTitleContinuation =
        raw.pageNumber === 1 &&
        prevRole === 'title' &&
        prevBlock !== null &&
        block.rect.y < 0.45 &&
        block.fontSize >= page1TitleFont * 0.88 &&
        block.rect.y - (prevBlock.rect.y + prevBlock.rect.h) <= Math.max(prevBlock.fontSize, block.fontSize) * 1.8 &&
        !isRepeatedEdge &&
        !SKIP_STRIP_RE.test(trimmed) &&
        !SECTION_HEADING_RE.test(trimmed) &&
        !isCaptionText(trimmed) &&
        trimmed.length >= 2 &&
        !isAuthorLikeBlock(trimmed);
      const isPage1TitleCandidate =
        raw.pageNumber === 1 &&
        page1TitleFont >= docMedianFont * 1.25 &&
        block.rect.y < 0.45 &&
        block.fontSize >= page1TitleFont * 0.88 &&
        !isRepeatedEdge &&
        !SKIP_STRIP_RE.test(trimmed) &&
        !SECTION_HEADING_RE.test(trimmed) &&
        !isCaptionText(trimmed) &&
        (trimmed.length >= 10 || isShortTitleContinuation);

      // Check visual anchor masking (skip captions so captions stay translatable!)
      const isCaption = isCaptionText(trimmed);
      let maskedByVisual: BlockRole | null = null;
      if (!isCaption && !isPage1TitleCandidate) {
        for (const v of visuals) {
          const { ratio, centerInside } = rectIntersectionRatioOfBlock(block.rect, v.rect);
          if (ratio >= 0.45 || centerInside) {
            if (v.kind === 'table') {
              maskedByVisual = 'table_cell';
              break;
            }
            if (v.kind === 'formula') {
              maskedByVisual = 'formula';
              break;
            }
            if (v.kind === 'figure' && trimmed.length <= 80) {
              maskedByVisual = 'figure_label';
              break;
            }
          }
        }
      }

      let role: BlockRole = 'body';

      const isFootnoteCandidate =
        ((block.rect.y >= 0.78 && block.fontSize <= docMedianFont * 0.92) || block.rect.y >= lowestRuleY) &&
        FOOTNOTE_START_RE.test(trimmed) &&
        trimmed.length >= 10;

      const preserveStructRole =
        block.layoutSource === 'struct-tree' &&
        (block.role === 'title' ||
          block.role === 'heading1' ||
          block.role === 'heading2' ||
          block.role === 'heading3' ||
          block.role === 'caption' ||
          block.role === 'table_cell' ||
          block.role === 'formula' ||
          block.role === 'reference');

      const isReferenceEntry = isReferenceEntryBlock(trimmed, raw.pageNumber, rawPages.length);
      const plainForAuthor = trimmed.replace(/[_^]\{([^}]*)\}/g, '$1');
      const hasStrongAuthorSignal =
        !PROSE_STOPWORD_RE.test(plainForAuthor) &&
        (/[*∗†‡§¹²³⁴⁵⁶⁷⁸⁹]/.test(plainForAuthor) ||
          (((plainForAuthor.match(/,/g) ?? []).length >= 2) && ((plainForAuthor.match(/\b[A-Z][a-z]{1,20}\b/g) ?? []).length >= 4)));
      const isPage1AuthorContinuation =
        raw.pageNumber === 1 &&
        prevRole === 'author' &&
        block.rect.y < 0.58 &&
        trimmed.length <= 220 &&
        !SECTION_HEADING_RE.test(trimmed) &&
        !isCaption &&
        (EMAIL_ADDRESS_RE.test(trimmed) ||
          AFFILIATION_HINT_RE.test(plainForAuthor) ||
          isAuthorLikeBlock(trimmed) ||
          /^(?:Dr\.?|Prof\.?)\s+[A-Z]/.test(plainForAuthor));

      if (isPage1TitleCandidate) {
        role = 'title';
        seenTitle = true;
      } else if (isRepeatedEdge || isPurePageNum || (inEdgeBand && SKIP_STRIP_RE.test(trimmed))) {
        role = 'header_footer';
      } else if (SKIP_STRIP_RE.test(trimmed) && trimmed.length < 180) {
        role = 'header_footer';
      } else if (isReferenceEntry) {
        role = 'reference';
      } else if (
        (CORRESPONDENCE_RE.test(trimmed) && trimmed.length < 650) ||
        (raw.pageNumber === 1 && trimmed.length < 260 && EMAIL_ADDRESS_RE.test(trimmed))
      ) {
        role = 'author';
      } else if (isAffiliationListBlock(trimmed)) {
        role = 'author';
      } else if (
        raw.pageNumber === 1 &&
        prevRole === 'author' &&
        prevBlock &&
        block.rect.y >= 0.72 &&
        block.fontSize <= docMedianFont * 0.90 &&
        block.rect.y - (prevBlock.rect.y + prevBlock.rect.h) <= Math.max(block.fontSize, prevBlock.fontSize) * 2.5 &&
        AFFILIATION_HINT_RE.test(plainForAuthor)
      ) {
        role = 'author';
      } else if (isPage1AuthorContinuation) {
        role = 'author';
      } else if (PUBLISHER_METADATA_RE.test(trimmed) && trimmed.length < 750) {
        role = 'header_footer';
      } else if (preserveStructRole && block.role) {
        role = block.role;
        if (role === 'title') seenTitle = true;
        if (role === 'heading1' || role === 'heading2' || role === 'heading3') seenFirstSection = true;
      } else if (maskedByVisual) {
        role = maskedByVisual;
      } else if (isCaption) {
        role = 'caption';
      } else if (isFormulaText(trimmed)) {
        role = 'formula';
      } else if (isFootnoteCandidate) {
        role = 'footnote';
      } else if (
        APPENDIX_HEADING_RE.test(trimmed) &&
        trimmed.length <= 100 &&
        !/[.?!。！？]$/.test(trimmed)
      ) {
        role = 'appendix_heading';
        seenFirstSection = true;
      } else if (
        SECTION_HEADING_RE.test(trimmed) ||
        NUMBERED_H3_RE.test(trimmed) ||
        NUMBERED_H2_RE.test(trimmed) ||
        (NUMBERED_H1_RE.test(trimmed) && !/[.?!。！？]$/.test(trimmed))
      ) {
        role = classifyHeadingLevel(trimmed, block.fontSize, docMedianFont);
        seenFirstSection = true;
      } else if (
        raw.pageNumber === 1 &&
        !seenFirstSection &&
        ((seenTitle && block.rect.y < 0.55) || (!seenTitle && block.rect.y > 0.06 && block.rect.y < 0.50 && hasStrongAuthorSignal)) &&
        isAuthorLikeBlock(trimmed)
      ) {
        role = 'author';
      } else if (
        (block.fontWeight === 'bold' && trimmed.length <= 110 && !/[.?!。！？]$/.test(trimmed) && !isNumericTableCell(trimmed)) ||
        (block.fontSize >= docMedianFont * 1.12 && trimmed.length <= 110 && !/[.?!。！？]$/.test(trimmed) && !isNumericTableCell(trimmed)) ||
        (Boolean(block.inkHex) && trimmed.length <= 65 && !/[,;.?!。！？]$/.test(trimmed) && !isNumericTableCell(trimmed))
      ) {
        role = classifyHeadingLevel(trimmed, block.fontSize, docMedianFont);
        if (seenTitle || SECTION_HEADING_RE.test(trimmed)) seenFirstSection = true;
      } else if (isNumericTableCell(trimmed) || isTabularBlock(block)) {
        role = 'table_cell';
      } else if (
        /^glossary\s*:?\s*$/i.test(prevText) ||
        (trimmed.match(/[A-Z0-9]{2,}\s*=\s*[^;]{2,}/g) ?? []).length >= 3
      ) {
        role = 'glossary';
      } else if (
        (prevRole === 'heading1' || prevRole === 'heading2' || prevRole === 'heading') &&
        /^abstract\s*:?\s*$/i.test(prevText)
      ) {
        role = 'abstract';
      } else if (
        /^abstract\s*[:.]\s+\S+/i.test(trimmed) &&
        raw.pageNumber <= 2
      ) {
        role = 'abstract';
        seenFirstSection = true;
      } else if (!isProseOrHeading(trimmed)) {
        role = 'skip';
      }

      prevRole = role;
      prevBlock = block;
      prevText = trimmed;
      classified.push(applyTranslatableFlag(block, role));
    }

    // Merge consecutive page-1 title blocks when vertically adjacent
    const mergedIdMap = new Map<string, string>();
    const mergedBlocks: PageTextBlock[] = [];
    for (const block of classified) {
      const prev = mergedBlocks[mergedBlocks.length - 1];
      if (
        raw.pageNumber === 1 &&
        prev &&
        prev.role === 'title' &&
        block.role === 'title' &&
        block.rect.y - (prev.rect.y + prev.rect.h) <= Math.max(prev.fontSize, block.fontSize) * 1.5
      ) {
        prev.text = stitchSelectedText(`${prev.text}\n${block.text}`);
        const x1 = Math.min(prev.rect.x, block.rect.x);
        const y1 = Math.min(prev.rect.y, block.rect.y);
        const x2 = Math.max(prev.rect.x + prev.rect.w, block.rect.x + block.rect.w);
        const y2 = Math.max(prev.rect.y + prev.rect.h, block.rect.y + block.rect.h);
        prev.rect = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
        if (prev.lineRects && block.lineRects) {
          prev.lineRects = [...prev.lineRects, ...block.lineRects];
        }
        if (prev.sourceLines && block.sourceLines) {
          prev.sourceLines = [...prev.sourceLines, ...block.sourceLines];
        }
        mergedIdMap.set(block.id, prev.id);
        continue;
      }
      mergedBlocks.push(block);
    }

    // Enforce zero-overlap invariant on final classified blocks before indexing
    const resolvedBlocks = resolveOverlappingBlocks(mergedBlocks, mergedIdMap);

    // Re-index blocks cleanly after title merge & overlap resolution
    const oldIdToNewId = new Map<string, string>();
    const reindexed: PageTextBlock[] = resolvedBlocks.map((b, idx) => {
      const newId = `p${raw.pageNumber}-b${idx}`;
      oldIdToNewId.set(b.id, newId);
      return {
        ...b,
        id: newId,
        index: idx,
      };
    });

    const resolveMappedId = (id: string | undefined): string | undefined => {
      if (!id) return undefined;
      let cur = id;
      const seen = new Set<string>();
      while (mergedIdMap.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = mergedIdMap.get(cur)!;
      }
      return oldIdToNewId.get(cur);
    };

    const validIds = new Set(reindexed.map((b) => b.id));
    for (const block of reindexed) {
      if (block.continuationOfBlockId) {
        const mapped = resolveMappedId(block.continuationOfBlockId);
        if (mapped && mapped !== block.id && validIds.has(mapped)) {
          block.continuationOfBlockId = mapped;
        } else {
          delete block.continuationOfBlockId;
        }
      }
      if (block.continuedByBlockId) {
        const mapped = resolveMappedId(block.continuedByBlockId);
        if (mapped && mapped !== block.id && validIds.has(mapped)) {
          block.continuedByBlockId = mapped;
        } else {
          delete block.continuedByBlockId;
        }
      }
    }

    const remappedVisuals: PageVisualAnchor[] = visuals.map((v) => {
      if (!v.captionBlockId) return v;
      const mapped = resolveMappedId(v.captionBlockId);
      if (mapped && validIds.has(mapped)) {
        return { ...v, captionBlockId: mapped };
      }
      const { captionBlockId: _dropped, ...rest } = v;
      void _dropped;
      return rest;
    });

    const paragraphs = reindexed.map((b) => b.text);
    pages.push({
      pageNumber: raw.pageNumber,
      text: paragraphs.join('\n\n'),
      paragraphs,
      blocks: reindexed,
      visuals: remappedVisuals,
      blocksVersion: BLOCKS_VERSION,
      hasStructTree: draft.hasStructTree,
    });
  }

  // Phase 2D: References + Appendix resumption across document
  const refStart = findReferencesStart(pages, outline);
  if (refStart) {
    let inReferences = false;
    for (const page of pages) {
      const blocks = page.blocks ?? [];
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (!inReferences) {
          if (page.pageNumber === refStart.pageNumber && i === refStart.blockIndex) {
            inReferences = true;
          } else {
            continue;
          }
        }

        const trimmed = b.text.trim();
        // Resume translatable=true when entering Appendix / Supplementary section!
        const isAppendixHeading =
          !isReferenceEntryBlock(trimmed, page.pageNumber, pages.length) &&
          (b.role === 'appendix_heading' ||
            (APPENDIX_HEADING_RE.test(trimmed) && trimmed.length <= 100 && !/[.?!。！？]$/.test(trimmed)));

        if (isAppendixHeading) {
          inReferences = false;
          blocks[i] = applyTranslatableFlag(b, 'appendix_heading');
          continue;
        }

        if (b.role !== 'header_footer' && b.role !== 'formula' && b.role !== 'table_cell' && b.role !== 'figure_label') {
          blocks[i] = applyTranslatableFlag(b, 'reference');
        }
      }
    }
  }

  // Phase 2E: Cross-column / cross-page continuation linking
  recomputeContinuationLinks(pages, true);

  return pages;
}

export function recomputeContinuationLinks(pages: PageTextData[], preserveValidExisting = false): void {
  const byId = new Map<string, PageTextBlock>();
  for (const page of pages) {
    for (const b of page.blocks ?? []) {
      byId.set(b.id, b);
    }
  }

  // Prune invalid/dangling links (or clear all when doing a full post-audit recompute).
  for (const b of byId.values()) {
    if (!preserveValidExisting) {
      delete b.continuedByBlockId;
      delete b.continuationOfBlockId;
      continue;
    }
    if (b.continuedByBlockId && (!byId.has(b.continuedByBlockId) || b.continuedByBlockId === b.id)) {
      delete b.continuedByBlockId;
    }
    if (b.continuationOfBlockId && (!byId.has(b.continuationOfBlockId) || b.continuationOfBlockId === b.id)) {
      delete b.continuationOfBlockId;
    }
  }

  interface FlatRef {
    block: PageTextBlock;
    order: number;
  }
  const flatBlocks: FlatRef[] = [];
  let seq = 0;
  for (const page of pages) {
    for (const b of page.blocks ?? []) {
      flatBlocks.push({ block: b, order: seq++ });
    }
  }

  const bodyRefs = flatBlocks.filter((f) => f.block.role === 'body' && f.block.translatable !== false);
  for (let i = 0; i < bodyRefs.length - 1; i++) {
    const prevRef = bodyRefs[i];
    const nextRef = bodyRefs[i + 1];
    const prev = prevRef.block;
    const next = nextRef.block;

    if (next.pageNumber - prev.pageNumber > 1) continue;
    const prevText = prev.text.trim();
    const nextText = next.text.trim();
    if (!prevText || !nextText) continue;

    // Must NOT end with terminal punctuation
    if (/[.?!。！？:;]\s*$/.test(prevText)) continue;

    // Next must start with lowercase letter, continuation phrase, or prev ends with hyphenation
    const startsContinuation =
      /^[a-z]/.test(nextText) ||
      CONTINUATION_PHRASE_RE.test(nextText) ||
      /[A-Za-z]-\s*$/.test(prevText);
    if (!startsContinuation) continue;

    const acrossPage = next.pageNumber !== prev.pageNumber;
    const acrossColumn = prev.columnIndex !== next.columnIndex;
    const hasInterveningProtected = nextRef.order - prevRef.order > 1;
    if (!acrossPage && !acrossColumn && !hasInterveningProtected) continue;

    prev.continuedByBlockId = next.id;
    next.continuationOfBlockId = prev.id;
  }
}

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
    const idx = blocks.findIndex(
      (b) =>
        REFERENCES_HEADING_RE.test(b.text.trim()) ||
        /(?:^|\n)\s*(?:references|bibliography|参考文献)\s*(?:\[1\]|1\.)/i.test(b.text),
    );
    if (idx !== -1) return { pageNumber: page.pageNumber, blockIndex: idx };
  }

  for (const item of flattenOutline(outline)) {
    if (item.page && REFERENCES_HEADING_RE.test(item.title.trim())) {
      const targetPage = pagesText.find((p) => p.pageNumber === item.page);
      const blocks = targetPage?.blocks ?? [];
      const idx = blocks.findIndex(
        (b) => REFERENCES_HEADING_RE.test(b.text.trim()) || /^(?:\[1\]\s+|1\.\s+[A-Z])/.test(b.text.trim()),
      );
      return { pageNumber: item.page, blockIndex: idx !== -1 ? idx : 0 };
    }
  }

  // Pass 3 fallback: detect references section from >= 2 reference-like blocks in second half
  const minFallbackPage = Math.max(2, Math.ceil(pagesText.length * 0.45));
  for (const page of pagesText) {
    if (page.pageNumber < minFallbackPage) continue;
    const blocks = page.blocks ?? [];
    const refIndices: number[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.role === 'reference' || isReferenceEntryBlock(b.text.trim(), page.pageNumber, pagesText.length)) {
        refIndices.push(i);
      }
    }
    if (refIndices.length >= 2) {
      let startIdx = refIndices[0];
      for (let back = 1; back <= 2 && startIdx - back >= 0; back++) {
        const candidate = blocks[startIdx - back];
        if (REFERENCES_HEADING_RE.test(candidate.text.trim())) {
          startIdx = startIdx - back;
          break;
        }
      }
      return { pageNumber: page.pageNumber, blockIndex: startIdx };
    }
  }

  return null;
}

function isLegacyBlockTranslatable(block: PageTextBlock): boolean {
  if (block.role && PROTECTED_ROLES.has(block.role)) return false;
  return true;
}

export function getTranslatableBlocksForPage(
  pagesText: PageTextData[],
  outline: OutlineNode[],
  pageNumber: number,
): PageTextBlock[] {
  const pageData = pagesText.find((p) => p.pageNumber === pageNumber);
  const blocks = pageData?.blocks ?? [];
  if (!blocks.length) return [];

  // V2 layout blocks carry explicit translatable booleans (already respecting Appendix resumption).
  if (blocks.some((b) => typeof b.translatable === 'boolean')) {
    return blocks.filter((b) => b.translatable !== false);
  }

  // Legacy fallback for blocks without explicit translatable flag
  const refStart = findReferencesStart(pagesText, outline);
  if (!refStart) return blocks.filter(isLegacyBlockTranslatable);

  // Check if an Appendix heading resumed translatable content at or before this page
  let inRefs = false;
  const result: PageTextBlock[] = [];
  for (const page of pagesText) {
    if (page.pageNumber > pageNumber) break;
    const pBlocks = page.blocks ?? [];
    for (let i = 0; i < pBlocks.length; i++) {
      const b = pBlocks[i];
      if (!inRefs && page.pageNumber === refStart.pageNumber && i === refStart.blockIndex) {
        inRefs = true;
      }
      if (inRefs && (b.role === 'appendix_heading' || APPENDIX_HEADING_RE.test(b.text.trim()))) {
        inRefs = false;
      }
      if (page.pageNumber === pageNumber && !inRefs && isLegacyBlockTranslatable(b)) {
        result.push(b);
      }
    }
  }
  return result;
}
