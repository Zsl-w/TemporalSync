import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyFontFlags,
  computeSpanVerticalBounds,
  type PageGraphicPrimitives,
  type RawPageExtract,
  type RichViewportSpan,
} from '../src/lib/pdfExtract';
import {
  BLOCKS_VERSION,
  buildDocumentLayout,
  clusterViewportSpansToBlocks,
  getTranslatableBlocksForPage,
} from '../src/lib/pdfLayout';
import { detectVisualAnchorsFromPrimitives } from '../src/lib/pdfVisuals';
import { pickInkColorFromSamples } from '../src/lib/canvasColorSampler';
import { parseAcademicTextSegments } from '../src/pages/PaperReader/components/AcademicText';
import { computeAvailableWidthByBlock } from '../src/pages/PaperReader/components/MirrorPageSheet';
import { computeFloatingPopupPosition } from '../src/pages/PaperReader/components/SelectionTranslatePopover';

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
  };
}

function mkPage(
  pageNumber: number,
  spans: RichViewportSpan[],
  primitives: PageGraphicPrimitives = emptyPrimitives(),
): RawPageExtract {
  return { pageNumber, width: PAGE_W, height: PAGE_H, spans, primitives };
}

test('BLOCKS_VERSION is bumped to 16 and font classification detects bold, italic, math, and mono fonts', () => {
  assert.equal(BLOCKS_VERSION, 16);
  assert.equal(classifyFontFlags('CMBX10', 'serif').isBold, true);
  assert.equal(classifyFontFlags('NimbusRomNo9L-Medi', '').isBold, true);
  assert.equal(classifyFontFlags('URWPalladioL-Bold', '').isBold, true);
  assert.equal(classifyFontFlags('CMTI10', 'serif').isItalic, true);
  assert.equal(classifyFontFlags('CMMI10', 'serif').isMathFont, true);
  assert.equal(classifyFontFlags('CMSY10', 'serif').isMathFont, true);
  assert.equal(classifyFontFlags('CambriaMath', 'math').isMathFont, true);
  assert.equal(classifyFontFlags('CMTT10', 'monospace').isMonoFont, true);
  assert.equal(classifyFontFlags('Courier', '').isMonoFont, true);
});

test('bold same-size and near-size numbered headings never merge into body paragraphs', () => {
  const spans: RichViewportSpan[] = [
    // Long body text so document median font is 10
    mkSpan('We evaluate the proposed transformer architecture on standard machine translation benchmarks with strong results.', 50, 540, 80, 10),
    mkSpan('The encoder maps an input sequence of symbol representations to a sequence of continuous representations.', 50, 540, 94, 10),
    mkSpan('Given the representations, the decoder generates an output sequence of symbols one element at a time.', 50, 540, 108, 10),

    // Same-size bold heading immediately above body with tiny 3px vertical gap
    mkSpan('2. Model Architecture', 50, 190, 130, 10, { isBold: true, fontName: 'CMBX10' }),
    mkSpan('Most competitive neural sequence transduction models have an encoder-decoder structure.', 50, 535, 143, 10),

    // Near-size numbered heading (10.5 vs 10) immediately above body with tiny 3px gap
    mkSpan('2.1 Encoder and Decoder Stacks', 50, 230, 168, 10.5, { isBold: true, fontName: 'NimbusRomNo9L-Medi' }),
    mkSpan('The encoder is composed of a stack of six identical layers with multi-head self-attention.', 50, 535, 181.5, 10),

    // Subsection 2.1.1 heading
    mkSpan('2.1.1 Scaled Dot-Product Attention', 50, 240, 206, 10, { isBold: true, fontName: 'CMBX10' }),
    mkSpan('We compute the dot products of the query with all keys and divide each by the square root of dimension.', 50, 540, 219, 10),
  ];

  const [page] = buildDocumentLayout([mkPage(2, spans)], []);
  const blocks = page.blocks ?? [];

  const h1 = blocks.find((b) => b.text === '2. Model Architecture');
  const h2 = blocks.find((b) => b.text === '2.1 Encoder and Decoder Stacks');
  const h3 = blocks.find((b) => b.text === '2.1.1 Scaled Dot-Product Attention');

  assert.ok(h1, 'h1 heading should be isolated');
  assert.ok(h2, 'h2 heading should be isolated');
  assert.ok(h3, 'h3 heading should be isolated');
  assert.equal(h1.role, 'heading1');
  assert.equal(h2.role, 'heading2');
  assert.equal(h3.role, 'heading3');
  assert.equal(h1.fontWeight, 'bold');
  assert.equal(h1.translatable, true);
  assert.equal(h2.translatable, true);
  assert.equal(h3.translatable, true);
  assert.equal(blocks.some((b) => b.text.includes('2. Model Architecture') && b.text.includes('Most competitive')), false);
  assert.equal(blocks.some((b) => b.text.includes('2.1 Encoder') && b.text.includes('identical layers')), false);
});

test('recursive XY-Cut segments 2-column, 3-column, and asymmetric left-sidebar layouts in reading order', () => {
  // Case A: 2-column page with full-width spanning title above
  const twoCol: RichViewportSpan[] = [
    mkSpan('Full Width Spanning Header Line About Neural Architectures', 50, 540, 60, 14, { isBold: true }),
    mkSpan('Abstract summary spanning across both columns of the academic paper page.', 50, 540, 86, 10),
  ];
  for (let i = 0; i < 6; i++) {
    const y = 130 + i * 14;
    twoCol.push(mkSpan(`LeftCol line ${i + 1} discussing attention mechanisms.`, 50, 280, y, 9));
    twoCol.push(mkSpan(`RightCol line ${i + 1} describing layer normalization.`, 310, 540, y, 9));
  }
  const [p2Col] = buildDocumentLayout([mkPage(2, twoCol)], []);
  const b2 = p2Col.blocks ?? [];
  const headIdx = b2.findIndex((b) => b.text.includes('Full Width Spanning'));
  const leftIdx = b2.findIndex((b) => b.text.includes('LeftCol line'));
  const rightIdx = b2.findIndex((b) => b.text.includes('RightCol line'));
  assert.equal(headIdx < leftIdx && leftIdx < rightIdx, true);
  assert.equal(b2[leftIdx].columnIndex, 0);
  assert.equal(b2[rightIdx].columnIndex, 1);

  // Case B: 3-column page
  const threeCol: RichViewportSpan[] = [];
  for (let i = 0; i < 6; i++) {
    const y = 100 + i * 14;
    threeCol.push(mkSpan(`ColOne line ${i + 1} text content.`, 40, 190, y, 8.5));
    threeCol.push(mkSpan(`ColTwo line ${i + 1} text content.`, 215, 365, y, 8.5));
    threeCol.push(mkSpan(`ColThree line ${i + 1} text content.`, 390, 545, y, 8.5));
  }
  const [p3Col] = buildDocumentLayout([mkPage(3, threeCol)], []);
  const b3 = p3Col.blocks ?? [];
  const c1 = b3.find((b) => b.text.includes('ColOne'));
  const c2 = b3.find((b) => b.text.includes('ColTwo'));
  const c3 = b3.find((b) => b.text.includes('ColThree'));
  assert.ok(c1 && c2 && c3);
  assert.equal(c1.index < c2.index && c2.index < c3.index, true);
  assert.equal(c1.columnIndex, 0);
  assert.equal(c2.columnIndex, 1);
  assert.equal(c3.columnIndex, 2);

  // Case C: Asymmetric PLOS/Nature left sidebar + wide body
  const asym: RichViewportSpan[] = [];
  for (let i = 0; i < 6; i++) {
    const y = 120 + i * 14;
    asym.push(mkSpan(`Sidebar note ${i + 1} meta info.`, 35, 135, y, 8));
    asym.push(mkSpan(`Main wide body paragraph line ${i + 1} detailing longitudinal cohort findings.`, 165, 555, y, 9.5));
  }
  const asymBlocks = clusterViewportSpansToBlocks(asym, PAGE_W, PAGE_H, 1);
  const sideBlock = asymBlocks.find((b) => b.text.includes('Sidebar note'));
  const mainBlock = asymBlocks.find((b) => b.text.includes('Main wide body'));
  assert.ok(sideBlock && mainBlock);
  assert.equal(sideBlock.index < mainBlock.index, true);
  assert.equal(sideBlock.columnIndex, 0);
  assert.equal(mainBlock.columnIndex, 1);
  assert.equal(asymBlocks.some((b) => b.text.includes('Sidebar note') && b.text.includes('Main wide body')), false);
});

