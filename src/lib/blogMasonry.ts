import type { BlogPostSummary } from './blogPosts';

export type MasonryCardVariant = 'feature' | 'compact' | 'editorial' | 'showcase' | 'note';

type CoveredMasonryVariant = Exclude<MasonryCardVariant, 'note'>;

const COVERED_VARIANTS: readonly CoveredMasonryVariant[] = [
  'feature',
  'compact',
  'editorial',
  'showcase',
];

const VARIANT_BASE_WEIGHTS: Record<MasonryCardVariant, number> = {
  feature: 520,
  editorial: 450,
  showcase: 415,
  compact: 380,
  note: 270,
};

export interface MasonryPostItem {
  post: BlogPostSummary;
  coverUrl: string | null;
  readTime: string;
  variant: MasonryCardVariant;
  weight: number;
  index: number;
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function assignMasonryVariants(
  posts: readonly BlogPostSummary[],
  coverUrls: readonly (string | null)[],
): MasonryCardVariant[] {
  const variants: MasonryCardVariant[] = [];
  const topRowCoveredUsed = new Set<CoveredMasonryVariant>();
  let coveredCount = 0;
  let lastCoveredVariant: CoveredMasonryVariant | null = null;
  let secondLastCoveredVariant: CoveredMasonryVariant | null = null;
  let prevVariant: MasonryCardVariant | null = null;

  for (let i = 0; i < posts.length; i += 1) {
    const hasCover = Boolean(coverUrls[i]);
    if (!hasCover) {
      variants.push('note');
      prevVariant = 'note';
      continue;
    }

    const startIndex = hashString(posts[i].id) % COVERED_VARIANTS.length;
    const candidates: CoveredMasonryVariant[] = [];
    for (let offset = 0; offset < COVERED_VARIANTS.length; offset += 1) {
      candidates.push(COVERED_VARIANTS[(startIndex + offset) % COVERED_VARIANTS.length]);
    }

    let chosen: CoveredMasonryVariant;
    if (coveredCount < 3) {
      chosen =
        candidates.find((candidate) => !topRowCoveredUsed.has(candidate)) ?? candidates[0];
      topRowCoveredUsed.add(chosen);
    } else {
      chosen =
        candidates.find(
          (candidate) =>
            candidate !== prevVariant &&
            candidate !== lastCoveredVariant &&
            candidate !== secondLastCoveredVariant,
        ) ??
        candidates.find(
          (candidate) => candidate !== prevVariant && candidate !== lastCoveredVariant,
        ) ??
        candidates[0];
    }

    variants.push(chosen);
    secondLastCoveredVariant = lastCoveredVariant;
    lastCoveredVariant = chosen;
    prevVariant = chosen;
    coveredCount += 1;
  }

  return variants;
}

export function estimateCardWeight(
  post: BlogPostSummary,
  variant: MasonryCardVariant,
  hasCover: boolean,
): number {
  const effectiveVariant: MasonryCardVariant = hasCover ? variant : 'note';
  const titleBonus = Math.min(post.title.trim().length, 80) * 0.2;
  const summaryBonus = Math.min(post.summary.trim().length, 140) * 0.1;
  return Math.round(VARIANT_BASE_WEIGHTS[effectiveVariant] + titleBonus + summaryBonus);
}

export function distributeMasonryColumns<T>(
  items: readonly T[],
  columnCount: number,
  getWeight: (item: T, index: number) => number,
): T[][] {
  if (columnCount <= 1) {
    return [Array.from(items)];
  }

  const cols = Math.floor(columnCount);
  const columns: T[][] = Array.from({ length: cols }, () => []);
  const heights: number[] = Array.from({ length: cols }, () => 0);

  for (let i = 0; i < items.length; i += 1) {
    let targetColumn = i;
    if (i >= cols) {
      targetColumn = 0;
      for (let col = 1; col < cols; col += 1) {
        if (heights[col] < heights[targetColumn]) {
          targetColumn = col;
        }
      }
    }

    columns[targetColumn].push(items[i]);
    heights[targetColumn] += getWeight(items[i], i);
  }

  return columns;
}
