import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  Check,
  ChevronsUpDown,
  Copy,
  Download,
  Languages,
  Loader2,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { hashSourceText } from '../../../../shared/text-protection';
import type { PdfDocumentProxy } from '../../../lib/pdfEngine';
import { downloadMarkdownFile, exportBilingualMarkdown } from '../../../lib/bilingualExport';
import type {
  BilingualParagraph,
  BlockRole,
  BlockTranslationEntry,
  PageTextBlock,
  PageTextData,
  PaperGlossary,
} from '../types';
import { MirrorPageSheet } from './MirrorPageSheet';

const PROTECTED_ROLES = new Set<BlockRole>([
  'author',
  'header_footer',
  'formula',
  'table_cell',
  'figure_label',
  'reference',
  'skip',
]);

interface BilingualViewProps {
  pdfDoc: PdfDocumentProxy;
  pagesText: PageTextData[];
  currentPage: number;
  jumpRequest: { page: number; nonce: number } | null;
  bilingualPages: Record<number, BilingualParagraph[]>;
  glossary?: PaperGlossary;
  isTranslatingPage: number | null;
  activeTranslatingPages?: Set<number>;
  fullTranslateProgress: { done: number; total: number } | null;
  translatablePageCount?: number;
  refStart?: { pageNumber: number; blockIndex: number } | null;
  translateError: string | null;
  onVisiblePageChange: (page: number) => void;
  onTranslatePage: (pageNumber: number) => void;
  onTranslateAll: () => void;
  onCancelTranslateAll: () => void;
  onOpenGlossary: () => void;
  onJumpToPdfPage: (pageNumber: number) => void;
  // Wave-3 optional props with safe uncontrolled fallbacks
  translationsByBlockId?: Record<string, BlockTranslationEntry>;
  onRetryBlock?: (block: PageTextBlock) => void;
  onRetryFailedBlocks?: () => void;
  paperTitle?: string;
  isScannedPdf?: boolean;
  fallbackReason?: string | null;
  onRetryHiFi?: () => void;
}

type MirrorZoom = 'fit' | '100' | '125' | '150';