test('booktabs table rules and Table 1 caption protect table_cell while keeping caption translatable', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Table 1. Performance comparison on WMT 2014 English-to-German translation.', 50, 480, 100, 9.5, { isBold: true }),
    // Table rows inside booktabs rules y=125..220 (normalized ~0.148..0.261)
    mkSpan('Model', 60, 110, 135, 8.5, { isBold: true }),
    mkSpan('BLEU', 250, 290, 135, 8.5, { isBold: true }),
    mkSpan('FLOPs', 420, 470, 135, 8.5, { isBold: true }),
    mkSpan('Transformer (base)', 60, 160, 165, 8.5),
    mkSpan('27.3', 250, 280, 165, 8.5),
    mkSpan('3.3e18', 420, 460, 165, 8.5),
    mkSpan('Transformer (big)', 60, 155, 190, 8.5),
    mkSpan('28.4', 250, 280, 190, 8.5),
    mkSpan('2.3e19', 420, 460, 190, 8.5),
    // Body paragraph below table
    mkSpan('As shown in the table above, the big Transformer model establishes a new state-of-the-art BLEU score.', 50, 540, 260, 10),
  ];

  const primitives: PageGraphicPrimitives = {
    imageRects: [],
    hRules: [
      { y: 125 / PAGE_H, x1: 50 / PAGE_W, x2: 520 / PAGE_W },
      { y: 152 / PAGE_H, x1: 50 / PAGE_W, x2: 520 / PAGE_W },
      { y: 215 / PAGE_H, x1: 50 / PAGE_W, x2: 520 / PAGE_W },
    ],
    vRules: [],
    shadedBoxes: [],
  };

  const [page] = buildDocumentLayout([mkPage(4, spans, primitives)], []);
  const tableAnchor = (page.visuals ?? []).find((v) => v.kind === 'table');
  assert.ok(tableAnchor, 'expected table visual anchor');
  assert.equal(tableAnchor.label, 'Table 1');

  const blocks = page.blocks ?? [];
  const cap = blocks.find((b) => b.text.startsWith('Table 1.'));
  assert.ok(cap);
  assert.equal(cap.role, 'caption');
  assert.equal(cap.translatable, true);

  const cellBlocks = blocks.filter((b) => b.text.includes('Transformer (base)') || b.text.includes('27.3') || b.text.includes('28.4'));
  assert.equal(cellBlocks.length >= 1, true);
  for (const c of cellBlocks) {
    assert.equal(c.role, 'table_cell');
    assert.equal(c.protectReason, 'table');
    assert.equal(c.translatable, false);
  }

  const prose = blocks.find((b) => b.text.includes('state-of-the-art BLEU'));
  assert.ok(prose);
  assert.equal(prose.role, 'body');
  assert.equal(prose.translatable, true);
});

test('display math line with math font and trailing (1) is detected as formula anchor and protected block', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('We compute the attention function on a set of queries simultaneously, packed together into a matrix Q.', 50, 540, 120, 10),
    mkSpan('Attention(Q, K, V) =', 160, 265, 160, 10, { isMathFont: true, fontName: 'CMMI10' }),
    mkSpan('softmax(QKᵀ / √d)V', 270, 385, 160, 10, { isMathFont: true, fontName: 'CMSY10' }),
    mkSpan('(1)', 515, 535, 160, 10),
    mkSpan('We suspect that for large values of the key dimension, dot products grow large in magnitude.', 50, 540, 205, 10),
  ];

  const [page] = buildDocumentLayout([mkPage(3, spans)], []);
  const formulaAnchor = (page.visuals ?? []).find((v) => v.kind === 'formula');
  assert.ok(formulaAnchor, 'expected formula visual anchor');
  assert.equal(formulaAnchor.label, '(1)');

  const blocks = page.blocks ?? [];
  const formulaBlock = blocks.find((b) => b.text.includes('Attention(Q, K, V)'));
  assert.ok(formulaBlock);
  assert.equal(formulaBlock.role, 'formula');
  assert.equal(formulaBlock.protectReason, 'formula');
  assert.equal(formulaBlock.translatable, false);

  // Also test pure detectVisualAnchorsFromPrimitives helper directly
  const directAnchors = detectVisualAnchorsFromPrimitives(3, PAGE_W, PAGE_H, spans, blocks, emptyPrimitives());
  assert.equal(directAnchors.some((a) => a.kind === 'formula'), true);
});

test('figure internal short labels are protected as figure_label while Figure 1 caption stays translatable', () => {
  const imageRect = { x: 0.12, y: 0.12, w: 0.76, h: 0.30 };
  const spans: RichViewportSpan[] = [
    mkSpan('Encoder Block', 120, 195, 160, 8),
    mkSpan('Multi-Head', 250, 310, 210, 8),
    mkSpan('Softmax', 380, 425, 260, 8),
    mkSpan('Figure 1. The Transformer model architecture showing encoder and decoder stacks with residual connections.', 60, 530, 380, 9),
    mkSpan('Each layer in the encoder has two sub-layers consisting of multi-head attention and feed-forward networks.', 50, 540, 430, 10),
  ];

  const primitives: PageGraphicPrimitives = {
    imageRects: [imageRect],
    hRules: [],
    vRules: [],
    shadedBoxes: [],
  };

  const [page] = buildDocumentLayout([mkPage(3, spans, primitives)], []);
  const figAnchor = (page.visuals ?? []).find((v) => v.kind === 'figure');
  assert.ok(figAnchor, 'expected figure anchor');
  assert.equal(figAnchor.label, 'Figure 1');

  const blocks = page.blocks ?? [];
  const labelBlocks = blocks.filter((b) => ['Encoder Block', 'Multi-Head', 'Softmax'].includes(b.text.trim()));
  assert.equal(labelBlocks.length, 3);
  for (const lb of labelBlocks) {
    assert.equal(lb.role, 'figure_label');
    assert.equal(lb.protectReason, 'figure_label');
    assert.equal(lb.translatable, false);
  }

  const cap = blocks.find((b) => b.text.startsWith('Figure 1.'));
  assert.ok(cap);
  assert.equal(cap.role, 'caption');
  assert.equal(cap.translatable, true);
});

