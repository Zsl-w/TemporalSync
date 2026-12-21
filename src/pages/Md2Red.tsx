import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, RefreshCw, Copy, Check, Upload, CircleAlert, Download } from 'lucide-react';
import { useSettings } from '../context/SettingsContext';
import { markdownToPlainText, renderSafeMarkdown } from '../lib/markdown';

const initialSample = `# 🎯 3个步骤，彻底戒掉拖延症！

拖延症不可怕，主要是你没找到科学的大脑对策。试试这三个神经同步步骤：

📌 **1. 5分钟法则**：只要开始做5分钟，你的大脑就会自动建立专注习惯。
🚀 **2. 极简拆解**：把大任务拆成比芝麻还小的微型步骤，消灭畏难情绪。
💡 **3. 即时反馈**：每完成一步，就给大脑发送一次成就感奖励！

#时韵 #自律成长 #干货分享 #自我提升`;

const themes = [
  { name: 'Warm Paper', zh: '暖纸', top: '#fff9ed', bottom: '#f4e4ca', ink: '#35271e', accent: '#955129' },
  { name: 'Rose Blush', zh: '玫瑰粉', top: '#fff4f5', bottom: '#f8dce2', ink: '#3e2430', accent: '#a03c5a' },
  { name: 'Clean Slate', zh: '清雾蓝', top: '#f4fafc', bottom: '#deebf2', ink: '#233340', accent: '#35627a' },
] as const;
const draftKey = 'ts-md2red-draft';
const defaultDraft = { markdown: initialSample, authorHandle: '时韵.md', themeIndex: 0 };
const cardFont = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
const monoFont = 'ui-monospace, "SFMono-Regular", Menlo, Monaco, Consolas, monospace';
const maxImportBytes = 2 * 1024 * 1024;

function loadDraft() {
  try {
    const raw = localStorage.getItem(draftKey);
    const stored = raw ? JSON.parse(raw) as Partial<typeof defaultDraft> | null : null;
    const index = stored?.themeIndex;
    return {
      markdown: typeof stored?.markdown === 'string' ? stored.markdown : defaultDraft.markdown,
      authorHandle: typeof stored?.authorHandle === 'string' ? stored.authorHandle : defaultDraft.authorHandle,
      themeIndex: typeof index === 'number' && Number.isInteger(index) && themes[index] ? index : 0,
    };
  } catch {
    return defaultDraft;
  }
}

