import { isCaptionText, resolveOverlappingBlocks } from './pdfLayout';
import {
  stitchSelectedText,
  type LayoutAuditBlockInput,
  type LayoutAuditResult,
} from '../../shared/reader-validation';
import type {
  BlockRole,
  NormalizedRect,
  PageTextBlock,
  PageTextData,
  ProtectReason,
} from '../pages/PaperReader/types';

const ALLOWED_ROLES = new Set<BlockRole>([
  'title',
  'heading',
  'heading1',
  'heading2',
  'heading3',
  'abstract',
  'body',
  'caption',
  'footnote',
  'appendix_heading',
  'glossary',
  'author',
  'header_footer',
  'formula',
  'table_cell',
  'figure_label',
  'reference',
  'skip',
]);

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

function applyRole(block: PageTextBlock, role: BlockRole): PageTextBlock {
  const isProtected = PROTECTED_ROLES.has(role);
  const protectReason = isProtected ? roleToProtectReason(role) : undefined;
  return {
    ...block,
    role,
    translatable: !isProtected,
    ...(protectReason ? { protectReason } : { protectReason: undefined }),
  };
}

function unionRects(rects: NormalizedRect[]): NormalizedRect {
  const x1 = Math.min(...rects.map((r) => r.x));
  const y1 = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w));
  const y2 = Math.max(...rects.map((r) => r.y + r.h));
  return {
    x: x1,
    y: y1,
    w: Math.max(0.004, x2 - x1),
    h: Math.max(0.003, y2 - y1),
  };
}

function parseRole(raw: string, fallback: BlockRole): BlockRole {
  const normalized = raw.trim().toLowerCase() as BlockRole;
  return ALLOWED_ROLES.has(normalized) ? normalized : fallback;
}

const MAX_AUDIT_PAYLOAD_BYTES = 80 * 1024;
const textEncoder = new TextEncoder();

function jsonByteLength(value: unknown): number {
  return textEncoder.encode(JSON.stringify(value)).byteLength;
}

export function buildLayoutAuditPayload(page: PageTextData): LayoutAuditBlockInput[] {
  const blocks = (page.blocks ?? []).filter((b) => b.role !== 'skip');
  const candidates: LayoutAuditBlockInput[] = blocks.slice(0, 80).map((b) => {
    const trimmed = b.text.trim();
    const head = trimmed.slice(0, 95);
    const tail = trimmed.length > 155 ? trimmed.slice(-50) : undefined;
    const includeLines =
      b.role === 'body' &&
      b.sourceLines &&
      b.sourceLines.length >= 2 &&
      b.sourceLines.length <= 6;

    return {
      id: b.id,
      x: Math.round(b.rect.x * 1000),
      y: Math.round(b.rect.y * 1000),
      w: Math.round(b.rect.w * 1000),
      h: Math.round(b.rect.h * 1000),
      ...(b.columnIndex !== undefined ? { col: b.columnIndex } : {}),
      fs: Math.max(1, Math.round(b.fontSize * 1000)),
      ...(b.fontWeight === 'bold' ? { bold: true } : {}),
      ...(b.fontStyle === 'italic' ? { italic: true } : {}),
      ...(b.inkHex ? { color: b.inkHex } : {}),
      role: b.role ?? 'body',
      head,
      ...(tail ? { tail } : {}),
      ...(includeLines ? { lines: b.sourceLines!.slice(0, 4).map((l) => l.slice(0, 120)) } : {}),
    };
  });

  if (jsonByteLength(candidates) <= MAX_AUDIT_PAYLOAD_BYTES) {
    return candidates;
  }

  // First trim optional line previews to preserve block coverage.
  const compact = candidates.map(({ lines: _lines, ...rest }) => {
    void _lines;
    return rest;
  });
  if (jsonByteLength(compact) <= MAX_AUDIT_PAYLOAD_BYTES) {
    return compact;
  }

  // Still over budget: accumulate blocks up to MAX_AUDIT_PAYLOAD_BYTES.
  const budgeted: LayoutAuditBlockInput[] = [];
  let usedBytes = 2; // '[]'
  for (const item of compact) {
    const entryBytes = jsonByteLength(item) + (budgeted.length > 0 ? 1 : 0);
    if (usedBytes + entryBytes > MAX_AUDIT_PAYLOAD_BYTES) break;
    budgeted.push(item);
    usedBytes += entryBytes;
  }
  return budgeted;
}