test('repeated header/footer across >= 3 pages is marked header_footer while page-1 top title is preserved', () => {
  const pages: RawPageExtract[] = [
    mkPage(1, [
      // Large page-1 title near top Y (within top 7%!)
      mkSpan('Attention Is All You Need for Sequence Modeling', 50, 520, 34, 18, { isBold: true }),
      mkSpan('Ashish Vaswani*, Noam Shazeer*, Niki Parmar*', 60, 420, 74, 10),
      mkSpan('Google Brain Research', 60, 210, 92, 9),
      mkSpan('Abstract', 50, 110, 130, 11, { isBold: true }),
      mkSpan('The dominant sequence transduction models are based on complex recurrent or convolutional neural networks.', 50, 540, 152, 10),
      mkSpan('Journal of Neural Modeling Vol. 1', 180, 410, 808, 8),
    ]),
    mkPage(2, [
      mkSpan('Attention Is All You Need — Running Header', 150, 430, 24, 8),
      mkSpan('In this work we propose the Transformer, a model architecture eschewing recurrence entirely.', 50, 540, 110, 10),
      mkSpan('Journal of Neural Modeling Vol. 2', 180, 410, 808, 8),
    ]),
    mkPage(3, [
      mkSpan('Attention Is All You Need — Running Header', 150, 430, 24, 8),
      mkSpan('Most competitive neural sequence transduction models have an encoder-decoder structure.', 50, 540, 110, 10),
      mkSpan('Journal of Neural Modeling Vol. 3', 180, 410, 808, 8),
    ]),
    mkPage(4, [
      mkSpan('Attention Is All You Need — Running Header', 150, 430, 24, 8),
      mkSpan('We trained our models on the standard WMT 2014 English-German dataset with great efficiency.', 50, 540, 110, 10),
      mkSpan('Journal of Neural Modeling Vol. 4', 180, 410, 808, 8),
    ]),
  ];

  const layout = buildDocumentLayout(pages, []);

  // Page 1 title MUST NOT be killed even though y < 0.07
  const p1Title = layout[0].blocks?.find((b) => b.text.includes('Attention Is All You Need for Sequence'));
  assert.ok(p1Title);
  assert.equal(p1Title.role, 'title');
  assert.equal(p1Title.translatable, true);

  // Page 1 author block MUST be protected
  const p1Author = layout[0].blocks?.find((b) => b.text.includes('Ashish Vaswani'));
  assert.ok(p1Author);
  assert.equal(p1Author.role, 'author');
  assert.equal(p1Author.protectReason, 'author');
  assert.equal(p1Author.translatable, false);

  // Repeated header on pages 2-4 and footer on pages 1-4 MUST be header_footer
  for (const pIdx of [1, 2, 3]) {
    const hdr = layout[pIdx].blocks?.find((b) => b.text.includes('Running Header'));
    assert.ok(hdr, `missing header on page ${pIdx + 1}`);
    assert.equal(hdr.role, 'header_footer');
    assert.equal(hdr.translatable, false);
  }
  for (const p of layout) {
    const ftr = p.blocks?.find((b) => b.text.includes('Journal of Neural Modeling'));
    assert.ok(ftr, `missing footer on page ${p.pageNumber}`);
    assert.equal(ftr.role, 'header_footer');
    assert.equal(ftr.translatable, false);
  }
});

test('References marks bibliography protected while subsequent Appendix A resumes translatable=true', () => {
  const pages: RawPageExtract[] = [
    mkPage(1, [
      mkSpan('1. Introduction', 50, 160, 100, 11, { isBold: true }),
      mkSpan('Recurrent models typically factor computation along the symbol positions of the input sequences.', 50, 540, 125, 10),
    ]),
    mkPage(2, [
      mkSpan('References', 50, 130, 100, 11, { isBold: true }),
      mkSpan('[1] Bahdanau et al. Neural machine translation by jointly learning to align and translate. 2014.', 50, 540, 130, 9.5),
      mkSpan('[2] Hochreiter and Schmidhuber. Long short-term memory. Neural Computation. 1997.', 50, 540, 160, 9.5),
    ]),
    mkPage(3, [
      mkSpan('[3] Sutskever et al. Sequence to sequence learning with neural networks. NeurIPS 2014.', 50, 540, 100, 9.5),
      mkSpan('Appendix A Implementation Details', 50, 290, 160, 11, { isBold: true }),
      mkSpan('In this appendix we provide detailed hyperparameter settings and training schedules for reproducibility.', 50, 540, 190, 10),
    ]),
  ];

  const layout = buildDocumentLayout(pages, []);

  // Page 2: References + entries protected
  const p2Trans = getTranslatableBlocksForPage(layout, [], 2);
  assert.equal(p2Trans.length, 0);
  for (const b of layout[1].blocks ?? []) {
    assert.equal(b.role, 'reference');
    assert.equal(b.translatable, false);
    assert.equal(b.protectReason, 'reference');
  }

  // Page 3: [3] reference protected, Appendix A heading & prose RESUME translatable=true
  const ref3 = layout[2].blocks?.find((b) => b.text.includes('[3] Sutskever'));
  const appHead = layout[2].blocks?.find((b) => b.text.includes('Appendix A'));
  const appBody = layout[2].blocks?.find((b) => b.text.includes('hyperparameter settings'));
  assert.ok(ref3 && appHead && appBody);
  assert.equal(ref3.role, 'reference');
  assert.equal(ref3.translatable, false);
  assert.equal(appHead.role, 'appendix_heading');
  assert.equal(appHead.translatable, true);
  assert.equal(appBody.role, 'body');
  assert.equal(appBody.translatable, true);

  const p3Trans = getTranslatableBlocksForPage(layout, [], 3);
  assert.deepEqual(
    p3Trans.map((b) => b.text),
    [appHead.text, appBody.text],
  );
});

