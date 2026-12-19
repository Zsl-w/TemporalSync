import assert from 'node:assert/strict';
import test from 'node:test';
import type { BlogPostSummary } from '../src/lib/blogPosts';
import {
  assignMasonryVariants,
  distributeMasonryColumns,
  estimateCardWeight,
  type MasonryCardVariant,
} from '../src/lib/blogMasonry';

function makePost(overrides: Partial<BlogPostSummary> & { id: string }): BlogPostSummary {
  return {
    title: 'Sample Post Title',
    summary: 'Concise summary for layout testing.',
    tags: ['AI'],
    coverUrl: null,
    readTime: '1 min read',
    userId: 'author-1',
    userName: 'Author',
    createdAt: '2026-01-15T12:00:00Z',
    updatedAt: '2026-01-15T12:00:00Z',
    ...overrides,
  };
}

test('distributeMasonryColumns handles single column, empty input, and fewer items than columns', () => {
  assert.deepEqual(
    distributeMasonryColumns([1, 2, 3], 1, () => 100),
    [[1, 2, 3]],
  );
  assert.deepEqual(
    distributeMasonryColumns([1, 2, 3], 0, () => 100),
    [[1, 2, 3]],
  );
  assert.deepEqual(
    distributeMasonryColumns([], 3, () => 100),
    [[], [], []],
  );
  assert.deepEqual(
    distributeMasonryColumns(['a', 'b'], 3, () => 100),
    [['a'], ['b'], []],
  );
});

test('distributeMasonryColumns places top row chronologically left-to-right', () => {
  const items = [
    { id: 'p1', weight: 500 },
    { id: 'p2', weight: 300 },
    { id: 'p3', weight: 400 },
  ];
  const cols = distributeMasonryColumns(items, 3, (item) => item.weight);
  assert.deepEqual(
    cols.map((col) => col.map((item) => item.id)),
    [['p1'], ['p2'], ['p3']],
  );
});

test('distributeMasonryColumns balances uneven weights into the shortest column', () => {
  const items = [
    { id: 'p1', weight: 520 },
    { id: 'p2', weight: 315 },
    { id: 'p3', weight: 430 },
    { id: 'p4', weight: 265 }, // col 1 is shortest (315) -> col 1 becomes 580
    { id: 'p5', weight: 300 }, // col 2 is shortest (430) -> col 2 becomes 730
    { id: 'p6', weight: 200 }, // col 0 is shortest (520) -> col 0 becomes 720
  ];
  const cols = distributeMasonryColumns(items, 3, (item) => item.weight);
  assert.deepEqual(
    cols.map((col) => col.map((item) => item.id)),
    [
      ['p1', 'p6'],
      ['p2', 'p4'],
      ['p3', 'p5'],
    ],
  );

  const twoCols = distributeMasonryColumns(items.slice(0, 4), 2, (item) => item.weight);
  assert.deepEqual(
    twoCols.map((col) => col.map((item) => item.id)),
    [
      ['p1', 'p4'], // 520 + 265
      ['p2', 'p3'], // 315 + 430
    ],
  );
});

test('distributeMasonryColumns breaks weight ties to the leftmost column', () => {
  const items = [
    { id: 'p1', weight: 300 },
    { id: 'p2', weight: 300 },
    { id: 'p3', weight: 300 },
    { id: 'p4', weight: 300 },
    { id: 'p5', weight: 300 },
  ];
  const cols = distributeMasonryColumns(items, 3, (item) => item.weight);
  assert.deepEqual(
    cols.map((col) => col.map((item) => item.id)),
    [['p1', 'p4'], ['p2', 'p5'], ['p3']],
  );
});

test('assignMasonryVariants always assigns note to coverless posts', () => {
  const posts = [
    makePost({ id: 'coverless-1' }),
    makePost({ id: 'covered-1' }),
    makePost({ id: 'coverless-2' }),
    makePost({ id: 'coverless-3' }),
  ];
  const covers = [null, 'https://example.com/a.png', null, null];
  const variants = assignMasonryVariants(posts, covers);
  assert.equal(variants[0], 'note');
  assert.notEqual(variants[1], 'note');
  assert.equal(variants[2], 'note');
  assert.equal(variants[3], 'note');
});