function hasVisualBetween(a: PageTextBlock, b: PageTextBlock, page: PageTextData): boolean {
  const visuals = page.visuals ?? [];
  if (!visuals.length) return false;
  const topY = a.rect.y + a.rect.h;
  const botY = b.rect.y;
  if (botY <= topY) return false;
  const minX = Math.min(a.rect.x, b.rect.x);
  const maxX = Math.max(a.rect.x + a.rect.w, b.rect.x + b.rect.w);
  return visuals.some((v) => {
    const hOv = Math.min(maxX, v.rect.x + v.rect.w) - Math.max(minX, v.rect.x);
    if (hOv <= 0.02) return false;
    const vMid = v.rect.y + v.rect.h / 2;
    return vMid >= topY - 0.004 && vMid <= botY + 0.004;
  });
}

function isInsideProtectedVisual(block: PageTextBlock, page: PageTextData): boolean {
  const visuals = page.visuals ?? [];
  const cx = block.rect.x + block.rect.w / 2;
  const cy = block.rect.y + block.rect.h / 2;
  return visuals.some(
    (v) =>
      (v.kind === 'table' || v.kind === 'formula') &&
      cx >= v.rect.x &&
      cx <= v.rect.x + v.rect.w &&
      cy >= v.rect.y &&
      cy <= v.rect.y + v.rect.h,
  );
}