test('cross-column and cross-page continuation links connect incomplete sentence blocks', () => {
  const pages: RawPageExtract[] = [
    mkPage(1, [
      // Left column ends mid-sentence (no terminal punctuation)
      mkSpan('The proposed multi-head attention layer allows the model to jointly attend to information from', 45, 280, 120, 10),
      mkSpan('different representation subspaces at different positions simultaneously which', 45, 275, 134, 10),
      // Right column continues with lowercase letter and ends mid-sentence
      mkSpan('cannot be achieved with a single attention head due to averaging across all positions', 310, 545, 120, 10),
      mkSpan('within the sequence and across layers during training optimization steps that', 310, 540, 134, 10),
    ]),
    mkPage(2, [
      // Next page continues with lowercase letter and completes the sentence
      mkSpan('we systematically investigate in our ablation experiments reported in the following section.', 45, 520, 120, 10),
    ]),
  ];

  const layout = buildDocumentLayout(pages, []);
  const p1Blocks = layout[0].blocks ?? [];
  const p2Blocks = layout[1].blocks ?? [];

  const leftBody = p1Blocks.find((b) => b.text.includes('jointly attend'));
  const rightBody = p1Blocks.find((b) => b.text.includes('cannot be achieved'));
  const nextPageBody = p2Blocks.find((b) => b.text.includes('ablation experiments'));

  assert.ok(leftBody && rightBody && nextPageBody);
  // Cross-column continuation link
  assert.equal(leftBody.continuedByBlockId, rightBody.id);
  assert.equal(rightBody.continuationOfBlockId, leftBody.id);
  // Cross-page continuation link
  assert.equal(rightBody.continuedByBlockId, nextPageBody.id);
  assert.equal(nextPageBody.continuationOfBlockId, rightBody.id);
});

test('computeSpanVerticalBounds enforces safe ascent and descent floors for small font metrics', () => {
  const { top, bottom } = computeSpanVerticalBounds(200, 10, { ascent: 0.68, descent: -0.14 });
  assert.equal(top <= 200 - 9.6 + 1e-6, true);
  assert.equal(bottom >= 200 + 2.6 - 1e-6, true);

  const tall = computeSpanVerticalBounds(200, 10, { ascent: 1.1, descent: -0.35 });
  assert.equal(Math.abs(tall.top - (200 - 11)) < 1e-6, true);
  assert.equal(Math.abs(tall.bottom - (200 + 3.5)) < 1e-6, true);
});

test('justified 2-column paragraph with wide word-by-word gaps and hyphenation stays merged as one block', () => {
  const spans: RichViewportSpan[] = [
    // Right column filler to establish genuine 2-column layout
    mkSpan('Right column normal paragraph line one describing imaging protocols and QA steps.', 315, 550, 120, 9),
    mkSpan('Right column normal paragraph line two describing segmentation reproducibility.', 315, 550, 132, 9),
    mkSpan('Right column normal paragraph line three describing longitudinal atrophy rates.', 315, 550, 144, 9),
    mkSpan('Right column normal paragraph line four describing clinical disability correlation.', 315, 550, 156, 9),
    mkSpan('Right column normal paragraph line five describing biomarker integration goals.', 315, 550, 168, 9),
    mkSpan('Right column normal paragraph line six describing future multicenter studies.', 315, 550, 180, 9),
    // Left column justified paragraph with hyphenated wrap into a stretched line
    mkSpan('Finally, it is important to recognize that different MRI sequences', 45, 285, 120, 9),
    mkSpan('variably capture the stromal, vascular, and cystic components of CP.', 45, 285, 132, 9),
    mkSpan('By contrast, T2-weighted and FLAIR sequences may exag-', 45, 285, 144, 9),
    mkSpan('gerate signal from cystic or perivascular fluid-filled elements, compli-', 45, 285, 156, 9),
    // Stretched justified word-by-word line (14-18px gaps)
    mkSpan('cating', 45, 73, 168, 9),
    mkSpan('accurate', 91, 131, 168, 9),
    mkSpan('volumetric', 149, 200, 168, 9),
    mkSpan('estimates.', 218, 285, 168, 9),
    mkSpan('Thus, a multimodal approach combining high-resolution T1 images', 45, 285, 180, 9),
    mkSpan('may offer the most comprehensive characterization of CP morphology.', 45, 285, 192, 9),
  ];

  const [page] = buildDocumentLayout([mkPage(1, spans)], []);
  const blocks = page.blocks ?? [];
  const merged = blocks.filter((b) => b.text.includes('Finally, it is important') || b.text.includes('accurate volumetric'));
  assert.equal(merged.length, 1, 'justified paragraph should stay merged as a single block');
  assert.equal(merged[0].text.includes('complicating'), true);
  assert.equal(merged[0].text.includes('accurate volumetric estimates.'), true);
  assert.equal(merged[0].text.includes('comprehensive characterization of CP morphology.'), true);
});

test('long Elsevier correspondence, equal contribution, and DOI/CC-BY copyright blocks are protected', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Recursive Layout Parsing for Multiple Sclerosis Choroid Plexus Imaging', 50, 540, 80, 16, { isBold: true }),
    mkSpan('We review structural and functional imaging approaches for characterizing the choroid plexus in multiple sclerosis across cohorts.', 50, 540, 160, 10),
    mkSpan('This methodology provides reproducible quantitative biomarkers for disease activity and longitudinal progression monitoring.', 50, 540, 174, 10),
    // Long correspondence (>200 chars)
    mkSpan('* Corresponding author at: Department of Neurology, Focus Program Translational Neuroscience (FTN) and Immunotherapy (FZI),', 45, 535, 650, 7.5),
    mkSpan('Rhine Main Neuroscience Network (rmn2), University Medical Center of the Johannes Gutenberg University Mainz, Mainz, Germany.', 45, 530, 660, 7.5),
    mkSpan('E-mail address: author.name@unimedizin-mainz.de (V. Fleischer).', 52, 320, 670, 7.5),
    // Equal contribution line
    mkSpan('1 equally contributing first authors.', 45, 200, 684, 7.5),
    // Multi-line DOI + Received + Elsevier CC-BY copyright block (>300 chars)
    mkSpan('https://doi.org/10.1016/j.autrev.2026.104001', 45, 240, 712, 7.5),
    mkSpan('Received 14 August 2025; Received in revised form 16 October 2025; Accepted 4 February 2026', 45, 420, 722, 7.5),
    mkSpan('Available online 8 February 2026', 45, 200, 732, 7.5),
    mkSpan('1568-9972/© 2026 The Authors. Published by Elsevier B.V. This is an open access article under the CC BY license (http://creativecommons.org/licenses/by/4.0/).', 45, 545, 742, 7.5),
  ];

  const [page] = buildDocumentLayout([mkPage(1, spans)], []);
  const blocks = page.blocks ?? [];
  const corr = blocks.find((b) => b.text.includes('Corresponding author at:'));
  const eq = blocks.find((b) => b.text.includes('equally contributing'));
  const doi = blocks.find((b) => b.text.includes('10.1016/j.autrev.2026.104001'));

  assert.ok(corr, 'correspondence block should exist');
  assert.ok(eq, 'equal contribution block should exist');
  assert.ok(doi, 'DOI/copyright block should exist');
  assert.equal(corr.translatable, false);
  assert.equal(corr.role, 'author');
  assert.equal(eq.translatable, false);
  assert.equal(doi.translatable, false);
  assert.equal(doi.role, 'header_footer');
});

