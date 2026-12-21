import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseLayoutAuditJson,
  parseReaderAiInput,
} from '../shared/reader-validation';
import { runReaderAi } from '../shared/reader-server';
import {
  applyLayoutAuditResult,
  buildLayoutAuditPayload,
} from '../src/lib/layoutAudit';
import { exportBilingualMarkdown } from '../src/lib/bilingualExport';
import { runResilientTranslationQueue } from '../src/lib/translationQueue';
import { hashSourceText } from '../shared/text-protection';
import { detectVisualAnchorsFromPrimitives } from '../src/lib/pdfVisuals';
import type { BlockTranslationEntry } from '../src/pages/PaperReader/types';
import type {
  PageGraphicPrimitives,
  PdfStructNode,
  RawPageExtract,
  RichViewportSpan,
} from '../src/lib/pdfExtract';
import {
  BLOCKS_VERSION,
  buildDocumentLayout,
  buildDocumentStyleProfile,
  findReferencesStart,
  isCaptionText,
  isReferenceEntryBlock,
  resolveOverlappingBlocks,
} from '../src/lib/pdfLayout';
import { extractBlocksFromStructTree } from '../src/lib/pdfStructLayout';
import { computeCollisionFreeBounds } from '../src/pages/PaperReader/components/MirrorPageSheet';
import type { PageTextBlock, PageTextData, PageVisualAnchor } from '../src/pages/PaperReader/types';

const PAGE_W = 595;
const PAGE_H = 842;

function emptyPrimitives(): PageGraphicPrimitives {
  return { imageRects: [], hRules: [], vRules: [], shadedBoxes: [] };
}

function mkSpan(
  str: string,
  left: number,
  right: number,
  top: number,
  fontHeight = 10,
  opts: Partial<RichViewportSpan> = {},
): RichViewportSpan {
  return {
    str,
    left,
    right,
    top,
    bottom: top + fontHeight,
    fontHeight,
    fontName: opts.fontName ?? 'Times-Roman',
    fontFamily: opts.fontFamily ?? 'serif',
    isBold: opts.isBold ?? false,
    isItalic: opts.isItalic ?? false,
    isMathFont: opts.isMathFont ?? false,
    isMonoFont: opts.isMonoFont ?? false,
    rotationDeg: opts.rotationDeg ?? 0,
    ...(opts.mcid ? { mcid: opts.mcid } : {}),
    ...(opts.isArtifact ? { isArtifact: true } : {}),
    ...(opts.streamOrder !== undefined ? { streamOrder: opts.streamOrder } : {}),
    ...(opts.fillRgb ? { fillRgb: opts.fillRgb } : {}),
  };
}

function mkPage(
  pageNumber: number,
  spans: RichViewportSpan[],
  primitives: PageGraphicPrimitives = emptyPrimitives(),
  structTree?: PdfStructNode | null,
): RawPageExtract {
  return { pageNumber, width: PAGE_W, height: PAGE_H, spans, primitives, structTree };
}

test('Layer 1 StructTree extracts native Title, H1, P with subscript, cross-column P split, Figure+Caption, Table, and skips Artifact', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Running Journal Header', 42, 220, 22, 8, { mcid: 'mc-art', isArtifact: true, streamOrder: 0 }),
    mkSpan('Conventional MRI-Based Disconnection', 42, 520, 62, 18, { mcid: 'mc-title', isBold: true, streamOrder: 1 }),
    mkSpan('Methods', 42, 110, 108, 11, { mcid: 'mc-h1', isBold: true, fillRgb: [10, 110, 68], streamOrder: 2 }),
    // P1 spans bottom of left column to top of right column
    mkSpan('Morphometric similarity was disrupted (', 42, 240, 680, 9.5, { mcid: 'mc-p1', streamOrder: 3 }),
    mkSpan('p', 241, 247, 680, 9.5, { mcid: 'mc-p1', isItalic: true, streamOrder: 4 }),
    mkSpan('FWE', 248, 260, 684, 6.2, { mcid: 'mc-p1', streamOrder: 5 }),
    mkSpan('< 0.01) at baseline', 261, 285, 680, 9.5, { mcid: 'mc-p1', streamOrder: 6 }),
    mkSpan('and progressed longitudinally during follow-up.', 312, 540, 108, 9.5, { mcid: 'mc-p1', streamOrder: 7 }),
    // Figure with nested Caption
    mkSpan('Panel A   Panel B', 312, 460, 220, 8, { mcid: 'mc-fig', streamOrder: 8 }),
    mkSpan('Figure 1. Structural disconnection map.', 312, 520, 310, 8.5, { mcid: 'mc-cap', streamOrder: 9 }),
    // Table
    mkSpan('Age  37.2 ± 10.6   n = 461', 312, 520, 380, 8.5, { mcid: 'mc-tbl', streamOrder: 10 }),
  ];

  const structTree: PdfStructNode = {
    role: 'Document',
    children: [
      { role: 'Artifact', children: [{ type: 'content', id: 'mc-art' }] },
      { role: 'Title', children: [{ type: 'content', id: 'mc-title' }] },
      { role: 'H1', children: [{ type: 'content', id: 'mc-h1' }] },
      { role: 'P', children: [{ type: 'content', id: 'mc-p1' }] },
      {
        role: 'Figure',
        children: [
          { type: 'content', id: 'mc-fig' },
          { role: 'Caption', children: [{ type: 'content', id: 'mc-cap' }] },
        ],
      },
      { role: 'Table', children: [{ type: 'content', id: 'mc-tbl' }] },
    ],
  };

  const raw = mkPage(1, spans, emptyPrimitives(), structTree);
  const res = extractBlocksFromStructTree(raw);
  assert.ok(res, 'Expected valid StructTree extraction');
  assert.equal(res.coverageRatio, 1);

  assert.equal(res.blocks.find((b) => b.text.includes('Running Journal Header')), undefined, 'Artifact must be skipped');
  const title = res.blocks.find((b) => b.role === 'title');
  assert.ok(title && title.text.includes('Conventional MRI-Based'));
  assert.equal(title.layoutSource, 'struct-tree');

  const h1 = res.blocks.find((b) => b.role === 'heading1');
  assert.equal(h1?.text, 'Methods');
  assert.equal(h1?.inkHex, '#0a6e44');

  const pChunks = res.blocks.filter((b) => b.role === 'body');
  assert.equal(pChunks.length, 2, 'Cross-column <P> must split into two spatial blocks');
  assert.ok(pChunks[0].text.includes('p_{FWE}'), `Expected subscript preserved: ${pChunks[0].text}`);
  assert.equal(pChunks[0].continuedByBlockId, pChunks[1].id);
  assert.equal(pChunks[1].continuationOfBlockId, pChunks[0].id);
  assert.equal(pChunks[0].lineRects?.length, 1);

  const figLabel = res.blocks.find((b) => b.role === 'figure_label');
  assert.equal(figLabel?.translatable, false);
  const caption = res.blocks.find((b) => b.role === 'caption');
  assert.equal(caption?.translatable, true);
  const tbl = res.blocks.find((b) => b.role === 'table_cell');
  assert.equal(tbl?.translatable, false);

  const pages = buildDocumentLayout([raw], []);
  assert.equal(pages[0].hasStructTree, true);
  assert.equal(pages[0].blocksVersion, BLOCKS_VERSION);
});