export function applyLayoutAuditResult(page: PageTextData, audit: LayoutAuditResult): PageTextData {
  const original = page.blocks ?? [];
  if (!original.length) return { ...page, aiAudited: true };

  // Step A: Splits (requires matching sourceLines & lineRects)
  const splitMap = new Map(audit.splits.map((s) => [s.id, s]));
  let working: PageTextBlock[] = [];

  for (const block of original) {
    const spec = splitMap.get(block.id);
    const isProtected = Boolean(block.role && PROTECTED_ROLES.has(block.role));
    if (
      spec &&
      !isProtected &&
      block.sourceLines &&
      block.lineRects &&
      block.sourceLines.length === block.lineRects.length &&
      spec.afterLine >= 1 &&
      spec.afterLine < block.sourceLines.length
    ) {
      const k = spec.afterLine;
      const linesA = block.sourceLines.slice(0, k);
      const rectsA = block.lineRects.slice(0, k);
      const linesB = block.sourceLines.slice(k);
      const rectsB = block.lineRects.slice(k);
      const roleA = parseRole(spec.roles[0], block.role ?? 'heading2');
      const roleB = parseRole(spec.roles[1], block.role ?? 'body');

      const partA = applyRole(
        {
          ...block,
          id: `${block.id}a`,
          text: stitchSelectedText(linesA.join('\n')),
          sourceLines: linesA,
          lineRects: rectsA,
          rect: unionRects(rectsA),
          layoutSource: 'ai-audited',
        },
        roleA,
      );
      const partB = applyRole(
        {
          ...block,
          id: `${block.id}b`,
          text: stitchSelectedText(linesB.join('\n')),
          sourceLines: linesB,
          lineRects: rectsB,
          rect: unionRects(rectsB),
          layoutSource: 'ai-audited',
        },
        roleB,
      );
      working.push(partA, partB);
    } else {
      working.push({ ...block });
    }
  }

  // Step B: Safe Merges (same column or both wide, gap <= 0.065, no visual anchor between)
  const mergedIdMap = new Map<string, string>();
  const consumedIds = new Set<string>();
  const byId = new Map(working.map((b) => [b.id, b]));
  const mergeOutput = new Map<string, PageTextBlock>();

  for (const groupIds of audit.merges) {
    const members = groupIds
      .filter((id) => !consumedIds.has(id))
      .map((id) => byId.get(id))
      .filter((b): b is PageTextBlock => Boolean(b));
    if (members.length < 2) continue;

    const hasProtected = members.some((b) => b.translatable === false || (b.role && PROTECTED_ROLES.has(b.role)));
    const hasTranslatable = members.some((b) => b.translatable !== false && !(b.role && PROTECTED_ROLES.has(b.role)));
    if (hasProtected && hasTranslatable) continue;

    members.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

    let safe = true;
    for (let i = 1; i < members.length; i++) {
      const prev = members[i - 1];
      const cur = members[i];
      const sameCol =
        prev.columnIndex === cur.columnIndex ||
        (prev.rect.w >= 0.55 && cur.rect.w >= 0.55);
      const gap = cur.rect.y - (prev.rect.y + prev.rect.h);
      if (!sameCol || gap > 0.065 || gap < -0.025 || hasVisualBetween(prev, cur, page)) {
        safe = false;
        break;
      }
    }
    if (!safe) continue;

    const first = members[0];
    const combinedLines = members.flatMap((m) => m.sourceLines ?? [m.text]);
    const combinedLineRects = members.flatMap((m) => m.lineRects ?? [m.rect]);
    const merged: PageTextBlock = {
      ...first,
      text: stitchSelectedText(members.map((m) => m.text).join('\n')),
      sourceLines: combinedLines,
      lineRects: combinedLineRects,
      rect: unionRects(members.map((m) => m.rect)),
      layoutSource: 'ai-audited',
    };
    mergeOutput.set(first.id, merged);
    for (let i = 1; i < members.length; i++) {
      mergedIdMap.set(members[i].id, first.id);
      consumedIds.add(members[i].id);
    }
  }

  working = working
    .filter((b) => !consumedIds.has(b.id))
    .map((b) => mergeOutput.get(b.id) ?? b);

  // Step C: Role refinements (never demote protected roles back to translatable body/heading)
  working = working.map((b) => {
    const requested = audit.roles[b.id];
    if (!requested) return b;
    const nextRole = parseRole(requested, b.role ?? 'body');
    const currentIsProtected = Boolean(b.role && PROTECTED_ROLES.has(b.role));
    if (currentIsProtected && !PROTECTED_ROLES.has(nextRole)) {
      const allowCaptionRecovery =
        (b.role === 'figure_label' || b.role === 'table_cell') &&
        nextRole === 'caption' &&
        isCaptionText(b.text.trim()) &&
        !isInsideProtectedVisual(b, page);
      if (!allowCaptionRecovery) {
        return b;
      }
    }
    return {
      ...applyRole(b, nextRole),
      layoutSource: 'ai-audited',
    };
  });

  // Step D: Reading order reorder (never drop any block!)
  if (audit.order.length > 0) {
    const workingById = new Map(working.map((b) => [b.id, b]));
    const ordered: PageTextBlock[] = [];
    const seen = new Set<string>();
    for (const id of audit.order) {
      const item = workingById.get(id);
      if (item && !seen.has(item.id)) {
        ordered.push(item);
        seen.add(item.id);
      }
    }
    for (const item of working) {
      if (!seen.has(item.id)) ordered.push(item);
    }
    working = ordered;
  }

  // Re-index cleanly and enforce zero-overlap invariant
  const resolved = resolveOverlappingBlocks(working, mergedIdMap);
  const oldIdToNewId = new Map<string, string>();
  const reindexed = resolved.map((b, idx) => {
    const newId = `p${page.pageNumber}-b${idx}`;
    oldIdToNewId.set(b.id, newId);
    return {
      ...b,
      id: newId,
      index: idx,
      layoutSource: b.layoutSource ?? 'ai-audited',
    };
  });

  // Remap visuals[].captionBlockId after splits/merges/overlap-resolution/re-indexing.
  const validIds = new Set(reindexed.map((b) => b.id));
  const originalById = new Map(original.map((b) => [b.id, b]));
  const remappedVisuals = (page.visuals ?? []).map((v) => {
    if (!v.captionBlockId) return v;
    let mapped = v.captionBlockId;
    const seen = new Set<string>();
    while (mergedIdMap.has(mapped) && !seen.has(mapped)) {
      seen.add(mapped);
      mapped = mergedIdMap.get(mapped)!;
    }
    const directNew = oldIdToNewId.get(mapped) ?? oldIdToNewId.get(`${mapped}a`);
    if (directNew && validIds.has(directNew)) {
      return { ...v, captionBlockId: directNew };
    }
    // Fallback: match by original caption text prefix or closest caption block.
    const oldCap = originalById.get(v.captionBlockId);
    if (oldCap) {
      const capHead = oldCap.text.trim().slice(0, 40);
      const match = reindexed.find(
        (b) => b.role === 'caption' && capHead.length >= 4 && b.text.trim().includes(capHead),
      );
      if (match) return { ...v, captionBlockId: match.id };
    }
    const { captionBlockId: _dropped, ...rest } = v;
    void _dropped;
    return rest;
  });

  const paragraphs = reindexed.map((b) => b.text);

  return {
    ...page,
    blocks: reindexed,
    visuals: remappedVisuals,
    paragraphs,
    text: paragraphs.join('\n\n'),
    aiAudited: true,
  };
}