test('multi-line bold headings merge into one heading1 while italic subheading and body stay separate', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Background paragraph line one explaining choroid plexus volume changes across multiple sclerosis cohorts.', 45, 540, 80, 9.5),
    mkSpan('Background paragraph line two discussing longitudinal MRI biomarkers and disability progression rates.', 45, 540, 93, 9.5),
    mkSpan('Background paragraph line three describing vascular compartment differences in T1 and FLAIR imaging.', 45, 540, 106, 9.5),
    // Two-line bold heading
    mkSpan('4. CP enlargement in MS: A new window into', 45, 250, 136, 10, { isBold: true, fontName: 'Helvetica-Bold' }),
    mkSpan('neurodegeneration', 45, 132, 149, 10, { isBold: true, fontName: 'Helvetica-Bold' }),
    // Separate italic subheading
    mkSpan('4.1. CP enlargement beyond acute inflammatory activity', 45, 275, 170, 9.5, { isItalic: true, fontName: 'Helvetica-Oblique' }),
    // Regular body paragraph
    mkSpan('Recent longitudinal studies demonstrate that choroid plexus enlargement correlates with brain atrophy.', 45, 290, 188, 9.5),
  ];

  const [page] = buildDocumentLayout([mkPage(2, spans)], []);
  const blocks = page.blocks ?? [];
  const h1 = blocks.find((b) => b.text.includes('4. CP enlargement in MS:'));
  const h2 = blocks.find((b) => b.text.includes('4.1. CP enlargement beyond'));
  const body = blocks.find((b) => b.text.includes('Recent longitudinal studies'));

  assert.ok(h1 && h2 && body);
  assert.equal(h1.text, '4. CP enlargement in MS: A new window into neurodegeneration');
  assert.equal(h1.role, 'heading1');
  assert.equal(h2.role, 'heading2');
  assert.equal(body.role, 'body');
  assert.equal(blocks.some((b) => b.text.trim() === 'neurodegeneration'), false);
});

test('computeAvailableWidthByBlock expands narrow headings to column width without overlapping right column or visual', () => {
  const blocks = [
    {
      id: 'p1-b0',
      pageNumber: 1,
      index: 0,
      text: 'Funding',
      rect: { x: 0.06, y: 0.4, w: 0.08, h: 0.018 },
      fontSize: 0.012,
      role: 'heading1' as const,
      columnIndex: 0,
      alignment: 'left' as const,
    },
    {
      id: 'p1-b1',
      pageNumber: 1,
      index: 1,
      text: 'This study was supported by the German Research Foundation grant.',
      rect: { x: 0.06, y: 0.43, w: 0.41, h: 0.05 },
      fontSize: 0.011,
      role: 'body' as const,
      columnIndex: 0,
    },
    {
      id: 'p1-b2',
      pageNumber: 1,
      index: 2,
      text: 'Right column reference text.',
      rect: { x: 0.53, y: 0.39, w: 0.40, h: 0.08 },
      fontSize: 0.011,
      role: 'reference' as const,
      columnIndex: 1,
    },
  ];
  const widths = computeAvailableWidthByBlock(blocks, []);
  const fundingBox = widths.get('p1-b0');
  assert.ok(fundingBox);
  assert.equal(fundingBox.x, 0.06);
  assert.equal(fundingBox.w >= 0.40, true, 'narrow heading should expand to match its column width');
  assert.equal(fundingBox.x + fundingBox.w <= 0.53 - 0.005, true, 'must not cross into right column');

  // With a visual sitting to the right at x=0.35 on the same row, heading clamps cleanly before it
  const clamped = computeAvailableWidthByBlock(blocks, [
    { id: 'v1', pageNumber: 1, kind: 'figure', rect: { x: 0.35, y: 0.38, w: 0.14, h: 0.10 } },
  ]);
  const clampedBox = clamped.get('p1-b0');
  assert.ok(clampedBox);
  assert.equal(clampedBox.x + clampedBox.w <= 0.35 - 0.005, true);
});

test('inline subscripts and statistical expressions stay inside one translatable Results body block', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Results', 45, 95, 380, 10, { isBold: true, fontName: 'Helvetica-Bold' }),
    mkSpan('We studied 461 pwMS (age = 37.2 ± 10.6 years, F/M = 324/137), corresponding to 1,235 visits and', 45, 520, 398, 9),
    // Lowered subscript FWE inside prose line
    mkSpan('hubs, while morphometric similarity was extensively disrupted (p', 45, 330, 411, 9),
    mkSpan('FWE', 331, 348, 415, 5.5),
    mkSpan('< 0.01). EDSS was related', 350, 490, 411, 9),
    mkSpan('to frontothalamic disconnection (p', 45, 195, 424, 9),
    mkSpan('FWE', 196, 212, 428, 5.5),
    mkSpan('< 0.01) and disrupted similarity around the left perisylvian', 214, 520, 424, 9),
    mkSpan('disconnection predicted long-term CDP (accuracy = 59% [58-60], ρ = 0.07, p = 0.02 and p < 0.001).', 45, 515, 437, 9),
  ];

  const [page] = buildDocumentLayout([mkPage(1, spans)], []);
  const blocks = page.blocks ?? [];
  const resHeading = blocks.find((b) => b.text === 'Results');
  const resBodies = blocks.filter((b) => b.text.includes('461 pwMS') || b.text.includes('EDSS was related') || b.text.includes('59%'));
  assert.ok(resHeading);
  assert.equal(resHeading.role, 'heading1');
  assert.equal(resBodies.length, 1, 'Results paragraph with subscripts must remain one single block');
  assert.equal(resBodies[0].role, 'body');
  assert.equal(resBodies[0].translatable, true);
  assert.equal(resBodies[0].text.includes('FWE'), true);
  assert.equal(resBodies[0].text.includes('59%'), true);
  assert.equal((page.visuals ?? []).some((v) => v.kind === 'formula'), false);
});

test('structured abstract subheading Background and Objectives stays separate from paragraph below', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Abstract', 45, 100, 200, 11, { isBold: true, fontName: 'Helvetica-Bold' }),
    mkSpan('Background and Objectives', 45, 190, 220, 9.5, { fontName: 'Helvetica-Demi' }),
    mkSpan('Although multiple sclerosis can be conceptualized as a network disorder, brain network analyses require advanced MRI.', 45, 520, 234, 9.5, { fontName: 'Times-Roman' }),
    mkSpan('Using conventional MRI, we assessed cross-sectional and longitudinal structural disconnection in people with MS.', 45, 510, 247, 9.5, { fontName: 'Times-Roman' }),
  ];

  const [page] = buildDocumentLayout([mkPage(1, spans)], []);
  const blocks = page.blocks ?? [];
  const bg = blocks.find((b) => b.text === 'Background and Objectives');
  const body = blocks.find((b) => b.text.includes('Although multiple sclerosis'));
  assert.ok(bg && body);
  assert.equal(bg.role, 'heading1');
  assert.equal(body.translatable, true);
  assert.equal(blocks.some((b) => b.text.includes('Background and Objectives') && b.text.includes('Although multiple')), false);
});