test('Layer 1 StructTree rejects degenerate whole-page <P> and falls back to Layer 2', () => {
  const longText = 'This is a continuous academic sentence about neuroimaging findings. '.repeat(40);
  const spans = Array.from({ length: 42 }, (_, i) =>
    mkSpan(longText.slice(0, 62), 42, 540, 60 + i * 16, 9.5, { mcid: 'mc-all', streamOrder: i }),
  );
  const tree: PdfStructNode = {
    role: 'Document',
    children: [{ role: 'P', children: [{ type: 'content', id: 'mc-all' }] }],
  };
  assert.equal(extractBlocksFromStructTree(mkPage(1, spans, emptyPrimitives(), tree)), null);
});

test('Layer 2 Style Profiler + Band-First separates same-size colored headings and sans-serif subheadings from body', () => {
  const spans: RichViewportSpan[] = [
    // Full-width Glossary heading + body
    mkSpan('Glossary', 42, 102, 70, 10, { fontName: 'OpenSans-Regular', fillRgb: [10, 110, 68] }),
    mkSpan('BPF = brain parenchymal fraction; CDP = confirmed disability progression; DMN = default mode network; EDSS = Expanded Disability;', 42, 545, 92, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('FLAIR = fluid-attenuated inversion recovery; FWE = family-wise error; GM = gray matter; HC = healthy control; WM = white matter.', 42, 545, 106, 9.5, { fontName: 'Times-Roman' }),
    // Two-column band below with same-size colored heading and sans-serif subheading
    mkSpan('Clinical Correlates', 42, 150, 160, 9.5, { fontName: 'Times-Roman', fillRgb: [10, 110, 68] }),
    mkSpan('Background and Objectives', 42, 185, 178, 9.5, { fontName: 'Helvetica' }),
    mkSpan('We evaluated how disconnection relates to', 42, 280, 194, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('disability and cognition in a large cohort.', 42, 280, 208, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('All patients underwent standardized 3T MRI', 42, 280, 222, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('sequences across routine clinical visits.', 42, 280, 236, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('Right column summary explains that cortical', 312, 545, 160, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('hub disruption predicts long-term disability', 312, 545, 174, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('progression independent of lesion volume.', 312, 545, 188, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('Additional analyses confirmed robustness.', 312, 545, 202, 9.5, { fontName: 'Times-Roman' }),
  ];

  const profile = buildDocumentStyleProfile([{ spans }]);
  assert.equal(profile.bodyFontName, 'Times-Roman');
  assert.equal(profile.bodyColorBucket, 'dark');

  const pages = buildDocumentLayout([mkPage(1, spans)], []);
  assert.equal(pages[0].hasStructTree, false);
  const blocks = pages[0].blocks ?? [];

  const greenHeading = blocks.find((b) => b.text === 'Clinical Correlates');
  assert.ok(greenHeading, 'Colored same-size heading must stay separate from body');
  assert.ok(greenHeading.role?.startsWith('heading'), `Expected heading role, got ${greenHeading.role}`);
  assert.equal(greenHeading.inkHex, '#0a6e44');

  const sansSub = blocks.find((b) => b.text === 'Background and Objectives');
  assert.ok(sansSub, 'Sans-serif same-size subheading must stay separate from body');

  const leftBody = blocks.find((b) => b.text.includes('We evaluated how disconnection'));
  assert.ok(leftBody, 'Left column body must exist');
  assert.ok(!leftBody.text.includes('Background and Objectives'));
  assert.equal(leftBody.lineRects?.length, 4);
  assert.equal(leftBody.sourceLines?.length, 4);

  const rightBody = blocks.find((b) => b.text.includes('Right column summary'));
  assert.ok(rightBody);
  assert.ok(blocks.indexOf(leftBody) < blocks.indexOf(rightBody), 'Left column must precede right column in reading order');
});

test('Layer 3 layout_audit validates input, parses JSON via runReaderAi, and applies safe splits/merges/roles/order', async () => {
  const input = parseReaderAiInput({
    mode: 'layout_audit',
    paperTitle: 'Test Paper',
    pageNumber: 1,
    auditBlocks: [
      { id: 'p1-b0', x: 70, y: 100, w: 400, h: 40, fs: 12, role: 'body', head: 'Results We studied 461 pwMS.', lines: ['Results', 'We studied 461 pwMS.'] },
      { id: 'p1-b1', x: 70, y: 160, w: 400, h: 20, fs: 12, role: 'body', head: 'First part of paragraph' },
      { id: 'p1-b2', x: 70, y: 185, w: 400, h: 20, fs: 12, role: 'body', head: 'second part of paragraph.' },
    ],
  });
  assert.equal(input.mode, 'layout_audit');

  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              splits: [{ id: 'p1-b0', afterLine: 1, roles: ['heading2', 'body'] }],
              merges: [['p1-b1', 'p1-b2']],
              roles: {},
              order: [],
            }),
          },
        }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const apiRes = await runReaderAi(
    { mode: 'layout_audit', paperTitle: 'Test Paper', pageNumber: 1, auditBlocks: input.auditBlocks },
    'test-key',
    'deepseek-chat',
    mockFetch as unknown as typeof fetch,
  );
  const audit = apiRes.audit as ReturnType<typeof parseLayoutAuditJson>;
  assert.equal(audit.splits.length, 1);
  assert.equal(audit.merges.length, 1);

  const page: PageTextData = {
    pageNumber: 1,
    text: '',
    paragraphs: [],
    hasStructTree: false,
    visuals: [
      { id: 'p1-v0', pageNumber: 1, kind: 'figure', rect: { x: 0.1, y: 0.50, w: 0.8, h: 0.18 }, label: 'Figure 1' },
    ],
    blocks: [
      {
        id: 'p1-b0',
        pageNumber: 1,
        index: 0,
        text: 'Results We studied 461 pwMS.',
        sourceLines: ['Results', 'We studied 461 pwMS.'],
        lineRects: [
          { x: 0.08, y: 0.10, w: 0.10, h: 0.02 },
          { x: 0.08, y: 0.13, w: 0.60, h: 0.02 },
        ],
        rect: { x: 0.08, y: 0.10, w: 0.60, h: 0.05 },
        fontSize: 0.012,
        role: 'body',
        translatable: true,
        columnIndex: 0,
      },
      {
        id: 'p1-b1',
        pageNumber: 1,
        index: 1,
        text: 'First part of sentence',
        rect: { x: 0.08, y: 0.20, w: 0.40, h: 0.03 },
        fontSize: 0.012,
        role: 'body',
        translatable: true,
        columnIndex: 0,
      },
      {
        id: 'p1-b2',
        pageNumber: 1,
        index: 2,
        text: 'second part of sentence.',
        rect: { x: 0.08, y: 0.24, w: 0.40, h: 0.03 },
        fontSize: 0.012,
        role: 'body',
        translatable: true,
        columnIndex: 0,
      },
      // Blocks separated by Figure 1 — merge MUST be rejected!
      {
        id: 'p1-b3',
        pageNumber: 1,
        index: 3,
        text: 'Above figure text',
        rect: { x: 0.08, y: 0.44, w: 0.40, h: 0.03 },
        fontSize: 0.012,
        role: 'body',
        translatable: true,
        columnIndex: 0,
      },
      {
        id: 'p1-b4',
        pageNumber: 1,
        index: 4,
        text: 'Below figure text',
        rect: { x: 0.08, y: 0.72, w: 0.40, h: 0.03 },
        fontSize: 0.012,
        role: 'body',
        translatable: true,
        columnIndex: 0,
      },
    ],
  };

  const payload = buildLayoutAuditPayload(page);
  assert.deepEqual(payload[0].lines, ['Results', 'We studied 461 pwMS.']);

  const updated = applyLayoutAuditResult(page, {
    splits: [{ id: 'p1-b0', afterLine: 1, roles: ['heading2', 'body'] }],
    merges: [['p1-b1', 'p1-b2'], ['p1-b3', 'p1-b4']],
    roles: { 'p1-b4': 'caption' },
    // Partial order list must NOT drop unmentioned blocks!
    order: ['p1-b0a', 'p1-b0b'],
  });

  assert.equal(updated.aiAudited, true);
  const blocks = updated.blocks ?? [];
  assert.equal(blocks[0].text, 'Results');
  assert.equal(blocks[0].role, 'heading2');
  assert.equal(blocks[0].lineRects?.length, 1);
  assert.equal(blocks[1].text, 'We studied 461 pwMS.');
  assert.equal(blocks[1].role, 'body');
  assert.ok(blocks.some((b) => b.text === 'First part of sentence second part of sentence.'));
  assert.ok(blocks.some((b) => b.text === 'Above figure text'), 'Unsafe merge across figure must be rejected');
  assert.ok(blocks.some((b) => b.text === 'Below figure text' && b.role === 'caption'), 'Role update must apply & no block dropped');
  assert.equal(blocks.length, 5);
});

test('Layer 4 computeCollisionFreeBounds borrows open gap below block without overlapping lower blocks or visuals', () => {
  const blocks: PageTextBlock[] = [
    {
      id: 'b0', pageNumber: 1, index: 0, text: 'Top', rect: { x: 0.08, y: 0.10, w: 0.40, h: 0.08 }, fontSize: 0.012, role: 'body',
    },
    {
      id: 'b1', pageNumber: 1, index: 1, text: 'Bottom', rect: { x: 0.08, y: 0.28, w: 0.40, h: 0.10 }, fontSize: 0.012, role: 'body',
    },
    {
      id: 'b2', pageNumber: 1, index: 2, text: 'Right col', rect: { x: 0.54, y: 0.12, w: 0.38, h: 0.30 }, fontSize: 0.012, role: 'body',
    },
  ];
  const visuals: PageVisualAnchor[] = [
    { id: 'v0', pageNumber: 1, kind: 'figure', rect: { x: 0.54, y: 0.50, w: 0.38, h: 0.20 }, label: 'Figure 1' },
  ];
  const bounds = computeCollisionFreeBounds(blocks, visuals);
  assert.ok(Math.abs((bounds.get('b0') ?? 0) - 0.18) < 0.001, 'b0 should borrow whitespace down to b1.y=0.28');
  assert.ok(Math.abs((bounds.get('b2') ?? 0) - (0.496 - 0.12)) < 0.001, 'b2 should stop 0.004 above Figure 1');
});

test('resolveOverlappingBlocks merges nested fragments and trims minor padding overlaps', () => {
  const nested: PageTextBlock[] = [
    {
      id: 'p1-b0',
      pageNumber: 1,
      index: 0,
      text: 'Outer sentence line one and line two.',
      sourceLines: ['Outer sentence line one', 'and line two.'],
      lineRects: [
        { x: 0.08, y: 0.10, w: 0.40, h: 0.02 },
        { x: 0.08, y: 0.14, w: 0.40, h: 0.02 },
      ],
      rect: { x: 0.08, y: 0.10, w: 0.40, h: 0.06 },
      fontSize: 0.012,
      role: 'body',
      translatable: true,
    },
    {
      id: 'p1-b1',
      pageNumber: 1,
      index: 1,
      text: 'Nested fragment.',
      sourceLines: ['Nested fragment.'],
      lineRects: [{ x: 0.10, y: 0.12, w: 0.20, h: 0.02 }],
      rect: { x: 0.10, y: 0.12, w: 0.20, h: 0.02 },
      fontSize: 0.012,
      role: 'body',
      translatable: true,
    },
    // Minor vertical padding overlap with stacked block below
    {
      id: 'p1-b2',
      pageNumber: 1,
      index: 2,
      text: 'Next stacked paragraph.',
      sourceLines: ['Next stacked paragraph.'],
      lineRects: [{ x: 0.08, y: 0.155, w: 0.40, h: 0.04 }],
      rect: { x: 0.08, y: 0.155, w: 0.40, h: 0.04 },
      fontSize: 0.012,
      role: 'body',
      translatable: true,
    },
  ];
  const resolved = resolveOverlappingBlocks(nested);
  assert.equal(resolved.length, 2, 'Nested fragment must merge while stacked block trims cleanly');
  assert.ok(resolved[0].text.includes('Nested fragment.'));
  assert.ok(
    resolved[0].rect.y + resolved[0].rect.h <= resolved[1].rect.y + 1e-6,
    'Stacked blocks must have zero vertical overlap after trimming',
  );
});

test('cross-column Funding label stays attached to its left-column line instead of jumping into right column', () => {
  const spans: RichViewportSpan[] = [
    // Left column small-font Funding: + body line (gap = 1.5px)
    mkSpan('Funding:', 36, 63.1, 114.6, 8, { fontName: 'g_d0_f5' }),
    mkSpan('Our manuscript was jointly funded by the', 64.6, 186.2, 114.6, 8, { fontName: 'g_d0_f6' }),
    mkSpan('Provincial Department of Education Grant', 36, 178, 125.6, 8, { fontName: 'g_d0_f6' }),
    // Right column larger font 10pt overlapping vertically
    mkSpan('In 2018, the World Health Organization conducted a summary analysis of physical activity.', 200, 564, 108, 10, { fontName: 'g_d0_f2' }),
    mkSpan('Children and adolescents in 146 countries were evaluated using standardized metrics.', 200, 558, 121, 10, { fontName: 'g_d0_f2' }),
  ];
  const pages = buildDocumentLayout([mkPage(2, spans)], []);
  const blocks = pages[0].blocks ?? [];
  const funding = blocks.find((b) => b.text.includes('Funding:'));
  assert.ok(funding, 'Funding block must exist');
  assert.ok(funding.text.includes('Our manuscript was jointly funded'), `Funding must stay attached to its line: ${funding.text}`);
});

test('superscript citation sentence ends break paragraphs via fit-test and standalone headings stay separate', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Methods', 42, 95, 60, 12, { isBold: true }),
    mkSpan('Protocol', 42, 98, 76, 12, { isBold: true }),
    // Paragraph 1 ending with short line + superscript citation
    mkSpan('Multiple sclerosis is a chronic neuroinflammatory disease of the central nervous system.', 42, 280, 102, 9.5),
    mkSpan('They only partially explain clinical heterogeneity in people with MS (pwMS).', 42, 220, 116, 9.5),
    mkSpan('2', 221, 225, 114, 6),
    // Paragraph 2 starts right after (next word "Although" fits easily on previous line!)
    mkSpan('Although advanced MRI sequences provide useful insights into brain network disruption,', 42, 280, 130, 9.5),
    mkSpan('they are not commonly acquired in routine clinical care across hospitals.', 42, 275, 144, 9.5),
    // Second column for normal layout
    mkSpan('Right column summary text providing sufficient body content for comparison.', 312, 545, 102, 9.5),
    mkSpan('Additional right column line confirming consistent column separation.', 312, 545, 116, 9.5),
  ];
  const pages = buildDocumentLayout([mkPage(1, spans)], []);
  const blocks = pages[0].blocks ?? [];
  assert.ok(blocks.some((b) => b.text === 'Methods'), 'Methods heading must stay standalone');
  assert.ok(blocks.some((b) => b.text === 'Protocol'), 'Protocol heading must stay standalone');
  const p1 = blocks.find((b) => b.text.includes('Multiple sclerosis is a chronic'));
  const p2 = blocks.find((b) => b.text.includes('Although advanced MRI sequences'));
  assert.ok(p1 && p2, 'Expected two separate paragraphs');
  assert.notEqual(p1.id, p2.id, 'Paragraph ending with (pwMS).^{2} must break before next paragraph');
});

test('red attribution banner above page-1 title stays one block and does not disable author protection', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Provided proper attribution is provided, Google hereby grants permission to', 120, 480, 62, 9.5, { fillRgb: [165, 32, 32] }),
    mkSpan('reproduce the tables and figures in this paper solely for use in journalistic or', 120, 480, 74, 9.5, { fillRgb: [165, 32, 32] }),
    mkSpan('scholarly works.', 250, 340, 86, 9.5, { fillRgb: [165, 32, 32] }),
    mkSpan('Attention Is All You Need', 190, 405, 130, 18, { isBold: true }),
    mkSpan('Ashish Vaswani*', 120, 210, 175, 9.5, { isBold: true }),
    mkSpan('Noam Shazeer*', 250, 340, 175, 9.5, { isBold: true }),
    mkSpan('Niki Parmar*', 380, 460, 175, 9.5, { isBold: true }),
    mkSpan('Abstract', 270, 325, 225, 12, { isBold: true }),
    mkSpan('The dominant sequence transduction models are based on complex recurrent or convolutional neural networks.', 90, 505, 245, 9.5),
  ];
  const pages = buildDocumentLayout([mkPage(1, spans)], []);
  const blocks = pages[0].blocks ?? [];
  const banner = blocks.find((b) => b.text.includes('Provided proper attribution'));
  assert.ok(banner && banner.text.includes('scholarly works.'), `Red banner must stay merged as one block: ${banner?.text}`);
  assert.equal(banner.role, 'body');
  const authors = blocks.find((b) => b.text.includes('Ashish Vaswani'));
  assert.ok(authors, 'Author row must exist');
  assert.equal(authors.role, 'author');
  assert.equal(authors.translatable, false);
});