test('assignMasonryVariants gives the first 3 covered posts 3 distinct variants', () => {
  const allCoveredPosts = Array.from({ length: 10 }, (_, idx) =>
    makePost({ id: `post-${idx}` }),
  );
  const allCovers = allCoveredPosts.map((_, idx) => `https://example.com/${idx}.png`);
  const allVariants = assignMasonryVariants(allCoveredPosts, allCovers);
  assert.equal(new Set(allVariants.slice(0, 3)).size, 3);

  const mixedPosts = [
    makePost({ id: 'same-a' }),
    makePost({ id: 'gap-note' }),
    makePost({ id: 'same-b' }),
    makePost({ id: 'same-c' }),
  ];
  const mixedCovers = ['https://example.com/1.png', null, 'https://example.com/2.png', 'https://example.com/3.png'];
  const mixedVariants = assignMasonryVariants(mixedPosts, mixedCovers);
  assert.equal(mixedVariants[1], 'note');
  assert.equal(new Set([mixedVariants[0], mixedVariants[2], mixedVariants[3]]).size, 3);
});

test('assignMasonryVariants prevents consecutive covered duplicates and is deterministic', () => {
  const posts = Array.from({ length: 16 }, (_, idx) =>
    makePost({ id: `article-slug-${idx * 7 + 3}` }),
  );
  const covers = posts.map((_, idx) => (idx % 5 === 4 ? null : `https://example.com/${idx}.png`));

  const firstRun = assignMasonryVariants(posts, covers);
  const secondRun = assignMasonryVariants(posts, covers);
  assert.deepEqual(firstRun, secondRun);

  let prevCovered: MasonryCardVariant | null = null;
  for (let i = 0; i < posts.length; i += 1) {
    if (!covers[i]) {
      assert.equal(firstRun[i], 'note');
      continue;
    }
    assert.notEqual(firstRun[i], 'note');
    assert.notEqual(firstRun[i], prevCovered, `covered variant repeated at index ${i}`);
    prevCovered = firstRun[i];
  }
});

test('assignMasonryVariants produces varied first variants across distinct post IDs', () => {
  const seeds = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda', 'mu'];
  const firstVariants = new Set(
    seeds.map((id) => assignMasonryVariants([makePost({ id })], ['https://example.com/cover.png'])[0]),
  );
  assert.ok(firstVariants.size >= 3, `expected >= 3 distinct first variants, got ${firstVariants.size}`);
});

test('estimateCardWeight maintains relative variant ordering and adjusts for text length', () => {
  const basePost = makePost({ id: 'w1', title: 'Short', summary: 'Brief.' });
  const feature = estimateCardWeight(basePost, 'feature', true);
  const editorial = estimateCardWeight(basePost, 'editorial', true);
  const showcase = estimateCardWeight(basePost, 'showcase', true);
  const compact = estimateCardWeight(basePost, 'compact', true);
  const note = estimateCardWeight(basePost, 'note', false);

  assert.ok(feature > editorial, `feature (${feature}) should exceed editorial (${editorial})`);
  assert.ok(editorial > showcase, `editorial (${editorial}) should exceed showcase (${showcase})`);
  assert.ok(showcase > compact, `showcase (${showcase}) should exceed compact (${compact})`);
  assert.ok(compact > note, `compact (${compact}) should exceed note (${note})`);

  // Coverless posts always use note base weight regardless of passed variant.
  assert.equal(estimateCardWeight(basePost, 'feature', false), note);

  const longPost = makePost({
    id: 'w2',
    title: 'A significantly longer editorial title exploring architecture and typography decisions',
    summary:
      'A much richer and more detailed summary describing the design tradeoffs, visual hierarchy, and layout algorithms in full editorial depth.',
  });
  assert.ok(estimateCardWeight(longPost, 'feature', true) > feature);
  assert.ok(estimateCardWeight(longPost, 'note', false) > note);
});