export const BilingualView: React.FC<BilingualViewProps> = ({
  pdfDoc,
  pagesText,
  currentPage,
  jumpRequest,
  bilingualPages,
  glossary,
  isTranslatingPage,
  activeTranslatingPages,
  fullTranslateProgress,
  translatablePageCount,
  refStart,
  translateError,
  onVisiblePageChange,
  onTranslatePage,
  onTranslateAll,
  onCancelTranslateAll,
  onOpenGlossary,
  onJumpToPdfPage,
  translationsByBlockId,
  onRetryBlock,
  onRetryFailedBlocks,
  paperTitle,
  isScannedPdf = false,
  fallbackReason,
  onRetryHiFi,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());

  const [mirrorZoom, setMirrorZoom] = useState<MirrorZoom>('fit');
  const [translatedOnly, setTranslatedOnly] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [activeBlock, setActiveBlock] = useState<PageTextBlock | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Strict blockId-keyed translation map (NEVER falls back to array index).
  const effectiveTranslationsByBlockId = useMemo<Record<string, BlockTranslationEntry>>(() => {
    if (translationsByBlockId) return translationsByBlockId;
    const derived: Record<string, BlockTranslationEntry> = {};
    for (const paragraphs of Object.values(bilingualPages)) {
      for (const item of paragraphs) {
        if (!item.blockId) continue;
        derived[item.blockId] = {
          blockId: item.blockId,
          sourceHash: hashSourceText(item.source),
          source: item.source,
          translation: item.translation,
          status: item.translation.trim() ? 'done' : 'idle',
          updatedAt: '',
        };
      }
    }
    return derived;
  }, [translationsByBlockId, bilingualPages]);

  const registerPageRef = useCallback((page: number, el: HTMLDivElement | null) => {
    if (el) pageRefs.current.set(page, el);
    else pageRefs.current.delete(page);
  }, []);

  const scrollToMirrorPage = useCallback((page: number) => {
    const root = scrollRef.current;
    const target = pageRefs.current.get(page);
    if (!root || !target) return;
    const top = target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 12;
    root.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!jumpRequest) return;
    scrollToMirrorPage(jumpRequest.page);
  }, [jumpRequest, scrollToMirrorPage]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        const topEntry = visible[0];
        if (topEntry) {
          const page = Number(topEntry.target.getAttribute('data-bilingual-page'));
          if (page >= 1) onVisiblePageChange(page);
        }
      },
      { root, threshold: [0.15, 0.45] },
    );
    for (const el of pageRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [pdfDoc.numPages, onVisiblePageChange]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Ignore clipboard restrictions.
    }
  };

  const docMedianBodyFont = useMemo(() => {
    const allBody = pagesText
      .flatMap((p) => p.blocks ?? [])
      .filter((b) => b.role === 'body' || b.role === 'abstract' || (!b.role && b.text.length >= 40));
    const longProse = allBody.filter((b) => b.text.length >= 160);
    const source = longProse.length >= 3 ? longProse : allBody;
    const bodySizes = source.map((b) => b.fontSize).sort((a, b) => a - b);
    return bodySizes.length ? bodySizes[Math.floor(bodySizes.length / 2)] : 0.0115;
  }, [pagesText]);

  const translatedPageNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const page of pagesText) {
      const hasValidBlock = (page.blocks ?? []).some((b) => {
        const entry = effectiveTranslationsByBlockId[b.id];
        return Boolean(
          entry
          && entry.status === 'done'
          && entry.translation.trim()
          && entry.sourceHash === hashSourceText(b.text),
        );
      });
      if (hasValidBlock) set.add(page.pageNumber);
    }
    return set;
  }, [pagesText, effectiveTranslationsByBlockId]);

  const failedCount = useMemo(() => {
    let count = 0;
    for (const page of pagesText) {
      for (const b of page.blocks ?? []) {
        if (b.translatable === false || (b.role && PROTECTED_ROLES.has(b.role))) continue;
        if (effectiveTranslationsByBlockId[b.id]?.status === 'error') count++;
      }
    }
    return count;
  }, [pagesText, effectiveTranslationsByBlockId]);

  const targetTotal = translatablePageCount ?? pdfDoc.numPages;
  const translatedCount = Math.min(targetTotal, translatedPageNumbers.size);
  const currentPageData = pagesText.find((p) => p.pageNumber === currentPage);
  const currentHasTranslatable = Boolean(
    currentPageData?.blocks?.some(
      (b) => b.translatable !== false && !(b.role && PROTECTED_ROLES.has(b.role)),
    ),
  );
  const currentHasReferences = Boolean(currentPageData?.blocks?.some((b) => b.role === 'reference'));
  const currentIsReferencesOnly = !currentHasTranslatable && (
    currentHasReferences
    || Boolean(refStart && (currentPage > refStart.pageNumber || (currentPage === refStart.pageNumber && refStart.blockIndex === 0)))
  );
  const termCount = glossary?.terms.length ?? 0;

  const activeEntry = activeBlock ? effectiveTranslationsByBlockId[activeBlock.id] : undefined;
  const activeBlockTranslation =
    activeBlock && activeEntry?.translation?.trim() && activeEntry.sourceHash === hashSourceText(activeBlock.text)
      ? activeEntry.translation.trim()
      : undefined;

  const handleExportMarkdown = useCallback(() => {
    const title = paperTitle?.trim() || 'Paper Translation';
    const density = translatedOnly ? 'zh-only' : 'en-zh';
    const md = exportBilingualMarkdown(title, pagesText, effectiveTranslationsByBlockId, density);
    downloadMarkdownFile(`${title}-${density}.md`, md);
  }, [paperTitle, pagesText, effectiveTranslationsByBlockId, translatedOnly]);

  const zoomWidthStyle: React.CSSProperties = translatedOnly
    ? (mirrorZoom === 'fit'
        ? { maxWidth: '820px' }
        : { width: mirrorZoom === '100' ? '760px' : mirrorZoom === '125' ? '920px' : '1100px' })
    : (mirrorZoom === 'fit'
        ? { maxWidth: '1480px' }
        : { width: mirrorZoom === '100' ? '1180px' : mirrorZoom === '125' ? '1460px' : '1740px' });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-ts-hairline/65 bg-ts-surface-elevated/35">
      {/* Top sticky control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ts-hairline/70 bg-ts-surface/75 px-3 py-2 backdrop-blur-md">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <div className="relative inline-flex items-center">
            <select
              aria-label="跳转页码"
              value={currentPage}
              onChange={(e) => {
                const targetPage = Number(e.target.value);
                onVisiblePageChange(targetPage);
                scrollToMirrorPage(targetPage);
              }}
              className="h-8 cursor-pointer appearance-none rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 pl-3 pr-7 font-mono text-xs text-ts-ink"
            >
              {Array.from({ length: pdfDoc.numPages }, (_, i) => i + 1).map((num) => (
                <option key={num} value={num}>
                  p.{num} / {pdfDoc.numPages} {translatedPageNumbers.has(num) ? '· ✓' : ''}
                </option>
              ))}
            </select>
            <ChevronsUpDown size={11} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
          </div>

          <div className="relative inline-flex items-center">
            <select
              aria-label="缩放比例"
              value={mirrorZoom}
              onChange={(e) => setMirrorZoom(e.target.value as MirrorZoom)}
              className="h-8 cursor-pointer appearance-none rounded-full border border-ts-hairline/75 bg-ts-surface-elevated/70 pl-3 pr-7 text-xs text-ts-ink"
            >
              <option value="fit">适应宽度</option>
              <option value="100">100%</option>
              <option value="125">125%</option>
              <option value="150">150%</option>
            </select>
            <ChevronsUpDown size={11} aria-hidden="true" className="pointer-events-none absolute right-2 text-ts-muted" />
          </div>

          <button
            type="button"
            aria-pressed={translatedOnly}
            onClick={() => setTranslatedOnly((v) => !v)}
            className={[
              'liquid-pill inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium whitespace-nowrap transition-colors',
              translatedOnly
                ? 'border-[var(--ts-accent)]/50 bg-[var(--ts-accent)]/12 text-[var(--ts-accent)]'
                : 'border-ts-hairline/75 text-ts-ink',
            ].join(' ')}
          >
            <span>只看译文</span>
          </button>

          <button
            type="button"
            onClick={handleExportMarkdown}
            className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full border border-ts-hairline/75 px-2.5 text-[11px] font-medium text-ts-ink whitespace-nowrap"
          >
            <Download size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
            <span>导出 Markdown</span>
          </button>

          <button
            type="button"
            onClick={onOpenGlossary}
            className="liquid-pill inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ts-ink whitespace-nowrap"
          >
            <BookMarked size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
            <span>术语表 ({termCount})</span>
          </button>

          <button
            type="button"
            onClick={() => onJumpToPdfPage(currentPage)}
            className="liquid-pill hidden h-8 items-center gap-1 rounded-full px-2.5 text-xs text-ts-muted hover:text-ts-ink whitespace-nowrap md:inline-flex"
          >
            <span>查看原文</span>
            <ArrowUpRight size={12} />
          </button>

          <span className="hidden font-mono text-[11px] text-ts-muted whitespace-nowrap xl:inline">
            已译 {translatedCount}/{targetTotal} 页
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {failedCount > 0 && (
            <button
              type="button"
              disabled={!onRetryFailedBlocks}
              onClick={() => onRetryFailedBlocks?.()}
              className="inline-flex min-h-8 items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-500/15 disabled:opacity-60 dark:text-rose-300"
            >
              <RotateCcw size={11} aria-hidden="true" />
              <span>重试失败 ({failedCount})</span>
            </button>
          )}

          {isScannedPdf ? (
            <span className="inline-flex min-h-8 items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-3 font-mono text-[11px] text-amber-800 dark:text-amber-300">
              扫描版 PDF（无文本层）
            </span>
          ) : currentIsReferencesOnly ? (
            <span className="inline-flex min-h-8 items-center rounded-full border border-ts-hairline/75 px-3 font-mono text-[11px] text-ts-muted">
              参考文献（已跳过）
            </span>
          ) : !currentHasTranslatable ? (
            <span className="inline-flex min-h-8 items-center rounded-full border border-ts-hairline/75 px-3 font-mono text-[11px] text-ts-muted">
              本页无需翻译
            </span>
          ) : isTranslatingPage !== null && !fullTranslateProgress ? (
            <button
              type="button"
              onClick={onCancelTranslateAll}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap"
            >
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              <span>停止第 {isTranslatingPage} 页</span>
              <Square size={10} className="fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isTranslatingPage !== null || Boolean(fullTranslateProgress)}
              onClick={() => onTranslatePage(currentPage)}
              className="liquid-pill inline-flex min-h-8 items-center gap-1.5 rounded-full border border-ts-hairline/75 px-3 text-xs font-medium text-ts-ink whitespace-nowrap disabled:opacity-60"
            >
              <Languages size={12} className="text-[var(--ts-accent)]" aria-hidden="true" />
              <span>{translatedPageNumbers.has(currentPage) ? `重译第 ${currentPage} 页` : `翻译第 ${currentPage} 页`}</span>
            </button>
          )}

          {fullTranslateProgress ? (
            <button
              type="button"
              onClick={onCancelTranslateAll}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap"
            >
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              <span>Stop ({fullTranslateProgress.done}/{fullTranslateProgress.total})</span>
              <Square size={10} className="fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isTranslatingPage !== null || isScannedPdf}
              onClick={onTranslateAll}
              className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap disabled:opacity-60"
            >
              <Languages size={13} aria-hidden="true" />
              <span>{translatedCount >= targetTotal ? '已全译' : '翻译全文'}</span>
            </button>
          )}
        </div>
      </div>

      {fullTranslateProgress && (
        <div
          className="h-1 w-full overflow-hidden bg-ts-hairline/40"
          role="progressbar"
          aria-valuenow={fullTranslateProgress.done}
          aria-valuemax={fullTranslateProgress.total}
        >
          <div
            className="h-full bg-[var(--ts-accent)] transition-all duration-300"
            style={{ width: `${Math.round((fullTranslateProgress.done / Math.max(1, fullTranslateProgress.total)) * 100)}%` }}
          />
        </div>
      )}

      {fallbackReason && (
        <div
          role="status"
          className="mx-3.5 mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-ts-ink"
        >
          <span className="min-w-0 flex-1 truncate" title={fallbackReason}>
            双语精译暂不可用，已自动切换备用译文
          </span>
          {onRetryHiFi && (
            <button
              type="button"
              onClick={onRetryHiFi}
              className="liquid-pill inline-flex h-7 items-center gap-1 rounded-full border border-ts-hairline/75 px-2.5 text-[11px] font-medium text-ts-ink whitespace-nowrap"
            >
              <RotateCcw size={11} aria-hidden="true" />
              <span>重试双语精译</span>
            </button>
          )}
        </div>
      )}

      {isScannedPdf && (
        <div role="status" className="mx-3.5 mt-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-ts-ink">
          未检测到可提取的文本层（可能是扫描版或纯图片 PDF）。翻译与 AI 文本功能已禁用，请先进行 OCR 处理后再导入。
        </div>
      )}

      {translateError && (
        <div role="alert" className="mx-3.5 mt-2.5 rounded-xl border border-rose-500/35 bg-rose-500/5 px-3 py-2 text-xs text-ts-ink">
          {translateError}
        </div>
      )}

      {/* Continuous 1:1 layout-preserving spatial mirror */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto bg-slate-100/75 p-3 sm:p-5 dark:bg-slate-950/35">
        <div className="mx-auto space-y-5" style={zoomWidthStyle}>
          {Array.from({ length: pdfDoc.numPages }, (_, idx) => idx + 1).map((pageNum) => (
            <MirrorPageSheet
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              pageData={pagesText.find((p) => p.pageNumber === pageNum)}
              docMedianBodyFont={docMedianBodyFont}
              translationsByBlockId={effectiveTranslationsByBlockId}
              isTranslatingPage={
                isTranslatingPage === pageNum || Boolean(activeTranslatingPages?.has(pageNum))
              }
              refStart={refStart}
              hoveredId={hoveredId}
              activeBlockId={activeBlock?.id ?? null}
              onHoverBlock={setHoveredId}
              onSelectBlock={(block) => setActiveBlock((cur) => (cur?.id === block.id ? null : block))}
              onTranslatePage={onTranslatePage}
              onRetryBlock={onRetryBlock}
              onJumpToPdfPage={onJumpToPdfPage}
              registerPageRef={registerPageRef}
              translatedOnly={translatedOnly}
            />
          ))}
        </div>
      </div>

      {/* Bottom 1-to-1 paragraph inspector when a block is clicked */}
      {activeBlock && (
        <div className="border-t border-ts-hairline/70 bg-ts-surface/92 px-3 py-2.5 backdrop-blur-md sm:px-4">
          <div className="mx-auto grid max-w-[1480px] grid-cols-1 gap-3 md:grid-cols-2">
            <div className="min-w-0">
              <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[10px] text-ts-muted">
                <span>
                  EN · p.{activeBlock.pageNumber} ¶{activeBlock.index + 1}
                  {activeBlock.role ? ` · ${activeBlock.role}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('insp-en', activeBlock.text)}
                  className="inline-flex items-center gap-1 hover:text-ts-ink"
                >
                  {copiedKey === 'insp-en' ? <Check size={11} className="text-[var(--ts-accent-2)]" /> : <Copy size={11} />}
                  <span>Copy</span>
                </button>
              </div>
              <p className="max-h-24 overflow-y-auto text-xs leading-relaxed text-ts-body">{activeBlock.text}</p>
            </div>
            <div className="min-w-0 border-t border-ts-hairline/60 pt-2 md:border-l md:border-t-0 md:pl-3 md:pt-0">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-ts-muted">
                <div className="flex items-center gap-1.5">
                  <span>中文 · p.{activeBlock.pageNumber} ¶{activeBlock.index + 1}</span>
                </div>
                <div className="flex items-center gap-2">
                  {onRetryBlock && (
                    <button
                      type="button"
                      onClick={() => onRetryBlock(activeBlock)}
                      className="inline-flex items-center gap-1 text-[var(--ts-accent)] hover:opacity-80"
                    >
                      <RotateCcw size={11} />
                      <span>{activeBlockTranslation ? '重译该段' : '翻译该段'}</span>
                    </button>
                  )}
                  {activeBlockTranslation && (
                    <button
                      type="button"
                      onClick={() => handleCopy('insp-zh', activeBlockTranslation)}
                      className="inline-flex items-center gap-1 hover:text-ts-ink"
                    >
                      {copiedKey === 'insp-zh' ? <Check size={11} className="text-[var(--ts-accent-2)]" /> : <Copy size={11} />}
                      <span>Copy</span>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Close block inspector"
                    onClick={() => setActiveBlock(null)}
                    className="rounded p-0.5 hover:bg-ts-surface-elevated hover:text-ts-ink"
                  >
                    <X size={11} />
                  </button>
                </div>
              </div>
              <p className="max-h-24 overflow-y-auto text-xs leading-relaxed text-ts-ink">
                {activeEntry?.status === 'error'
                  ? `翻译失败：${activeEntry.error || '请点击“重译该段”重试。'}`
                  : activeBlockTranslation
                    || `尚未翻译。点击“Translate p.${activeBlock.pageNumber}”生成中文。`}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