test('Neurology page-1 15-author list, Correspondence, affiliations, Open Access badge, and copyright are protected', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('RESEARCH ARTICLE   OPEN ACCESS', 45, 220, 35, 7.5, { isBold: true }),
    mkSpan('Conventional MRI-Based Structural Disconnection and Morphometric Similarity', 45, 420, 75, 18, { isBold: true }),
    mkSpan('Networks and Their Clinical Correlates in Multiple Sclerosis', 45, 390, 98, 18, { isBold: true }),
    // Long multi-author list (>350 chars with numeric superscripts)
    mkSpan('Mario Tranfa, 1,2 Maria Petracca, 3,4 Marcello Moccia, 4,5 Alessandra Scaravilli, 1 Frederik Barkhof, 2,6,7,8', 45, 405, 140, 8),
    mkSpan('Vincenzo Brescia Morra, 9 Antonio Carotenuto, 9 Sara Collorone, 6 Andrea Elefante, 1 Fabrizia Falco, 9', 45, 405, 150, 8),
    mkSpan('Roberta Lanzillo, 9 Luigi Lorenzini, 7 Menno M. Schoonheim, 10 Ahmed T. Toosy, 6 Arturo Brunetti, 1', 45, 405, 160, 8),
    mkSpan('Sirio Cocozza, 1 Mario Quarantelli, 11 and Giuseppe Pontillo 1,2,8,10', 45, 360, 170, 8),
    // Correspondence without colon + email
    mkSpan('Correspondence', 440, 520, 140, 8, { isBold: true }),
    mkSpan('Dr. Pontillo', 440, 495, 150, 7.5),
    mkSpan('g.pontillo@ucl.ac.uk', 440, 535, 160, 7.5),
    // Journal DOI line
    mkSpan('Neurology® 2025;104:e213349. doi:10.1212/WNL.0000000000213349', 45, 310, 195, 7.5),
    // Body prose so doc median font = 9.5
    mkSpan('We evaluated structural disconnection and morphometric similarity networks across a large longitudinal cohort of multiple sclerosis patients.', 45, 530, 310, 9.5),
    mkSpan('Both metrics showed progressive worsening over time and predicted confirmed disability progression independently of lesion volume.', 45, 530, 323, 9.5),
    // Bottom 11-institution affiliations block
    mkSpan('1Department of Advanced Biomedical Sciences, University Federico II, Naples, Italy; 2Department of Radiology and Nuclear Medicine, MS Center Amsterdam,', 45, 540, 680, 6.5),
    mkSpan('Amsterdam UMC, Vrije Universiteit Amsterdam, The Netherlands; 3Department of Human Neurosciences, Sapienza University of Rome, Italy; 4Institute of', 45, 540, 689, 6.5),
    mkSpan('Biostructure and Bioimaging, National Research Council, Naples, Italy; 5Queen Square MS Centre, Department of Neuroinflammation, UCL, London, UK.', 45, 540, 698, 6.5),
    // APC + CC-BY + Wolters Kluwer copyright
    mkSpan('The Article Processing Charge was funded by UCL.', 45, 250, 725, 6.5),
    mkSpan('This is an open access article distributed under the terms of the Creative Commons Attribution License 4.0 (CCBY).', 45, 500, 740, 6.5),
    mkSpan('Copyright © 2025 The Author(s). Published by Wolters Kluwer Health, Inc. on behalf of the American Academy of Neurology.', 45, 520, 755, 6.5),
  ];

  const [page] = buildDocumentLayout([mkPage(1, spans)], []);
  const blocks = page.blocks ?? [];
  const mustProtect = [
    'Mario Tranfa',
    'g.pontillo@ucl.ac.uk',
    '10.1212/WNL',
    'Department of Advanced Biomedical Sciences',
    'Article Processing Charge',
    'Creative Commons Attribution',
    'Wolters Kluwer Health',
  ];
  for (const needle of mustProtect) {
    const found = blocks.find((b) => b.text.includes(needle));
    assert.ok(found, `expected block containing "${needle}"`);
    assert.equal(found.translatable, false, `block "${needle}" must be protected`);
  }
  const badge = blocks.find((b) => b.text.includes('RESEARCH ARTICLE'));
  if (badge) assert.equal(badge.translatable, false, 'OPEN ACCESS badge must be protected');
});

test('computeAvailableWidthByBlock keeps multi-line title at its original width instead of expanding into sidebar', () => {
  const blocks = [
    {
      id: 'p1-b0',
      pageNumber: 1,
      index: 0,
      text: 'Conventional MRI-Based Structural Disconnection and Morphometric Similarity Networks',
      rect: { x: 0.06, y: 0.09, w: 0.62, h: 0.07 },
      fontSize: 0.022,
      role: 'title' as const,
    },
    {
      id: 'p1-b1',
      pageNumber: 1,
      index: 1,
      text: 'Main body prose spanning full page width below the header.',
      rect: { x: 0.06, y: 0.30, w: 0.88, h: 0.12 },
      fontSize: 0.011,
      role: 'body' as const,
    },
  ];
  const widths = computeAvailableWidthByBlock(blocks, []);
  const titleBox = widths.get('p1-b0');
  assert.ok(titleBox);
  assert.equal(titleBox.w, 0.62, 'title must preserve original width');
});

test('computeFloatingPopupPosition anchors bottom-right of cursor and clamps cleanly on edges and mobile', () => {
  // Normal center placement: strictly bottom-right of cursor with offset 12
  assert.deepEqual(computeFloatingPopupPosition(400, 300, 360, 200, 1440, 900), { left: 412, top: 312 });

  // Near right edge: flips left of cursor and stays inside viewport margin
  const nearRight = computeFloatingPopupPosition(1300, 300, 360, 200, 1440, 900);
  assert.equal(nearRight.left, 1300 - 360 - 12);
  assert.equal(nearRight.top, 312);

  // Near bottom edge: flips above cursor
  const nearBottom = computeFloatingPopupPosition(400, 820, 360, 200, 1440, 900);
  assert.equal(nearBottom.left, 412);
  assert.equal(nearBottom.top, 820 - 200 - 12);

  // Narrow mobile viewport (390px): clamped within [12, 378]
  const mobile = computeFloatingPopupPosition(250, 700, 360, 220, 390, 844);
  assert.equal(mobile.left >= 12 && mobile.left + 360 <= 390 - 12, true);
  assert.equal(mobile.top >= 12 && mobile.top + 220 <= 844 - 12, true);
});

