import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Download, RefreshCw } from 'lucide-react';
import type { MindMapNode } from '../../../../shared/reader-validation';

interface MindMapTreeProps {
  root: MindMapNode | undefined;
  isLoading: boolean;
  onGenerate: () => void;
  onJumpToPage: (page: number) => void;
}

function mindMapToMarkdown(node: MindMapNode, depth = 0): string {
  const indent = '  '.repeat(depth);
  const pageTag = node.page ? ` [p.${node.page}]` : '';
  const summary = node.summary ? ` — ${node.summary}` : '';
  const line = depth === 0 ? `# ${node.label}${pageTag}${summary}` : `${indent}- **${node.label}**${pageTag}${summary}`;
  const children = (node.children ?? []).map((child) => mindMapToMarkdown(child, depth + 1)).join('\n');
  return children ? `${line}\n${children}` : line;
}

const MindMapBranch: React.FC<{
  node: MindMapNode;
  depth: number;
  expandSignal: number;
  defaultOpen: boolean;
  onJumpToPage: (page: number) => void;
}> = ({ node, depth, expandSignal, defaultOpen, onJumpToPage }) => {
  const [open, setOpen] = useState(defaultOpen);
  const hasChildren = Boolean(node.children?.length);

  React.useEffect(() => {
    if (expandSignal > 0) setOpen(true);
    else if (expandSignal < 0) setOpen(depth === 0);
  }, [expandSignal, depth]);

  return (
    <div className={depth > 0 ? 'relative ml-4 border-l border-ts-hairline/80 pl-3.5' : ''}>
      {depth > 0 && (
        <span
          aria-hidden="true"
          className="absolute -left-px top-4 h-px w-3 bg-ts-hairline/80"
        />
      )}
      <div className="my-1.5 rounded-2xl border border-ts-hairline/75 bg-ts-surface-elevated/45 p-2.5 transition-colors hover:border-[var(--ts-accent)]/60">
        <div className="flex items-start gap-1.5">
          {hasChildren && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? 'Collapse branch' : 'Expand branch'}
              className="mt-0.5 grid size-4 shrink-0 place-items-center text-ts-muted hover:text-ts-ink"
            >
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className={`font-medium leading-snug ${depth === 0 ? 'text-sm text-ts-ink' : 'text-xs text-ts-ink'}`}>
                {node.label}
              </span>
              {node.page && (
                <button
                  type="button"
                  onClick={() => onJumpToPage(node.page!)}
                  className="rounded-full border border-ts-hairline/75 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--ts-accent)] hover:bg-[var(--ts-accent)]/12"
                >
                  p.{node.page}
                </button>
              )}
            </div>
            {node.summary && (
              <p className="mt-1 text-[11px] leading-relaxed text-ts-muted">{node.summary}</p>
            )}
          </div>
        </div>
      </div>

      {hasChildren && open && (
        <div>
          {node.children!.map((child) => (
            <MindMapBranch
              key={child.id}
              node={child}
              depth={depth + 1}
              expandSignal={expandSignal}
              defaultOpen={depth < 1}
              onJumpToPage={onJumpToPage}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const MindMapTree: React.FC<MindMapTreeProps> = ({
  root,
  isLoading,
  onGenerate,
  onJumpToPage,
}) => {
  const [expandSignal, setExpandSignal] = useState(0);

  const handleExportMd = () => {
    if (!root) return;
    const md = mindMapToMarkdown(root);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'paper-mindmap.md';
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!root) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <p className="text-xs leading-relaxed text-ts-muted">
          Generate a hierarchical logic tree of this paper&apos;s motivation, methods, experiments, and findings with clickable page jumps.
        </p>
        <button
          type="button"
          disabled={isLoading}
          onClick={onGenerate}
          className="liquid-btn-primary mt-4 inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
        >
          <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{isLoading ? 'Generating Mind Map…' : 'Generate Mind Map'}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setExpandSignal((s) => (s > 0 ? s + 1 : 1))}
            className="liquid-pill rounded-full px-2.5 py-1 text-[11px] text-ts-muted hover:text-ts-ink"
          >
            Expand
          </button>
          <button
            type="button"
            onClick={() => setExpandSignal((s) => (s < 0 ? s - 1 : -1))}
            className="liquid-pill rounded-full px-2.5 py-1 text-[11px] text-ts-muted hover:text-ts-ink"
          >
            Collapse
          </button>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleExportMd}
            className="liquid-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-ts-ink"
          >
            <Download size={11} aria-hidden="true" />
            <span>.md</span>
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={onGenerate}
            aria-label="Regenerate mind map"
            className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink disabled:opacity-60"
          >
            <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      <MindMapBranch
        node={root}
        depth={0}
        expandSignal={expandSignal}
        defaultOpen
        onJumpToPage={onJumpToPage}
      />
    </div>
  );
};
