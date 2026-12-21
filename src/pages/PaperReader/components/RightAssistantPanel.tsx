import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Highlighter,
  Languages,
  Loader2,
  Network,
  PanelRightClose,
  SendHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { stitchSelectedText, type MindMapNode, type ReaderGuide } from '../../../../shared/reader-validation';
import { renderSafeMarkdown } from '../../../lib/markdown';
import type {
  AnnotationColor,
  PaperAnnotation,
  ReaderChatMessage,
  RightPanelTab,
} from '../types';
import { MindMapTree } from './MindMapTree';

interface RightAssistantPanelProps {
  activeTab: RightPanelTab;
  isOpen: boolean;
  width: number;
  onWidthChange: (width: number) => void;
  onTabChange: (tab: RightPanelTab) => void;
  onToggleOpen: (open: boolean) => void;
  paperTitle: string;
  // AI Guide & Chat
  guide?: ReaderGuide;
  isGeneratingGuide: boolean;
  onGenerateGuide: () => void;
  chatMessages: ReaderChatMessage[];
  isChatPending: boolean;
  attachedSelection: string;
  onClearAttachedSelection: () => void;
  onSendChat: (question: string) => void;
  // Translate Assistant
  translateSource: string;
  onTranslateSourceChange: (val: string) => void;
  translateResult: string;
  isTranslatingText: boolean;
  autoTranslateOnSelect: boolean;
  onToggleAutoTranslate: (val: boolean) => void;
  paragraphStitching: boolean;
  onToggleParagraphStitching: (val: boolean) => void;
  onRunTranslate: (sourceText?: string) => void;
  onClearTranslate: () => void;
  // Mind Map
  mindMap?: MindMapNode;
  isGeneratingMindMap: boolean;
  onGenerateMindMap: () => void;
  // Notes & Highlights
  annotations: PaperAnnotation[];
  onUpdateAnnotationNote: (id: string, note: string) => void;
  onDeleteAnnotation: (id: string) => void;
  onJumpToPage: (page: number) => void;
  panelError: string | null;
  isScannedPdf?: boolean;
}

const QUICK_PROMPTS = [
  'Summarize the core contributions of this paper.',
  'Extract the key experimental findings and metrics.',
  'Explain the core methodology step by step.',
  'List key technical concepts and limitations.',
];

const COLOR_DOT: Record<AnnotationColor, string> = {
  cobalt: '#6FA4FF',
  emerald: '#3FD0B2',
  amber: '#E5A952',
  rose: '#E87B95',
};