test('bold and arXiv-style space-separated page-1 author lists are protected as author (never heading or body)', () => {
  const spans: RichViewportSpan[] = [
    mkSpan('Attention Is All You Need With Scalable Multi-Head Architectures', 50, 530, 80, 18, { isBold: true }),
    mkSpan('Ashish Vaswani* Noam Shazeer* Niki Parmar* Jakob Uszkoreit*', 70, 510, 128, 10, { isBold: true }),
    mkSpan('Abstract', 50, 105, 168, 11, { isBold: true }),
    mkSpan('The dominant sequence transduction models are based on complex recurrent or convolutional neural networks in an encoder-decoder setup.', 50, 540, 188, 9.5),
    mkSpan('We propose a new simple network architecture based solely on attention mechanisms dispensing with recurrence entirely.', 50, 540, 202, 9.5),
  ];
  const [page] = buildDocumentLayout([mkPage(1, spans)], []);
  const authors = (page.blocks ?? []).find((b) => b.text.includes('Ashish Vaswani'));
  assert.ok(authors);
  assert.equal(authors.role, 'author');
  assert.equal(authors.translatable, false);

  const boldCommaSpans: RichViewportSpan[] = [
    mkSpan('Conventional MRI-Based Structural Disconnection in Multiple Sclerosis', 50, 530, 80, 18, { isBold: true }),
    mkSpan('Mario Tranfa, Maria Petracca, and Giuseppe Pontillo.', 50, 400, 128, 10, { isBold: true }),
    mkSpan('Abstract', 50, 105, 168, 11, { isBold: true }),
    mkSpan('Multiple sclerosis involves both focal demyelinating lesions and diffuse network disconnection across cortical and subcortical hubs.', 50, 540, 188, 9.5),
  ];
  const [page2] = buildDocumentLayout([mkPage(1, boldCommaSpans)], []);
  const authors2 = (page2.blocks ?? []).find((b) => b.text.includes('Mario Tranfa'));
  assert.ok(authors2);
  assert.equal(authors2.role, 'author');
  assert.equal(authors2.translatable, false);
});

test('inline subscript/superscript markup and bullet list separation match Bohrium Academic formatting', () => {
  const spans: RichViewportSpan[] = [
    // Line with subscript d_{k} and superscript footnote ^{4}
    mkSpan('We scale dot products by d', 50, 175, 100, 10),
    mkSpan('k', 176, 181, 104, 6),
    mkSpan('to avoid vanishing gradients', 185, 330, 100, 10),
    mkSpan('4', 331, 335, 96, 6),
    // Separate bullet list items must NOT merge into one giant blob
    mkSpan('• In encoder-decoder attention layers, queries come from the previous decoder layer.', 55, 510, 140, 9.5),
    mkSpan('• The encoder contains self-attention layers over the output of the previous layer.', 55, 510, 156, 9.5),
  ];

  const [page] = buildDocumentLayout([mkPage(5, spans)], []);
  const blocks = page.blocks ?? [];
  const mathLine = blocks.find((b) => b.text.includes('dot products'));
  assert.ok(mathLine);
  assert.equal(mathLine.text.includes('d_{k}'), true);
  assert.equal(mathLine.text.includes('^{4}'), true);

  const bullet1 = blocks.find((b) => b.text.includes('encoder-decoder attention'));
  const bullet2 = blocks.find((b) => b.text.includes('encoder contains self-attention'));
  assert.ok(bullet1 && bullet2);
  assert.notEqual(bullet1.id, bullet2.id, 'bullet items must stay separate blocks');
});

test('pickInkColorFromSamples preserves dark red ink and defaults regular black text to charcoal', () => {
  const white: [number, number, number] = [255, 255, 255];
  const redInk: Array<[number, number, number]> = [
    [165, 32, 32],
    [162, 30, 30],
    [168, 35, 33],
    [255, 255, 255],
    [255, 255, 255],
  ];
  assert.equal(pickInkColorFromSamples(white, redInk), 'rgb(165,32,32)');

  const blackInk: Array<[number, number, number]> = [
    [20, 20, 20],
    [35, 35, 35],
    [15, 15, 15],
    [255, 255, 255],
  ];
  assert.equal(pickInkColorFromSamples(white, blackInk), '#141414');
});

test('parseAcademicTextSegments parses d_{k}, W_{i}^{Q}, and standalone ^{4} safely', () => {
  const segs = parseAcademicTextSegments('缩放因子 d_{k}、矩阵 W_{i}^{Q} 以及脚注^{4}。');
  assert.deepEqual(segs, [
    { kind: 'text', value: '缩放因子 ' },
    { kind: 'math', base: 'd', sub: 'k' },
    { kind: 'text', value: '、矩阵 ' },
    { kind: 'math', base: 'W', sub: 'i', sup: 'Q' },
    { kind: 'text', value: ' 以及脚注' },
    { kind: 'sup', value: '4' },
    { kind: 'text', value: '。' },
  ]);
});

