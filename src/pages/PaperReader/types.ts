import type {
  GlossaryTerm,
  MindMapNode,
  PaperGlossary,
  PaperSourceType,
  ReaderGuide,
} from '../../../shared/reader-validation';

export type { GlossaryTerm, PaperGlossary };

export type AnnotationColor = 'cobalt' | 'emerald' | 'amber' | 'rose';
export type AnnotationType = 'highlight' | 'underline' | 'note';
export type ReaderViewMode = 'pdf' | 'hifi' | 'bilingual';
export type RightPanelTab = 'ai' | 'translate' | 'mindmap' | 'notes';
export type LeftDrawerTab = 'outline' | 'thumbnails' | 'search' | 'notes';

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type BlockRole =
  | 'title'
  | 'heading'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'abstract'
  | 'body'
  | 'caption'
  | 'footnote'
  | 'appendix_heading'
  | 'glossary'
  | 'author'
  | 'header_footer'
  | 'formula'
  | 'table_cell'
  | 'figure_label'
  | 'reference'
  | 'skip';

export type ProtectReason =
  | 'author'
  | 'header_footer'
  | 'formula'
  | 'table'
  | 'figure_label'
  | 'reference'
  | 'metadata';

export interface PageTextBlock {
  id: string;
  pageNumber: number;
  index: number;
  text: string;
  rect: NormalizedRect;
  fontSize: number;
  role?: BlockRole;
  translatable?: boolean;
  protectReason?: ProtectReason;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  alignment?: 'left' | 'center' | 'right' | 'justify';
  lineHeightRatio?: number;
  columnIndex?: number;
  continuationOfBlockId?: string;
  continuedByBlockId?: string;
  lineRects?: NormalizedRect[];
  sourceLines?: string[];
  inkHex?: string;
  layoutSource?: 'struct-tree' | 'geometric' | 'ai-audited';
}

export interface PageVisualAnchor {
  id: string;
  pageNumber: number;
  kind: 'figure' | 'table' | 'formula';
  rect: NormalizedRect;
  captionBlockId?: string;
  label?: string;
}

export interface PageTextData {
  pageNumber: number;
  text: string;
  paragraphs: string[];
  blocks?: PageTextBlock[];
  visuals?: PageVisualAnchor[];
  blocksVersion?: number;
  hasStructTree?: boolean;
  aiAudited?: boolean;
}

export interface OutlineNode {
  id: string;
  title: string;
  page?: number;
  children: OutlineNode[];
}

export interface StoredPaper {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  abstract?: string;
  source: PaperSourceType;
  pageCount: number;
  lastPage: number;
  lastReadAt: string;
  createdAt: string;
  updatedAt?: string;
  bibtex: string;
  pdfBlob?: Blob;
  extractedPages?: PageTextData[];
}

export interface PaperAnnotation {
  id: string;
  paperId: string;
  page: number;
  type: AnnotationType;
  color: AnnotationColor;
  quote: string;
  note: string;
  rects: NormalizedRect[];
  createdAt: string;
  updatedAt: string;
}

export interface BilingualParagraph {
  index: number;
  blockId?: string;
  source: string;
  translation: string;
}

export interface ReaderChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  quote?: string;
  createdAt: string;
}

export type BlockTranslationStatus = 'idle' | 'queued' | 'translating' | 'done' | 'error';
export type BilingualDisplayMode = 'mirror' | 'structured';
export type StructuredDensity = 'zh-only' | 'en-zh';

export interface BlockTranslationEntry {
  blockId: string;
  sourceHash: string;
  source: string;
  translation: string;
  status: BlockTranslationStatus;
  error?: string;
  manualOverride?: boolean;
  updatedAt: string;
}

export interface PaperAiArtifacts {
  paperId: string;
  glossary?: PaperGlossary;
  guide?: ReaderGuide;
  mindMap?: MindMapNode;
  bilingualPages: Record<number, BilingualParagraph[]>;
  translationsByBlockId?: Record<string, BlockTranslationEntry>;
  layoutVersion?: number;
  chatMessages: ReaderChatMessage[];
  updatedAt: string;
}

export interface SamplePaperPreset {
  id: string;
  identifier: string;
  title: string;
  authors: string;
  venue: string;
  year: number;
  tag: string;
}

export const SAMPLE_PAPERS: SamplePaperPreset[] = [
  {
    id: 'sample-attention',
    identifier: '1706.03762',
    title: 'Attention Is All You Need',
    authors: 'Vaswani et al.',
    venue: 'NeurIPS · arXiv:1706.03762',
    year: 2017,
    tag: 'Transformer',
  },
  {
    id: 'sample-plos-hiit',
    identifier: '10.1371/journal.pone.0271845',
    title: 'Effects of high-intensity interval training on physical morphology, cardiorespiratory fitness and metabolic risk factors of cardiovascular disease in children and adolescents',
    authors: 'Jie Men, ..., Junli Wang',
    venue: 'PLoS ONE · DOI:10.1371/journal.pone.0271845',
    year: 2023,
    tag: 'Meta-Analysis',
  },
];