test('Neurology-style numbered references are protected as reference even when split or without heading', () => {
  const ref1 = '4. Schoonheim MM, Broeders TAA, Geurts JJG. The network collapse in multiple';
  const ref1Tail = 'sclerosis: an overview of novel concepts to address disease dynamics. Neuroimage Clin. 2022;35:103108. doi:10.1016/j.nicl.2022.103108';
  const ref2 = '5. Kuhlmann T, Ludwin S, Prat A, Antel J, Bruck W, Lassmann H. An updated histological classification system for multiple sclerosis lesions. Acta Neuropathol. 2017;133(1):13-24. doi:10.1007/s00401-016-1653-y';
  const ref3 = '6. Calabrese M, Magliozzi R, Ciccarelli O, Geurts JJG, Reynolds R, Martin R. Exploring the origins of grey matter damage in multiple sclerosis. Nat Rev Neurosci. 2015;16(3):147-158. doi:10.1038/nrn3900';
  const ref4 = '7. Pontillo G, Cepas MB, Broeders TAA, Koubiyr I, Schoonheim MM. Network analysis in multiple sclerosis and related disorders. Neuroimage Clin N Am. 2024;34(3):375-384. doi:10.1016/j.nic.2024.03.008';

  assert.equal(isReferenceEntryBlock(ref1, 8, 10), true);
  assert.equal(isReferenceEntryBlock(ref1Tail, 8, 10), true);
  assert.equal(isReferenceEntryBlock(ref2, 8, 10), true);
  assert.equal(isReferenceEntryBlock(ref3, 8, 10), true);
  assert.equal(isReferenceEntryBlock(ref4, 8, 10), true);
  // Normal numbered prose MUST NOT be misclassified as reference
  assert.equal(isReferenceEntryBlock('1. We evaluated 461 patients with MS across multiple centers.', 2, 10), false);
  assert.equal(isReferenceEntryBlock('2. Methods', 2, 10), false);

  const pages = buildDocumentLayout([
    mkPage(1, [
      mkSpan('Introduction', 42, 140, 80, 12, { isBold: true }),
      mkSpan('Multiple sclerosis causes widespread brain disconnection across patients.', 42, 520, 105, 10),
    ]),
    mkPage(2, [
      mkSpan('Results', 42, 110, 80, 12, { isBold: true }),
      mkSpan('We evaluated 461 patients with multiple sclerosis using structural MRI.', 42, 520, 105, 10),
    ]),
    mkPage(3, [
      mkSpan('4. Schoonheim MM, Broeders TAA, Geurts JJG. The network collapse in multiple', 42, 520, 90, 8.5),
      mkSpan('sclerosis: an overview of novel concepts to address disease dynamics. Neuroimage Clin. 2022;35:103108. doi:10.1016/j.nicl.2022.103108', 56, 520, 104, 8.5),
      mkSpan('5. Kuhlmann T, Ludwin S, Prat A, Antel J, Bruck W, Lassmann H. An updated', 42, 520, 126, 8.5),
      mkSpan('6. Calabrese M, Magliozzi R, Ciccarelli O, Reynolds R, Martin R. Exploring the origins.', 42, 520, 152, 8.5),
      mkSpan('7. Pontillo G, Cepas MB, Broeders TAA, Schoonheim MM. Network analysis in MS. Neuroimage Clin N Am. 2024;34(3):375-384.', 42, 520, 178, 8.5),
    ]),
  ], []);

  const refStart = findReferencesStart(pages, []);
  assert.ok(refStart, 'Fallback findReferencesStart must detect headingless reference page');
  assert.equal(refStart.pageNumber, 3);
  for (const b of pages[2].blocks ?? []) {
    assert.equal(b.role, 'reference', `Expected reference role for: ${b.text}`);
    assert.equal(b.translatable, false, `Expected translatable=false for: ${b.text}`);
  }
});