test('multi-page docGutterRatio never splits full-width Results, Affiliations, or Glossary lines across x=50%', () => {
  // PAGE_W = 595, midpoint x ≈ 297.5
  const page1Spans: RichViewportSpan[] = [
    // Title
    mkSpan('Conventional MRI-Based Structural Disconnection in Multiple Sclerosis', 42, 540, 62, 18, { isBold: true }),
    // Authors + Correspondence
    mkSpan('Mario Tranfa, 1,2 Maria Petracca, 3,4 and Giuseppe Pontillo 1,2', 42, 360, 96, 8.5),
    mkSpan('Correspondence: Dr. Pontillo g.pontillo@ucl.ac.uk', 400, 550, 96, 8.5),
    // Results heading
    mkSpan('Results', 42, 92, 240, 11, { isBold: true }),
    // Full-width Results lines where subscript p_{FWE} crosses x=297.5 with a tiny 1px gap
    mkSpan('We studied 461 pwMS and 55 healthy controls with longitudinal clinical follow-up available for 285 pwMS.', 42, 540, 260, 9.5),
    mkSpan('Morphometric similarity was extensively disrupted (', 42, 290, 275, 9.5),
    mkSpan('p', 290.5, 296.5, 275, 9.5, { isItalic: true }),
    mkSpan('FWE', 297.5, 310, 279, 6.2),
    mkSpan('< 0.01) across cortical sensory and association hubs.', 311, 540, 275, 9.5),
    mkSpan('EDSS correlated with frontothalamic disconnection and SDMT with cortico-subcortical disconnection.', 42, 540, 290, 9.5),
    mkSpan('Longitudinally, structural disconnection progressed while baseline disconnection predicted long-term CDP (p = 0.03).', 42, 540, 305, 9.5),
    // Full-width bottom Affiliations with superscripts right at x=297.5
    mkSpan('1', 42, 46, 650, 5.5),
    mkSpan('Department of Advanced Biomedical Sciences, University Federico II, Naples, Italy;', 47, 295, 652, 7),
    mkSpan('2', 297, 301, 650, 5.5),
    mkSpan('Department of Radiology, Amsterdam UMC, Vrije Universiteit, Amsterdam;', 302, 545, 652, 7),
    mkSpan('3', 42, 46, 663, 5.5),
    mkSpan('Department of Neurosciences, Sapienza University of Rome, Italy;', 47, 295, 665, 7),
    mkSpan('4', 297, 301, 663, 5.5),
    mkSpan('Department of Human Neurosciences, Institute of Bioimaging, National Research Council, Naples.', 302, 545, 665, 7),
  ];

  const page2Spans: RichViewportSpan[] = [
    // Full-width Glossary heading + 6-line Glossary where line 6 splits VIS = visual; | WM = white matter. at x=297.5
    mkSpan('Glossary', 42, 102, 80, 12, { isBold: true }),
    mkSpan('BPF = brain parenchymal fraction; CDP = confirmed disability progression; CONT = control network; CV = cross-validation;', 42, 545, 102, 8.5),
    mkSpan('DAN = dorsal attention network; DD = disease duration; DMN = default mode network; EDSS = Expanded Disability Status;', 42, 545, 114, 8.5),
    mkSpan('FLAIR = fluid-attenuated inversion recovery; FWE = family-wise error; GM = gray matter; HC = healthy control;', 42, 545, 126, 8.5),
    mkSpan('MIND = morphometric inverse divergence; MPRAGE = magnetization-prepared rapid acquisition gradient echo sequence;', 42, 545, 138, 8.5),
    mkSpan('NBS = network-based statistics; pwMS = people with MS; SDMT = Symbol Digit Modalities Test; SM = somatomotor network;', 42, 545, 150, 8.5),
    mkSpan('TE = echo time; TI = inversion time; TLV = total lesion volume; TR = repetition time; VAN = ventral attention; VIS = visual;', 42, 295.5, 162, 8.5),
    mkSpan('WM = white matter.', 298.5, 385, 162, 8.5, { isBold: true }),
    // Genuine 2-column body below Glossary establishing a clear 24pt gutter centered near x=297.5
    ...Array.from({ length: 8 }, (_, i) =>
      mkSpan(`Left column body sentence number ${i + 1} discussing MRI disconnection findings.`, 42, 284, 240 + i * 16, 9.5),
    ),
    ...Array.from({ length: 8 }, (_, i) =>
      mkSpan(`Right column body sentence number ${i + 1} discussing cortical hub topology.`, 311, 550, 240 + i * 16, 9.5),
    ),
  ];

  // Page 3 establishes docGutterRatio ≈ 0.50 across >= 2 pages
  const page3Spans: RichViewportSpan[] = [
    ...Array.from({ length: 12 }, (_, i) =>
      mkSpan(`Page three left column sentence number ${i + 1} on morphometric similarity.`, 42, 284, 120 + i * 16, 9.5),
    ),
    ...Array.from({ length: 12 }, (_, i) =>
      mkSpan(`Page three right column sentence number ${i + 1} on clinical disability.`, 311, 550, 120 + i * 16, 9.5),
    ),
  ];

  const pages = buildDocumentLayout(
    [mkPage(1, page1Spans), mkPage(2, page2Spans), mkPage(3, page3Spans)],
    [],
  );

  // Page 1 assertions
  const p1Blocks = pages[0].blocks ?? [];
  const resultsBody = p1Blocks.find((b) => b.text.includes('We studied 461 pwMS'));
  assert.ok(resultsBody, 'Expected Results body block on page 1');
  assert.equal(resultsBody.role, 'body');
  assert.equal(resultsBody.translatable, true);
  assert.ok(resultsBody.text.includes('p_{FWE}'), `Expected subscript p_{FWE} intact in: ${resultsBody.text}`);
  assert.ok(
    resultsBody.text.includes('disconnection predicted long-term CDP'),
    `Expected final Results line merged into same block: ${resultsBody.text}`,
  );
  assert.equal(
    p1Blocks.filter((b) => b.text.includes('FWE') && b.role === 'body').length,
    1,
    'Results paragraph must not fragment around x=50%',
  );

  const affilBlock = p1Blocks.find((b) => b.text.includes('Department of Advanced Biomedical Sciences'));
  assert.ok(affilBlock, 'Expected bottom Affiliations block on page 1');
  assert.equal(affilBlock.role, 'author');
  assert.equal(affilBlock.translatable, false);

  // Page 2 assertions
  const p2Blocks = pages[1].blocks ?? [];
  const glossaryBlock = p2Blocks.find((b) => b.text.includes('BPF = brain parenchymal fraction'));
  assert.ok(glossaryBlock, 'Expected Glossary block on page 2');
  assert.equal(glossaryBlock.role, 'glossary');
  assert.equal(glossaryBlock.translatable, true);
  assert.ok(glossaryBlock.text.includes('WM = white matter.'), `Expected WM = white matter. merged into Glossary: ${glossaryBlock.text}`);
  const line6TopNorm = 162 / PAGE_H;
  const line6BottomNorm = (162 + 8.5) / PAGE_H;
  assert.ok(
    glossaryBlock.rect.y + glossaryBlock.rect.h >= line6BottomNorm - 0.002 && glossaryBlock.rect.y <= line6TopNorm,
    `Glossary rect must cover all 6 lines (got y=${glossaryBlock.rect.y}, h=${glossaryBlock.rect.h}, line6Bottom=${line6BottomNorm})`,
  );

  const twoColLeft = p2Blocks.filter((b) => b.text.includes('Left column body sentence'));
  const twoColRight = p2Blocks.filter((b) => b.text.includes('Right column body sentence'));
  assert.ok(twoColLeft.length >= 1 && twoColRight.length >= 1, '2-column body below Glossary must still split cleanly');
  assert.notEqual(twoColLeft[0].columnIndex, twoColRight[0].columnIndex, 'Left and right columns must keep distinct columnIndex');
});

test('shaded prose callout box bounded by horizontal rules is not misclassified as a table', () => {
  const calloutSpans: RichViewportSpan[] = [
    mkSpan('Background and Objectives', 48, 220, 180, 11, { isBold: true }),
    mkSpan('Although multiple sclerosis can be conceptualized as a network disorder, brain network analyses typically require advanced MRI sequences.', 48, 540, 200, 9.5),
    mkSpan('Using conventional MRI acquired in routine clinical care, we evaluated cross-sectional and longitudinal structural disconnection networks.', 48, 540, 216, 9.5),
    mkSpan('We further examined how network disruption relates to physical disability, cognitive decline, and long-term confirmed progression.', 48, 540, 232, 9.5),
  ];

  const primitives: PageGraphicPrimitives = {
    imageRects: [],
    hRules: [
      { y: 174 / PAGE_H, x1: 42 / PAGE_W, x2: 550 / PAGE_W },
      { y: 252 / PAGE_H, x1: 42 / PAGE_W, x2: 550 / PAGE_W },
    ],
    vRules: [],
    shadedBoxes: [
      { x: 42 / PAGE_W, y: 174 / PAGE_H, w: 508 / PAGE_W, h: 78 / PAGE_H },
    ],
  };

  const blocks = clusterViewportSpansToBlocks(calloutSpans, PAGE_W, PAGE_H, 1);
  const visuals = detectVisualAnchorsFromPrimitives(1, PAGE_W, PAGE_H, calloutSpans, blocks, primitives);
  assert.equal(visuals.filter((v) => v.kind === 'table').length, 0, 'Prose callout box must not be flagged as a table');

  const pages = buildDocumentLayout([mkPage(1, calloutSpans, primitives)], []);
  const prose = (pages[0].blocks ?? []).find((b) => b.text.includes('Although multiple sclerosis'));
  assert.ok(prose, 'Expected prose inside shaded callout');
  assert.equal(prose.translatable, true);
});