export const RightAssistantPanel: React.FC<RightAssistantPanelProps> = ({
  activeTab,
  isOpen,
  width,
  onWidthChange,
  onTabChange,
  onToggleOpen,
  paperTitle,
  guide,
  isGeneratingGuide,
  onGenerateGuide,
  chatMessages,
  isChatPending,
  attachedSelection,
  onClearAttachedSelection,
  onSendChat,
  translateSource,
  onTranslateSourceChange,
  translateResult,
  isTranslatingText,
  autoTranslateOnSelect,
  onToggleAutoTranslate,
  paragraphStitching,
  onToggleParagraphStitching,
  onRunTranslate,
  onClearTranslate,
  mindMap,
  isGeneratingMindMap,
  onGenerateMindMap,
  annotations,
  onUpdateAnnotationNote,
  onDeleteAnnotation,
  onJumpToPage,
  panelError,
  isScannedPdf = false,
}) => {
  const [aiSubTab, setAiSubTab] = useState<'chat' | 'guide'>('chat');
  const [chatInput, setChatInput] = useState('');
  const [colorFilter, setColorFilter] = useState<'all' | AnnotationColor>('all');
  const [copiedTranslate, setCopiedTranslate] = useState(false);
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const noteTimersRef = useRef<Map<string, number>>(new Map());
  const pendingNotesRef = useRef<Map<string, string>>(new Map());
  const resizeRafRef = useRef<number | null>(null);
  const pendingWidthRef = useRef<number | null>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const onUpdateNoteRef = useRef(onUpdateAnnotationNote);
  onUpdateNoteRef.current = onUpdateAnnotationNote;

  useEffect(() => () => {
    resizeCleanupRef.current?.();
    if (resizeRafRef.current !== null) {
      window.cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = null;
    }
    for (const [id, timer] of noteTimersRef.current.entries()) {
      window.clearTimeout(timer);
      const val = pendingNotesRef.current.get(id);
      if (val !== undefined) onUpdateNoteRef.current(id, val);
    }
    noteTimersRef.current.clear();
    pendingNotesRef.current.clear();
  }, []);

  const scheduleNoteSave = (id: string, note: string) => {
    setDraftNotes((prev) => ({ ...prev, [id]: note }));
    pendingNotesRef.current.set(id, note);
    const prevTimer = noteTimersRef.current.get(id);
    if (prevTimer !== undefined) window.clearTimeout(prevTimer);
    const timer = window.setTimeout(() => {
      noteTimersRef.current.delete(id);
      const latest = pendingNotesRef.current.get(id);
      pendingNotesRef.current.delete(id);
      if (latest !== undefined) onUpdateNoteRef.current(id, latest);
    }, 300);
    noteTimersRef.current.set(id, timer);
  };

  const filteredAnnotations = useMemo(() => (
    colorFilter === 'all' ? annotations : annotations.filter((a) => a.color === colorFilter)
  ), [annotations, colorFilter]);

  const handleResizeStart = (event: React.MouseEvent) => {
    event.preventDefault();
    resizeCleanupRef.current?.();
    const startX = event.clientX;
    const startWidth = width;
    const onMove = (moveEvent: MouseEvent) => {
      pendingWidthRef.current = Math.min(540, Math.max(300, startWidth + (startX - moveEvent.clientX)));
      if (resizeRafRef.current !== null) return;
      resizeRafRef.current = window.requestAnimationFrame(() => {
        resizeRafRef.current = null;
        if (pendingWidthRef.current !== null) {
          onWidthChange(pendingWidthRef.current);
          pendingWidthRef.current = null;
        }
      });
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
      if (pendingWidthRef.current !== null) {
        onWidthChange(pendingWidthRef.current);
        pendingWidthRef.current = null;
      }
      if (resizeCleanupRef.current === cleanup) resizeCleanupRef.current = null;
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || isChatPending) return;
    onSendChat(chatInput.trim());
    setChatInput('');
  };

  const handleExportNotes = () => {
    const lines = [`# Notes: ${paperTitle}\n`];
    for (const ann of annotations) {
      lines.push(`## Page ${ann.page} (${ann.type})`);
      lines.push(`> ${ann.quote}`);
      if (ann.note.trim()) lines.push(`\n${ann.note.trim()}`);
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'paper-notes.md';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const railButtons: { key: RightPanelTab; label: string; icon: React.ReactNode }[] = [
    { key: 'ai', label: 'AI', icon: <Sparkles size={15} /> },
    { key: 'translate', label: 'Trans', icon: <Languages size={15} /> },
    { key: 'mindmap', label: 'Map', icon: <Network size={15} /> },
    { key: 'notes', label: 'Notes', icon: <Highlighter size={15} /> },
  ];

  return (
    <div className={`flex shrink-0 items-stretch gap-2 ${isOpen ? 'min-h-0 flex-1 lg:flex-initial lg:h-full' : 'lg:h-full'}`}>
      {/* Resizable panel */}
      {isOpen && (
        <aside
          className="liquid-card relative flex h-full w-full flex-col overflow-hidden rounded-2xl lg:w-[var(--panel-w)]"
          style={{ '--panel-w': `${width}px` } as React.CSSProperties}
          aria-label="Reading assistant panel"
        >
          {/* Draggable splitter on desktop */}
          <div
            onMouseDown={handleResizeStart}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize assistant panel"
            className="absolute inset-y-4 left-0 z-10 hidden w-1.5 cursor-col-resize rounded-full hover:bg-[var(--ts-accent)]/40 lg:block"
          />

          {/* Panel header */}
          <div className="flex items-center justify-between gap-2 border-b border-ts-hairline/70 px-3.5 py-2.5">
            {activeTab === 'ai' ? (
              <div className="liquid-segment inline-flex rounded-full p-0.5" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={aiSubTab === 'chat'}
                  onClick={() => setAiSubTab('chat')}
                  className={`liquid-pill rounded-full px-3 py-1 text-xs font-medium ${aiSubTab === 'chat' ? 'liquid-pill-active text-ts-ink' : ''}`}
                >
                  AI Q&amp;A
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={aiSubTab === 'guide'}
                  onClick={() => setAiSubTab('guide')}
                  className={`liquid-pill rounded-full px-3 py-1 text-xs font-medium ${aiSubTab === 'guide' ? 'liquid-pill-active text-ts-ink' : ''}`}
                >
                  AI Guide
                </button>
              </div>
            ) : (
              <h2 className="font-display text-sm font-semibold text-ts-ink">
                {activeTab === 'translate' ? 'Translation Assistant' : activeTab === 'mindmap' ? 'Logic Mind Map' : 'Highlights & Notes'}
              </h2>
            )}

            <button
              type="button"
              onClick={() => onToggleOpen(false)}
              aria-label="Collapse assistant panel"
              className="liquid-pill grid size-7 place-items-center rounded-full text-ts-muted hover:text-ts-ink"
            >
              <PanelRightClose size={14} />
            </button>
          </div>

          {panelError && (
            <div role="alert" className="mx-3.5 mt-2.5 rounded-xl border border-rose-500/35 px-3 py-2 text-xs text-ts-ink">
              {panelError}
            </div>
          )}

          {/* Panel body */}
          <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
            {activeTab === 'ai' && aiSubTab === 'guide' && (
              guide ? (
                <div className="space-y-4">
                  <div className="rounded-2xl border border-ts-hairline/75 bg-ts-surface-elevated/45 p-3.5">
                    <p className="text-xs font-semibold text-ts-ink">{guide.title}</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-ts-body">{guide.oneLiner}</p>
                  </div>

                  {guide.sections.map((sec) => (
                    <section key={sec.key} className="rounded-2xl border border-ts-hairline/70 bg-ts-surface-elevated/30 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-ts-ink">{sec.title}</h3>
                        <div className="flex flex-wrap gap-1">
                          {sec.pages.map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => onJumpToPage(p)}
                              className="rounded-full border border-ts-hairline/75 px-2 py-0.5 font-mono text-[10px] text-[var(--ts-accent)] hover:bg-[var(--ts-accent)]/12"
                            >
                              p.{p}
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-ts-body">{sec.summary}</p>
                      {sec.bullets.length > 0 && (
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-ts-muted">
                          {sec.bullets.map((b, i) => <li key={i}>{b}</li>)}
                        </ul>
                      )}
                    </section>
                  ))}

                  {guide.keyConcepts.length > 0 && (
                    <section className="space-y-2">
                      <h3 className="text-xs font-semibold text-ts-ink">Key Concepts</h3>
                      {guide.keyConcepts.map((c, idx) => (
                        <div key={idx} className="rounded-xl border border-ts-hairline/65 bg-ts-surface-elevated/35 p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--ts-accent)]">{c.term}</span>
                            {c.page && (
                              <button
                                type="button"
                                onClick={() => onJumpToPage(c.page!)}
                                className="font-mono text-[10px] text-ts-muted hover:text-ts-ink"
                              >
                                p.{c.page}
                              </button>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-ts-body">{c.explanation}</p>
                        </div>
                      ))}
                    </section>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <p className="text-xs leading-relaxed text-ts-muted">
                    Generate a 5-section structured reading guide with page-grounded findings and key concepts.
                  </p>
                  <button
                    type="button"
                    disabled={isGeneratingGuide || isScannedPdf}
                    onClick={onGenerateGuide}
                    className="liquid-btn-primary mt-4 inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
                  >
                    {isGeneratingGuide ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} aria-hidden="true" />}
                    <span>{isGeneratingGuide ? 'Generating Guide…' : 'Generate AI Guide'}</span>
                  </button>
                </div>
              )
            )}

            {activeTab === 'ai' && aiSubTab === 'chat' && (
              <div className="flex flex-col gap-3">
                {chatMessages.length === 0 && (
                  <div className="space-y-2">
                    <div className="rounded-2xl border border-ts-hairline/75 bg-ts-surface-elevated/45 p-3.5">
                      <p className="text-xs font-semibold text-ts-ink">Ask anything about this paper</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-ts-muted">
                        Answers are grounded in extracted pages and include clickable page references.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      {QUICK_PROMPTS.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          disabled={isChatPending || isScannedPdf}
                          onClick={() => onSendChat(prompt)}
                          className="w-full rounded-xl border border-ts-hairline/70 bg-ts-surface-elevated/35 px-3 py-2 text-left text-xs text-ts-body transition hover:border-[var(--ts-accent)] hover:text-ts-ink disabled:opacity-50"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={
                      msg.role === 'user'
                        ? 'ml-6 rounded-2xl border border-[var(--ts-accent)]/35 bg-[var(--ts-accent)]/12 p-3 text-xs text-ts-ink'
                        : 'rounded-2xl border border-ts-hairline/70 bg-ts-surface-elevated/45 p-3 text-xs text-ts-body'
                    }
                  >
                    {msg.quote && (
                      <p className="mb-1.5 line-clamp-2 border-l-2 border-[var(--ts-accent)] pl-2 text-[11px] italic text-ts-muted">
                        {msg.quote}
                      </p>
                    )}
                    {msg.role === 'user' ? (
                      <p className="leading-relaxed">{msg.content}</p>
                    ) : (
                      <div
                        className="prose prose-sm max-w-none text-xs leading-relaxed text-ts-body dark:prose-invert"
                        dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(msg.content, { breaks: true }) }}
                      />
                    )}
                  </div>
                ))}

                {isChatPending && (
                  <div className="inline-flex items-center gap-2 px-2 text-xs text-ts-muted">
                    <Loader2 size={13} className="animate-spin text-[var(--ts-accent)]" />
                    <span>Thinking…</span>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'translate' && (
              <div className="flex flex-col gap-3">
                <div className="rounded-2xl border border-ts-hairline/75 bg-ts-surface-elevated/40 p-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-ts-muted">
                    <span>Source Text</span>
                    {translateSource && (
                      <button
                        type="button"
                        onClick={onClearTranslate}
                        className="hover:text-ts-ink"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={5}
                    aria-label="Source text to translate"
                    placeholder="Select text in the PDF or paste a paragraph here…"
                    value={translateSource}
                    onChange={(e) => onTranslateSourceChange(e.target.value)}
                    className="w-full resize-y bg-transparent text-xs leading-relaxed text-ts-ink placeholder:text-ts-muted focus:outline-none"
                  />
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-ts-hairline/60 pt-2">
                    <button
                      type="button"
                      disabled={!translateSource.trim()}
                      onClick={() => onTranslateSourceChange(stitchSelectedText(translateSource))}
                      className="text-[11px] font-medium text-[var(--ts-accent)] hover:underline disabled:opacity-40"
                    >
                      Stitch line breaks
                    </button>
                    <button
                      type="button"
                      disabled={!translateSource.trim() || isTranslatingText || isScannedPdf}
                      onClick={() => onRunTranslate()}
                      className="liquid-btn-primary inline-flex min-h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold disabled:opacity-60"
                    >
                      {isTranslatingText ? <Loader2 size={12} className="animate-spin" /> : <Languages size={12} aria-hidden="true" />}
                      <span>Translate</span>
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-ts-hairline/75 bg-ts-surface-elevated/40 p-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-ts-muted">
                    <span>Translation</span>
                    {translateResult && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(translateResult);
                            setCopiedTranslate(true);
                            window.setTimeout(() => setCopiedTranslate(false), 1500);
                          } catch {
                            // Ignore clipboard restriction.
                          }
                        }}
                        className="inline-flex items-center gap-1 hover:text-ts-ink"
                      >
                        {copiedTranslate ? <Check size={12} className="text-[var(--ts-accent-2)]" /> : <Copy size={12} />}
                        <span>{copiedTranslate ? 'Copied' : 'Copy'}</span>
                      </button>
                    )}
                  </div>
                  <p className="min-h-24 whitespace-pre-wrap text-xs leading-relaxed text-ts-ink">
                    {translateResult || (isTranslatingText ? 'Translating…' : 'Translation output will appear here.')}
                  </p>
                </div>

                <div className="flex flex-col gap-2 rounded-2xl border border-ts-hairline/65 bg-ts-surface-elevated/25 p-3 text-xs text-ts-body">
                  <label className="flex cursor-pointer items-center justify-between gap-2">
                    <span>Auto-translate on selection</span>
                    <input
                      type="checkbox"
                      checked={autoTranslateOnSelect}
                      onChange={(e) => onToggleAutoTranslate(e.target.checked)}
                      className="accent-[var(--ts-accent)]"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2">
                    <span>Paragraph stitching (join PDF wraps)</span>
                    <input
                      type="checkbox"
                      checked={paragraphStitching}
                      onChange={(e) => onToggleParagraphStitching(e.target.checked)}
                      className="accent-[var(--ts-accent)]"
                    />
                  </label>
                </div>
              </div>
            )}

            {activeTab === 'mindmap' && (
              <MindMapTree
                root={mindMap}
                isLoading={isGeneratingMindMap}
                onGenerate={isScannedPdf ? () => {} : onGenerateMindMap}
                onJumpToPage={onJumpToPage}
              />
            )}

            {activeTab === 'notes' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setColorFilter('all')}
                      className={`liquid-pill rounded-full px-2.5 py-0.5 text-[11px] ${colorFilter === 'all' ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted'}`}
                    >
                      All ({annotations.length})
                    </button>
                    {(['cobalt', 'emerald', 'amber', 'rose'] as const).map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={`Filter ${color} annotations`}
                        onClick={() => setColorFilter(color)}
                        className={`grid size-6 place-items-center rounded-full ${colorFilter === color ? 'ring-2 ring-[var(--ts-accent)]' : ''}`}
                      >
                        <span className="size-3 rounded-full" style={{ backgroundColor: COLOR_DOT[color] }} />
                      </button>
                    ))}
                  </div>

                  {annotations.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportNotes}
                      className="liquid-pill inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] text-ts-ink"
                    >
                      <Download size={11} aria-hidden="true" />
                      <span>Export .md</span>
                    </button>
                  )}
                </div>

                {filteredAnnotations.length === 0 ? (
                  <p className="py-10 text-center text-xs text-ts-muted">
                    Highlight or annotate text in the PDF to collect quotes and notes here.
                  </p>
                ) : (
                  filteredAnnotations.map((ann) => (
                    <div key={ann.id} className="rounded-2xl border border-ts-hairline/75 bg-ts-surface-elevated/40 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onJumpToPage(ann.page)}
                          className="inline-flex items-center gap-1.5 font-mono text-[10px] font-medium text-[var(--ts-accent)] hover:underline"
                        >
                          <span className="size-2 rounded-full" style={{ backgroundColor: COLOR_DOT[ann.color] }} />
                          <span>Page {ann.page} · {ann.type}</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Delete annotation"
                          onClick={() => onDeleteAnnotation(ann.id)}
                          className="text-ts-muted hover:text-rose-500"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <p className="mt-1.5 border-l-2 border-ts-hairline pl-2 text-xs leading-relaxed text-ts-body">
                        “{ann.quote}”
                      </p>
                      <textarea
                        rows={2}
                        aria-label={`Note for page ${ann.page}`}
                        placeholder="Add your note…"
                        value={draftNotes[ann.id] ?? ann.note}
                        onChange={(e) => scheduleNoteSave(ann.id, e.target.value)}
                        className="mt-2 w-full resize-y rounded-xl border border-ts-hairline/60 bg-ts-surface-elevated/50 p-2 text-xs text-ts-ink placeholder:text-ts-muted focus:border-[var(--ts-accent)] focus:outline-none"
                      />
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Chat composer footer */}
          {activeTab === 'ai' && aiSubTab === 'chat' && (
            <form onSubmit={handleChatSubmit} className="border-t border-ts-hairline/70 p-3">
              {attachedSelection && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[var(--ts-accent)]/35 bg-[var(--ts-accent)]/10 px-2.5 py-1.5 text-[11px] text-ts-ink">
                  <span className="truncate">Context: “{attachedSelection}”</span>
                  <button type="button" onClick={onClearAttachedSelection} aria-label="Clear attached excerpt">
                    <X size={12} />
                  </button>
                </div>
              )}
              <div className="liquid-input flex items-center gap-1.5 rounded-2xl py-1 pl-3 pr-1">
                <input
                  type="text"
                  aria-label="Ask AI about this paper"
                  placeholder="Ask about this paper…"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  disabled={isChatPending}
                  className="min-w-0 flex-1 bg-transparent text-xs text-ts-ink placeholder:text-ts-muted focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim() || isChatPending || isScannedPdf}
                  aria-label="Send question"
                  className="liquid-btn-primary grid size-8 shrink-0 place-items-center rounded-xl disabled:opacity-50"
                >
                  <SendHorizontal size={14} />
                </button>
              </div>
            </form>
          )}
        </aside>
      )}

      {/* Bohrium-style far-right vertical icon rail */}
      <div className="liquid-card hidden h-full w-11 shrink-0 flex-col items-center gap-1.5 rounded-2xl py-2 lg:flex" role="tablist" aria-label="Assistant modes">
        {railButtons.map((btn) => {
          const active = isOpen && activeTab === btn.key;
          return (
            <button
              key={btn.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                if (isOpen && activeTab === btn.key) onToggleOpen(false);
                else {
                  onTabChange(btn.key);
                  onToggleOpen(true);
                }
              }}
              title={btn.label}
              className={`liquid-pill flex w-9 flex-col items-center justify-center gap-0.5 rounded-xl py-2 text-[10px] font-medium ${active ? 'liquid-pill-active text-ts-ink' : 'text-ts-muted hover:text-ts-ink'}`}
            >
              {btn.icon}
              <span>{btn.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