test('standalone table labels and tall 3-rule booktabs tables protect cells while keeping captions translatable', () => {
  assert.equal(isCaptionText('Table 1'), true);
  assert.equal(isCaptionText('Table S1'), true);
  assert.equal(isCaptionText('eTable 1'), true);
  assert.equal(isCaptionText('eFigure 2. Network maps'), true);
  assert.equal(isCaptionText('Table 1 shows that baseline disconnection predicted CDP.'), false);
  assert.equal(isCaptionText('Figure 2 demonstrates cortical thinning in MS.'), false);

  const page = mkPage(2, [
    mkSpan('Table 1', 42, 95, 70, 10, { isBold: true }),
    mkSpan('Baseline characteristics of study cohorts', 42, 260, 86, 9.5),
    mkSpan('Variable', 48, 120, 120, 8.5, { isBold: true }),
    mkSpan('pwMS (n = 461)', 220, 310, 120, 8.5, { isBold: true }),
    mkSpan('HC (n = 55)', 390, 460, 120, 8.5, { isBold: true }),
    mkSpan('Age, y', 48, 100, 160, 8.5),
    mkSpan('37.2 ± 10.6', 220, 290, 160, 8.5),
    mkSpan('42.4 ± 15.7', 390, 460, 160, 8.5),
    mkSpan('EDSS, median', 48, 130, 380, 8.5),
    mkSpan('2.0 (1.5-3.0)', 220, 290, 380, 8.5),
    mkSpan('0.0 (0.0-0.0)', 390, 460, 380, 8.5),
    mkSpan('Table 1 shows that patients and controls were comparable in sex distribution across sites.', 42, 520, 560, 9.5),
  ], {
    imageRects: [],
    vRules: [],
    shadedBoxes: [],
    hRules: [
      { x1: 0.06, x2: 0.85, y: 0.13 },
      { x1: 0.06, x2: 0.85, y: 0.16 },
      { x1: 0.06, x2: 0.85, y: 0.61 }, // gap = 0.45 (> previous 0.35 cap)
    ],
  });

  const [laidOut] = buildDocumentLayout([page], []);
  const blocks = laidOut.blocks ?? [];
  const cap = blocks.find((b) => b.text.startsWith('Table 1') && !b.text.includes('shows that'));
  assert.ok(cap, 'Table 1 caption must exist');
  assert.equal(cap.role, 'caption');
  assert.equal(cap.translatable, true);

  const cell = blocks.find((b) => b.text.includes('37.2'));
  assert.ok(cell, 'Table numeric row must exist');
  assert.equal(cell.role, 'table_cell');
  assert.equal(cell.translatable, false);

  const prose = blocks.find((b) => b.text.includes('Table 1 shows that'));
  assert.ok(prose, 'Prose starting with Table 1 shows must exist');
  assert.equal(prose.role, 'body');
  assert.equal(prose.translatable, true);
});