function downloadCard(html: string, author: string, theme: (typeof themes)[number]) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  const ctx = context;

  const width = 560;
  const padding = 36;
  const dpr = 2;
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
  const commands: (() => void)[] = [];
  let y = 108;

  function textBlock(
    text: string,
    x: number,
    size: number,
    weight = 400,
    color: string = theme.ink,
    quote = false,
    monospace = false,
  ) {
    if (!text.trim()) return;
    const font = `${weight} ${size}px ${monospace ? monoFont : cardFont}`;
    const lineHeight = Math.ceil(size * 1.52);
    const maxWidth = width - padding - x;
    const lines: string[] = [];
    const start = y;
    ctx.font = font;
    for (const paragraph of text.split('\n')) {
      if (monospace) {
        const normalized = paragraph.replace(/\t/g, '  ');
        if (!normalized.length) {
          lines.push('');
          continue;
        }
        let line = '';
        const graphemes = segmenter
          ? Array.from(segmenter.segment(normalized), entry => entry.segment)
          : Array.from(normalized);
        for (const segment of graphemes) {
          if (line && ctx.measureText(line + segment).width > maxWidth) {
            lines.push(line);
            line = '';
          }
          line += segment;
        }
        lines.push(line);
        continue;
      }
      let line = '';
      for (const word of paragraph.match(/[^\s\p{Script=Han}]+|[\s\p{Script=Han}]/gu) ?? []) {
        if (line && ctx.measureText(line + word).width > maxWidth) {
          lines.push(line.trimEnd());
          line = '';
        }
        if (ctx.measureText(word).width <= maxWidth) {
          if (line || word.trim()) line += word;
          continue;
        }
        const graphemes = segmenter
          ? Array.from(segmenter.segment(word), entry => entry.segment)
          : Array.from(word);
        for (const segment of graphemes) {
          if (line && ctx.measureText(line + segment).width > maxWidth) {
            lines.push(line);
            line = '';
          }
          line += segment;
        }
      }
      lines.push(line.trimEnd());
    }
    y += lines.length * lineHeight + 14;
    if (y > 6900) throw new Error('Card is too long');
    commands.push(() => {
      if (quote) {
        ctx.fillStyle = theme.accent;
        ctx.fillRect(x - 13, start, 3, lines.length * lineHeight);
      }
      ctx.font = font;
      ctx.fillStyle = color;
      lines.forEach((line, index) => ctx.fillText(line, x, start + index * lineHeight));
    });
  }

  function drawBlocks(parent: ParentNode, indent = 0, quoted = false, marker = '') {
    let inline = '';
    let prefix = marker;
    const x = padding + Math.min(indent, 144);
    const flush = () => {
      if (!inline.trim()) return;
      textBlock(prefix + inline.trim(), x, 19, 400, quoted ? theme.accent : theme.ink, quoted);
      inline = '';
      prefix = '';
    };

    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        inline += node.textContent ?? '';
        continue;
      }
      if (!(node instanceof HTMLElement)) continue;
      const tag = node.tagName;
      if (tag === 'BR') {
        inline += '\n';
      } else if (/^H[1-6]$/.test(tag)) {
        flush();
        textBlock(node.textContent ?? '', x, tag === 'H1' ? 32 : 24, 750);
      } else if (tag === 'UL' || tag === 'OL') {
        flush();
        const start = node instanceof HTMLOListElement ? node.start : 1;
        Array.from(node.children).forEach((item, index) => {
          drawBlocks(item, indent + 12, quoted, tag === 'OL' ? `${start + index}. ` : '• ');
        });
      } else if (tag === 'BLOCKQUOTE') {
        flush();
        drawBlocks(node, indent + 16, true);
      } else if (tag === 'PRE' || (tag === 'CODE' && (node.parentElement?.tagName === 'PRE' || (node.textContent ?? '').includes('\n')))) {
        flush();
        const rawCode = (node.textContent ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
        textBlock(prefix + rawCode, x, 15, 400, quoted ? theme.accent : theme.ink, quoted, true);
        prefix = '';
      } else if (tag === 'TABLE') {
        flush();
        const rows = Array.from(node.querySelectorAll('tr'))
          .filter((row): row is HTMLTableRowElement => row.closest('table') === node)
          .map(row => Array.from(row.cells).map(cell => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' | '))
          .filter(row => row.length > 0);
        if (rows.length > 0) {
          textBlock(prefix + rows.join('\n'), x, 16, 400, quoted ? theme.accent : theme.ink, quoted);
          prefix = '';
        }
      } else if (tag === 'P' || tag === 'DIV') {
        flush();
        drawBlocks(node, indent, quoted, prefix);
        prefix = '';
      } else if (tag === 'IMG') {
        inline += node.getAttribute('alt') ?? '';
      } else {
        inline += (node.textContent ?? '').replace(/\s+/g, ' ');
      }
    }
    flush();
  }

  const template = document.createElement('template');
  template.innerHTML = html;
  drawBlocks(template.content);
  const height = Math.max(234, y + 72);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.scale(dpr, dpr);
  ctx.textBaseline = 'top';
  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, theme.top);
  background.addColorStop(1, theme.bottom);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, width, 8);
  ctx.beginPath();
  ctx.arc(padding + 18, 53, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = `700 17px ${cardFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(avatarLetter(author), padding + 18, 53);
  ctx.fillStyle = theme.ink;
  ctx.textAlign = 'left';
  ctx.fillText(author, padding + 50, 53, width - padding * 2 - 50);
  ctx.textBaseline = 'top';
  commands.forEach(draw => draw());
  ctx.fillStyle = theme.accent;
  ctx.globalAlpha = 0.3;
  ctx.fillRect(padding, height - 62, width - padding * 2, 1);
  ctx.globalAlpha = 1;
  ctx.font = `600 13px ${cardFont}`;
  ctx.fillText('TemporalSync', padding, height - 42);

  const image = canvas.toDataURL('image/png');
  if (!image.startsWith('data:image/png;')) throw new Error('PNG encoding failed');
  const link = document.createElement('a');
  link.href = image;
  link.download = 'xiaohongshu-card.png';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

function avatarLetter(author: string) {
  return Array.from(author.replace(/^@/, ''))[0] || 'T';
}

export const Md2Red = () => {
  const navigate = useNavigate();
  const { language } = useSettings();
  const [draft, setDraft] = useState(loadDraft);
  const { markdown, authorHandle, themeIndex } = draft;
  const author = authorHandle.trim() || defaultDraft.authorHandle;
  const theme = themes[themeIndex];
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const toastActive = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // Editing and export still work when storage is unavailable.
    }
  }, [draft]);

  useEffect(() => {
    toastActive.current = true;
    return () => {
      toastActive.current = false;
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    };
  }, []);

  const showToast = (message: string, error = false) => {
    if (!toastActive.current) return;
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast({ message, error });
    toastTimer.current = window.setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, 2500);
  };

  const setMarkdown = (markdown: string) => setDraft(current => ({ ...current, markdown }));

  const handleReset = () => {
    setDraft(defaultDraft);
    showToast(language === 'zh' ? '已恢复示例数据' : 'Restored sample data');
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > maxImportBytes) {
      showToast(language === 'zh' ? '文件过大，请选择不超过 2 MB 的 Markdown 文件' : 'File is too large. Choose a Markdown file up to 2 MB.', true);
      return;
    }
    if (markdown.trim() && markdown !== defaultDraft.markdown) {
      const confirmed = window.confirm(
        language === 'zh'
          ? '导入将覆盖当前编辑器中的内容，是否继续？'
          : 'Importing will overwrite the current editor content. Continue?',
      );
      if (!confirmed) return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result;
      if (typeof text === 'string') {
        setMarkdown(text);
        showToast(language === 'zh' ? '导入成功' : 'Imported successfully');
      } else {
        showToast(language === 'zh' ? '导入失败，无法读取文件内容' : 'Import failed. Could not read file contents.', true);
      }
    };
    reader.onerror = () => {
      showToast(language === 'zh' ? '导入失败，无法读取文件' : 'Import failed. Could not read the file.', true);
    };
    reader.readAsText(file);
  };

  const copyText = async (raw = false) => {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(raw ? markdown : markdownToPlainText(markdown));
      showToast(language === 'zh' ? '已复制帖子文本' : 'Copied post text');
    } catch {
      showToast(language === 'zh' ? '复制失败，请检查浏览器剪贴板权限' : 'Copy failed. Check your browser clipboard permissions.', true);
    }
  };

  const previewHtml = useMemo(() => renderSafeMarkdown(markdown, { breaks: true }), [markdown]);

  const exportPng = () => {
    try {
      downloadCard(previewHtml, author, theme);
    } catch {
      showToast(language === 'zh' ? 'PNG 导出失败，请尝试缩短卡片内容' : 'PNG export failed. Try shortening the card.', true);
    }
  };

  const t = {
    zh: {
      title: '小红书排版卡片生成器',
      editorTitle: 'Markdown 原文',
      previewTitle: '卡片预览',
      reset: '恢复示例',
      import: '导入 MD',
      copyText: '复制帖子文本',
      back: '返回工具集'
    },
    en: {
      title: 'Xiaohongshu Card Formatter',
      editorTitle: 'Markdown Source',
      previewTitle: 'Card Preview',
      reset: 'Restore Sample',
      import: 'Import MD',
      copyText: 'Copy Post Text',
      back: 'Back to Tools'
    }
  }[language];

  return (
    <div className="w-full min-h-screen flex flex-col">
      <div className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-10 py-5 sm:py-8 flex flex-col gap-4 sm:gap-6 text-left">

        <header className="liquid-glass rounded-3xl flex flex-col xl:flex-row xl:items-end xl:justify-between gap-4 p-3 sm:p-5">
          <div className="space-y-1.5">
            <button
              onClick={() => navigate('/work')}
              className="liquid-btn inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink cursor-pointer"
            >
              <ArrowLeft size={14} />
              <span>{t.back}</span>
            </button>
            <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-ts-ink">
              {t.title}
            </h1>
          </div>

          {/* Action button toolbar */}
          <div className="flex flex-wrap items-center gap-2 xl:justify-end">
            <button
              onClick={handleReset}
              className="liquid-btn inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink cursor-pointer"
            >
              <RefreshCw size={13} />
              <span>{t.reset}</span>
            </button>

            <button
              onClick={handleImportClick}
              className="liquid-btn inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink cursor-pointer"
            >
              <Upload size={13} />
              <span>{t.import}</span>
            </button>

            <button
              onClick={() => void copyText()}
              className="liquid-btn inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink cursor-pointer"
            >
              <Copy size={13} />
              <span>{t.copyText}</span>
            </button>
            <button onClick={() => void copyText(true)} className="liquid-btn inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink cursor-pointer">
              {language === 'zh' ? '复制 Markdown' : 'Copy Markdown'}
            </button>
            <button onClick={exportPng} className="liquid-btn-primary inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold">
              <Download size={14} />
              {language === 'zh' ? '下载 PNG' : 'Download PNG'}
            </button>
          </div>
        </header>

        {/* Editor & Preview Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 lg:h-[max(32rem,calc(100dvh-16rem))]">

          {/* Left pane: Editor */}
          <div className="liquid-glass-thick flex min-w-0 min-h-0 flex-col gap-3 rounded-3xl h-[360px] lg:h-full p-3 sm:p-4">
            <label htmlFor="red-markdown" className="liquid-glass-thin self-start rounded-full px-3 py-1.5 text-xs font-semibold text-ts-body">
              {t.editorTitle}
            </label>
            <textarea
              id="red-markdown"
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              className="liquid-input flex-1 min-h-0 w-full rounded-2xl p-3 sm:p-4 text-ts-ink placeholder:text-ts-muted text-base sm:text-sm resize-none leading-relaxed focus-visible:outline-2 focus-visible:outline-ts-primary-ink"
              spellCheck="false"
              placeholder="Type or paste markdown..."
            />
          </div>

          {/* Right pane: Phone simulator preview */}
          <div className="liquid-glass flex min-w-0 min-h-0 flex-col rounded-3xl overflow-hidden h-[500px] lg:h-full">
            <div className="flex flex-wrap items-center gap-2 px-3 pt-3 sm:px-4 sm:pt-4">
              <h2 className="liquid-glass-thin rounded-full px-3 py-1.5 text-xs font-semibold text-ts-body">{t.previewTitle}</h2>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-ts-body">
                {language === 'zh' ? '作者' : 'Author'}
                <input
                  value={authorHandle}
                  maxLength={60}
                  onChange={event => setDraft(current => ({ ...current, authorHandle: event.target.value }))}
                  className="liquid-input min-h-11 w-32 rounded-full px-3 text-base sm:text-sm font-normal text-ts-ink focus-visible:outline-2 focus-visible:outline-ts-primary-ink"
                />
              </label>
              <div role="group" aria-label={language === 'zh' ? '卡片主题' : 'Card theme'} className="liquid-segment inline-flex max-w-full items-center gap-0.5 rounded-full p-1">
                {themes.map((item, index) => (
                  <label key={item.name} className={`liquid-pill ${themeIndex === index ? 'liquid-pill-active' : ''} inline-flex min-h-11 items-center rounded-full px-2 sm:px-2.5 text-xs font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ts-primary-ink`}>
                    <input
                      type="radio"
                      name="red-card-theme"
                      className="sr-only"
                      checked={themeIndex === index}
                      onChange={() => setDraft(current => ({ ...current, themeIndex: index }))}
                    />
                    {language === 'zh' ? item.zh : item.name}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 select-text scrollbar-thin">
              <article
                className="mx-auto w-full max-w-[360px] rounded-2xl shadow-lg overflow-hidden break-words"
                style={{ background: `linear-gradient(135deg, ${theme.top}, ${theme.bottom})`, color: theme.ink, fontFamily: cardFont }}
              >
                <div className="h-1.5" style={{ background: theme.accent }} />
                <header className="flex items-center gap-2.5 px-5 pt-4 pb-3 text-xs font-bold">
                  <span aria-hidden="true" className="size-6 shrink-0 rounded-full grid place-items-center text-white" style={{ background: theme.accent }}>{avatarLetter(author)}</span>
                  <span className="min-w-0">{author}</span>
                </header>
                <div
                  className="px-5 pb-4 text-[13px] leading-relaxed space-y-2 [&_h1]:text-lg [&_h1]:font-extrabold
                    [&_h2]:text-base [&_h2]:font-bold [&_h3]:font-bold [&_ul]:list-disc [&_ol]:list-decimal
                    [&_ul]:pl-5 [&_ol]:pl-5 [&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_pre]:whitespace-pre-wrap"
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                />
                <footer className="mx-5 border-t py-3 text-[10px] font-semibold" style={{ borderColor: `${theme.accent}55`, color: theme.accent }}>TemporalSync</footer>
              </article>
            </div>
          </div>

        </div>

        {/* Hidden file input */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept=".md"
          className="hidden"
        />

        {/* Global rich overlay toast alert */}
        {toast && (
          <div role={toast.error ? 'alert' : 'status'} className="liquid-popover fixed bottom-4 right-4 z-[100] max-w-[calc(100%-2rem)] sm:max-w-sm rounded-2xl px-4 py-3 text-ts-ink font-semibold text-sm flex items-center gap-2">
            {toast.error ? <CircleAlert size={14} className="shrink-0 text-red-600 dark:text-red-400" /> : <Check size={14} className="shrink-0 text-ts-success" />}
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    </div>
  );
};