test('medical-degree author lines and non-page-1 affiliation lists are protected as author', () => {
  const pages = buildDocumentLayout([
    mkPage(1, [
      mkSpan('Structural Disconnection Networks in Multiple Sclerosis', 42, 520, 85, 18, { isBold: true }),
      mkSpan('Mario Tranfa, MD,1,2 Maria Petracca, MD, PhD,3,4 Marcello Moccia, MD, PhD,4,5 and Giuseppe Pontillo, MD, PhD1,2', 42, 535, 130, 9.5),
      mkSpan('Introduction', 42, 140, 200, 12, { isBold: true }),
      mkSpan('Multiple sclerosis is a chronic neuroinflammatory disease of the central nervous system.', 42, 520, 224, 9.5),
    ]),
    mkPage(2, [
      mkSpan('1 Department of Advanced Biomedical Sciences, University of Naples; 2 Department of Radiology and Nuclear Medicine, Amsterdam University Medical Center; 3 Institute of Neurology, University College London', 42, 535, 720, 7.5),
    ]),
  ], []);

  const authorBlock = (pages[0].blocks ?? []).find((b) => b.text.includes('Mario Tranfa'));
  assert.ok(authorBlock);
  assert.equal(authorBlock.role, 'author');
  assert.equal(authorBlock.translatable, false);

  const affilP2 = (pages[1].blocks ?? []).find((b) => b.text.includes('Department of Advanced Biomedical Sciences'));
  assert.ok(affilP2);
  assert.equal(affilP2.role, 'author');
  assert.equal(affilP2.translatable, false);
});

test('applyLayoutAuditResult refuses to demote, split, or cross-merge protected blocks', () => {
  const page: PageTextData = {
    pageNumber: 5,
    text: '',
    paragraphs: [],
    blocksVersion: BLOCKS_VERSION,
    blocks: [
      {
        id: 'p5-b0',
        pageNumber: 5,
        index: 0,
        text: '4. Schoonheim MM, Geurts JJG. Network collapse in MS.\nNeuroimage Clin. 2022;35:103108.',
        sourceLines: [
          '4. Schoonheim MM, Geurts JJG. Network collapse in MS.',
          'Neuroimage Clin. 2022;35:103108.',
        ],
        lineRects: [
          { x: 0.08, y: 0.1, w: 0.8, h: 0.02 },
          { x: 0.1, y: 0.125, w: 0.6, h: 0.02 },
        ],
        rect: { x: 0.08, y: 0.1, w: 0.8, h: 0.045 },
        fontSize: 0.011,
        role: 'reference',
        translatable: false,
        protectReason: 'reference',
      },
      {
        id: 'p5-b1',
        pageNumber: 5,
        index: 1,
        text: 'Mario Tranfa, MD, Maria Petracca, MD, PhD',
        rect: { x: 0.08, y: 0.17, w: 0.8, h: 0.025 },
        fontSize: 0.011,
        role: 'author',
        translatable: false,
        protectReason: 'author',
      },
      {
        id: 'p5-b2',
        pageNumber: 5,
        index: 2,
        text: '37.2 ± 10.6   42.4 ± 15.7',
        rect: { x: 0.08, y: 0.22, w: 0.5, h: 0.025 },
        fontSize: 0.011,
        role: 'table_cell',
        translatable: false,
        protectReason: 'table',
      },
      {
        id: 'p5-b3',
        pageNumber: 5,
        index: 3,
        text: 'This is a normal translatable paragraph.',
        rect: { x: 0.08, y: 0.26, w: 0.8, h: 0.03 },
        fontSize: 0.011,
        role: 'body',
        translatable: true,
      },
    ],
  };

  const audited = applyLayoutAuditResult(page, {
    splits: [{ id: 'p5-b0', afterLine: 1, roles: ['body', 'body'] }],
    merges: [['p5-b2', 'p5-b3']],
    roles: {
      'p5-b0': 'body',
      'p5-b1': 'body',
      'p5-b2': 'body',
    },
    order: [],
  });

  const blocks = audited.blocks ?? [];
  assert.equal(blocks.length, 4, 'Protected block must not be split or merged with translatable body');
  assert.equal(blocks[0].role, 'reference');
  assert.equal(blocks[0].translatable, false);
  assert.equal(blocks[1].role, 'author');
  assert.equal(blocks[1].translatable, false);
  assert.equal(blocks[2].role, 'table_cell');
  assert.equal(blocks[2].translatable, false);
  assert.equal(blocks[3].role, 'body');
  assert.equal(blocks[3].translatable, true);
});

test('exportBilingualMarkdown enforces status=done, sourceHash match, and escapes emphasis markers/newlines', () => {
  const block: PageTextBlock = {
    id: 'p1-b0',
    pageNumber: 1,
    index: 0,
    text: 'Figure 1: Alpha *beta*\nsecond line',
    rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.05 },
    fontSize: 0.011,
    role: 'caption',
    translatable: true,
  };
  const bodyBlock: PageTextBlock = {
    id: 'p1-b1',
    pageNumber: 1,
    index: 1,
    text: 'Current body text.',
    rect: { x: 0.1, y: 0.2, w: 0.8, h: 0.05 },
    fontSize: 0.011,
    role: 'body',
    translatable: true,
  };
  const pages: PageTextData[] = [{ pageNumber: 1, text: '', paragraphs: [], blocks: [block, bodyBlock] }];
  const entries: Record<string, BlockTranslationEntry> = {
    'p1-b0': {
      blockId: 'p1-b0',
      sourceHash: hashSourceText(block.text),
      source: block.text,
      translation: '图1：阿尔法 *贝塔*\n第二行',
      status: 'done',
      updatedAt: '',
    },
    // Stale sourceHash must be ignored!
    'p1-b1': {
      blockId: 'p1-b1',
      sourceHash: hashSourceText('OLD DIFFERENT TEXT'),
      source: 'OLD DIFFERENT TEXT',
      translation: '旧译文不应该出现',
      status: 'done',
      updatedAt: '',
    },
  };
  const md = exportBilingualMarkdown('Test Paper', pages, entries, 'en-zh');
  assert.ok(md.includes('**图1：阿尔法 \\*贝塔\\* 第二行**'), `Caption emphasis must escape * and newlines:\n${md}`);
  assert.ok(md.includes('*Figure 1: Alpha \\*beta\\* second line*'), `Original caption must escape * and newlines:\n${md}`);
  assert.ok(!md.includes('旧译文不应该出现'), 'Mismatched sourceHash translation must not be exported');
  assert.ok(md.includes('Current body text.'), 'Untranslated body block should fall back to original text');
});

test('runResilientTranslationQueue fast-fails non-retryable 4xx and emits valid entries on truncated response', async () => {
  let badReqCalls = 0;
  const badErrors: string[] = [];
  await runResilientTranslationQueue({
    tasks: [{
      pageNumber: 1,
      items: [
        { id: 'b0', text: 'First paragraph.' },
        { id: 'b1', text: 'Second paragraph.' },
      ],
    }],
    concurrency: 1,
    getPriorityPage: () => 1,
    isCancelled: () => false,
    translateBatch: async () => {
      badReqCalls += 1;
      const err = new Error('Bad request') as Error & { status: number };
      err.status = 400;
      throw err;
    },
    onBatchDone: () => {},
    onBlockError: (_p, id) => { badErrors.push(id); },
  });
  assert.equal(badReqCalls, 1, 'HTTP 400 must fast-fail without bisecting or retrying');
  assert.deepEqual(badErrors.sort(), ['b0', 'b1']);

  const emitted: Record<string, string> = {};
  let calls = 0;
  const requestedBatches: string[][] = [];
  await runResilientTranslationQueue({
    tasks: [{
      pageNumber: 1,
      items: [
        { id: 't0', text: 'This is the first complete sentence to translate.' },
        { id: 't1', text: 'This is the second complete sentence to translate.' },
      ],
    }],
    concurrency: 1,
    getPriorityPage: () => 1,
    isCancelled: () => false,
    translateBatch: async (items) => {
      calls += 1;
      requestedBatches.push(items.map((i) => i.id));
      if (calls === 1) {
        return {
          translationsById: { t0: '这是第一个完整句子的译文。' } as Record<string, string>,
          missingIds: ['t1'],
          truncated: true,
        };
      }
      return {
        translationsById: { t1: '这是第二个完整句子的译文。' } as Record<string, string>,
        missingIds: [],
        truncated: false,
      };
    },
    onBatchDone: (_p, partial) => { Object.assign(emitted, partial); },
  });
  assert.equal(emitted.t0, '这是第一个完整句子的译文。', 'Valid entry from truncated response must be emitted immediately');
  assert.equal(emitted.t1, '这是第二个完整句子的译文。');
  assert.deepEqual(requestedBatches, [['t0', 't1'], ['t1']], 'Only missing item should be retried after truncated response');
});

test('buildLayoutAuditPayload enforces <= 80 KB UTF-8 byte budget', () => {
  const bigBlocks: PageTextBlock[] = Array.from({ length: 80 }, (_, idx) => ({
    id: `p1-b${idx}`,
    pageNumber: 1,
    index: idx,
    text: '中'.repeat(1800),
    sourceLines: ['中'.repeat(400), '文'.repeat(400), '测'.repeat(400), '试'.repeat(400)],
    rect: { x: 0.05, y: (idx * 0.01) % 0.9, w: 0.85, h: 0.02 },
    fontSize: 0.011,
    role: 'body',
    translatable: true,
  }));
  const payload = buildLayoutAuditPayload({ pageNumber: 1, text: '', paragraphs: [], blocks: bigBlocks });
  const byteSize = new TextEncoder().encode(JSON.stringify(payload)).byteLength;
  assert.ok(byteSize <= 80 * 1024, `Payload exceeded 80 KB budget: ${byteSize} bytes`);
  assert.ok(payload.length > 0, 'Payload must still contain blocks within budget');
});

test('resolveOverlappingBlocks forbids protected/translatable merges and handles equal rect.y', () => {
  const blocks: PageTextBlock[] = [
    {
      id: 'p1-b0',
      pageNumber: 1,
      index: 0,
      text: 'Author Name MD',
      rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.04 },
      fontSize: 0.012,
      role: 'author',
      translatable: false,
      protectReason: 'author',
    },
    {
      id: 'p1-b1',
      pageNumber: 1,
      index: 1,
      text: 'Translatable paragraph line.',
      rect: { x: 0.12, y: 0.11, w: 0.38, h: 0.03 },
      fontSize: 0.012,
      role: 'body',
      translatable: true,
    },
    // Two side-by-side blocks with identical rect.y (protected vs translatable so Pass 1 skips them)
    {
      id: 'p1-b2',
      pageNumber: 1,
      index: 2,
      text: 'Left block text',
      rect: { x: 0.08, y: 0.3, w: 0.44, h: 0.05 },
      fontSize: 0.012,
      role: 'body',
      translatable: true,
    },
    {
      id: 'p1-b3',
      pageNumber: 1,
      index: 3,
      text: 'Right table cell',
      rect: { x: 0.48, y: 0.3, w: 0.42, h: 0.05 },
      fontSize: 0.012,
      role: 'table_cell',
      translatable: false,
      protectReason: 'table',
    },
  ];
  const resolved = resolveOverlappingBlocks(blocks);
  assert.equal(resolved.length, 4, 'Protected author and translatable body must never merge in Pass 1');
  const left = resolved.find((b) => b.id === 'p1-b2')!;
  const right = resolved.find((b) => b.id === 'p1-b3')!;
  assert.ok(left.rect.x + left.rect.w <= right.rect.x + 1e-6, 'Equal rect.y horizontal overlap must be trimmed');
});

test('detectVisualAnchorsFromPrimitives keeps adjacent-column formula lines separate', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('α = ∑ x_i (1)', 50, 180, 200, 10, { isMathFont: true }),
    mkSpan('β = ∑ y_i (2)', 340, 480, 224, 10, { isMathFont: true }),
  ];
  const visuals = detectVisualAnchorsFromPrimitives(1, PAGE_W, PAGE_H, spans, [], emptyPrimitives());
  const formulas = visuals.filter((v) => v.kind === 'formula');
  assert.equal(formulas.length, 2, 'Formula lines in separate columns must NOT merge into one anchor');
});

test('applyLayoutAuditResult remaps visuals[].captionBlockId after block re-indexing', () => {
  const page: PageTextData = {
    pageNumber: 1,
    text: '',
    paragraphs: [],
    visuals: [
      {
        id: 'p1-v0',
        pageNumber: 1,
        kind: 'figure',
        rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.2 },
        captionBlockId: 'p1-b1',
        label: 'Figure 1',
      },
    ],
    blocks: [
      {
        id: 'p1-b0',
        pageNumber: 1,
        index: 0,
        text: 'Intro heading\nIntro body sentence.',
        sourceLines: ['Intro heading', 'Intro body sentence.'],
        lineRects: [
          { x: 0.08, y: 0.02, w: 0.3, h: 0.02 },
          { x: 0.08, y: 0.045, w: 0.6, h: 0.02 },
        ],
        rect: { x: 0.08, y: 0.02, w: 0.6, h: 0.045 },
        fontSize: 0.012,
        role: 'body',
        translatable: true,
      },
      {
        id: 'p1-b1',
        pageNumber: 1,
        index: 1,
        text: 'Figure 1. Sample architecture diagram.',
        rect: { x: 0.1, y: 0.32, w: 0.8, h: 0.03 },
        fontSize: 0.010,
        role: 'caption',
        translatable: true,
      },
    ],
  };

  const audited = applyLayoutAuditResult(page, {
    splits: [{ id: 'p1-b0', afterLine: 1, roles: ['heading2', 'body'] }],
    merges: [],
    roles: {},
    order: [],
  });
  assert.equal(audited.blocks?.length, 3);
  assert.equal(audited.visuals?.[0].captionBlockId, 'p1-b2', 'captionBlockId must follow shifted block index');
});
