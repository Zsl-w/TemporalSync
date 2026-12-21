import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, RefreshCw, Code, Copy, Check, Upload, CircleAlert } from 'lucide-react';
import { useSettings } from '../context/SettingsContext';
import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const colors = {
  ink: '#24302f',
  title: '#223030',
  body: '#4f5b58',
  muted: '#7a817b',
  green: '#275E61',
  greenText: '#275E61',
  greenSoft: '#edf5f5',
  paper: '#fffdf8',
  blueText: '#275E61',
  blueSoft: '#edf5f5',
  warmSoft: '#fffaf2',
  border: '#eee6d6',
};

function escapeHtml(value: string) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function smartJoinLines(lines: string[]) {
  if (lines.length === 0) return '';
  let result = lines[0];
  const CJK_REGEX = /[\u4e00-\u9fa5\u3040-\u30ff\u3400-\u4dbf\uf900-\ufaff\uff00-\uffef]/;
  for (let i = 1; i < lines.length; i++) {
    const prev = result.trimEnd();
    const curr = lines[i].trimStart();
    if (prev === '' || curr === '') {
      result += curr;
      continue;
    }
    const lastChar = prev[prev.length - 1];
    const firstChar = curr[0];
    if (CJK_REGEX.test(lastChar) || CJK_REGEX.test(firstChar)) {
      result = prev + curr;
    } else {
      result = prev + ' ' + curr;
    }
  }
  return result;
}

const sansFont = "-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Helvetica Neue',Arial,sans-serif";
const draftKey = 'ts-wechat-markdown';

function safeUrl(value: string): boolean {
  if (/[\u0000-\u0020\u007f\\]/.test(value)) return false;
  if (/^\/\//.test(value)) return false;
  try {
    const url = new URL(value, 'https://example.invalid/');
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol);
  } catch {
    return false;
  }
}

const inlineParser = new Marked({
  renderer: {
    html: ({ text }) => escapeHtml(text),
    codespan: ({ text }) => `<code style="padding:2px 5px;border-radius:4px;background:${colors.greenSoft};color:${colors.greenText};font-size:13px;font-family:${sansFont};">${escapeHtml(text)}</code>`,
    strong({ tokens }) {
      return `<strong style="padding:1px 4px;border-radius:4px;background:${colors.greenSoft};color:${colors.greenText};font-weight:800;">${this.parser.parseInline(tokens)}</strong>`;
    },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      return safeUrl(href)
        ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="color:${colors.greenText};text-decoration:underline;">${label}</a>`
        : label;
    },
    image: ({ text }) => escapeHtml(text),
  },
});

function inlineMarkdown(value: string) {
  return inlineParser.parseInline(value, { async: false, gfm: true });
}

function paragraph(text: string) {
  return `<p style="margin:0 0 16px;color:${colors.body};font-size:15px;line-height:1.95;text-align:left;">${inlineMarkdown(text)}</p>`;
}

function h1(text: string) {
  return `<h1 style="margin:0 0 12px;color:${colors.title};font-size:26px;line-height:1.35;font-weight:800;letter-spacing:0;font-family:'Roboto Condensed',${sansFont};">${inlineMarkdown(text)}</h1>`;
}

function h2(text: string) {
  const match = text.match(/^(\d{1,2})[\s.、-]+(.+)$/);
  const no = match ? match[1].padStart(2, '0') : '';
  const title = match ? match[2] : text;
  if (no) {
    return `<section style="margin:30px 0 14px;"><p style="margin:0;color:${colors.ink};font-size:19px;line-height:1.6;font-weight:800;font-family:'Roboto Condensed',${sansFont};"><span style="display:inline-block;width:34px;height:34px;margin-right:8px;border-radius:50%;background:${colors.blueSoft};color:${colors.blueText};text-align:center;line-height:34px;font-family:'Roboto Condensed',${sansFont};font-size:16px;font-weight:800;">${no}</span>${inlineMarkdown(title)}</p></section>`;
  }
  return `<p style="margin:28px 0 12px;color:${colors.blueText};font-size:17px;line-height:1.7;font-weight:800;font-family:'Roboto Condensed',${sansFont};">${inlineMarkdown(text)}</p>`;
}

function h3(text: string) {
  return `<p style="margin:24px 0 10px;color:${colors.blueText};font-size:16px;line-height:1.7;font-weight:800;font-family:'Roboto Condensed',${sansFont};">${inlineMarkdown(text)}</p>`;
}

function h4(text: string) {
  return `<p style="margin:20px 0 8px;color:${colors.greenText};font-size:15px;line-height:1.7;font-weight:800;font-family:'Roboto Condensed',${sansFont};"><span style="display:inline-block;width:6px;height:6px;margin-right:7px;border-radius:50%;background:${colors.green};vertical-align:middle;"></span>${inlineMarkdown(text)}</p>`;
}

function image(alt: string, src: string) {
  if (!safeUrl(src)) return paragraph(alt);
  const safeAlt = escapeHtml(alt || '图片');
  const safeSrc = escapeHtml(src);
  return `<section style="margin:22px 0;text-align:center;"><img src="${safeSrc}" alt="${safeAlt}" style="display:block;width:100%;max-width:100%;height:auto;border-radius:8px;border:1px solid ${colors.border};"></section>`;
}

function quote(lines: string[]) {
  const content = inlineMarkdown(smartJoinLines(lines));
  return `<section style="margin:0 0 24px;padding:14px 15px;border-left:4px solid ${colors.green};background:${colors.greenSoft};border-radius:0 8px 8px 0;"><p style="margin:0;color:${colors.body};font-size:15px;line-height:1.85;text-align:left;">${content}</p></section>`;
}

function cleanCodeBlock(code: string): string {
  let text = code.replace(/\r\n/g, '\n').replace(/\r/g, '').replace(/^[\n]+/, '').replace(/[\n]+$/, '');
  const lines = text.split('\n');
  if (lines.length > 0) {
    const line0Match = lines[0].match(/^[ \t]+/);
    if (line0Match) {
      const line0Indent = line0Match[0].length;
      const line1Indent = lines.length > 1 && lines[1].trim() ? (lines[1].match(/^[ \t]+/)?.[0]?.length || 0) : 0;
      if (line0Indent > 0 && line1Indent === 0) {
        lines[0] = lines[0].trimStart();
        text = lines.join('\n');
      }
    }
  }
  return text;
}

function codeBlock(code: string, lang = '') {
  const label = lang ? escapeHtml(lang) : 'CODE';
  const cleaned = cleanCodeBlock(code);
  const formattedCode = escapeHtml(cleaned)
    .replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;')
    .replace(/ /g, '&nbsp;')
    .replace(/\n/g, '<br>');
  return `<section style="margin:0 0 22px;border:1px solid ${colors.border};background:${colors.greenSoft};border-radius:8px;overflow:hidden;"><section style="padding:8px 12px;background:${colors.greenSoft};border-bottom:1px solid ${colors.border};"><p style="margin:0;color:${colors.greenText};font-size:13px;font-weight:800;line-height:1.6;font-family:'Barlow Condensed',${sansFont};">${label}</p></section><section style="padding:14px 15px;"><p style="margin:0;color:${colors.ink};font-size:13px;line-height:1.8;font-family:${sansFont};white-space:pre-wrap;text-align:left;">${formattedCode}</p></section></section>`;
}

function list(items: string[], start: number | null) {
  const tag = start === null ? 'ul' : 'ol';
  const attributes = start === null ? '' : ` start="${start}"`;
  return `<${tag}${attributes} style="margin:20px 0;padding:14px 15px 14px 38px;border:1px solid #e9e0d0;background:${colors.warmSoft};border-radius:8px;list-style-type:${start === null ? 'disc' : 'decimal'};">${items.map(item => `<li style="margin:6px 0;color:#5f6964;font-size:15px;line-height:1.85;text-align:left;">${inlineMarkdown(item)}</li>`).join('')}</${tag}>`;
}

function table(lines: string[]) {
  const rows = lines
    .map(line => line.trim())
    .filter(line => line.startsWith('|'))
    .map(line => line.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim()))
    .filter(cells => !cells.every(cell => /^:?-{3,}:?$/.test(cell)));
  if (!rows.length) return '';
  const [head, ...body] = rows;
  const headHtml = head.map(cell => `<th style="padding:11px 10px;background:${colors.blueSoft};color:${colors.blueText};font-size:14px;line-height:1.6;text-align:left;font-weight:800;border-bottom:1px solid #d8e5ea;">${inlineMarkdown(cell)}</th>`).join('');
  const bodyHtml = body.map((row, rowIndex) => {
    const isLast = rowIndex === body.length - 1;
    return `<tr>${row.map((cell, cellIndex) => `<td style="padding:11px 10px;color:${cellIndex === 0 ? colors.ink : '#5f6964'};font-size:14px;line-height:1.75;${cellIndex === 0 ? 'font-weight:700;' : ''}${isLast ? '' : `border-bottom:1px solid ${colors.border};`}">${inlineMarkdown(cell)}</td>`).join('')}</tr>`;
  }).join('');
  return `<section style="margin:24px 0;"><table style="width:100%;border-collapse:separate;border-spacing:0;border:1px solid #e4ddd0;border-radius:8px;overflow:hidden;background:${colors.paper};"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></section>`;
}

function hr() {
  return `<section style="margin:30px 0;text-align:center;"><span style="display:inline-block;width:96px;height:1px;background:#d9d2c4;vertical-align:middle;line-height:0;font-size:0;overflow:hidden;">&nbsp;</span></section>`;
}

function wrapDocument(content: string) {
  return `<section style="max-width:720px;margin:0 auto;padding:28px 24px 56px;background:${colors.paper};font-family:${sansFont};color:${colors.ink};">${content}</section>`;
}

function convertMarkdownToWechatHtml(markdown: string) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const output: string[] = [];
  let paragraphLines: string[] = [];
  let quoteLines: string[] = [];
  let listItems: string[] = [];
  let listStart: number | null = null;

  function flushParagraph() {
    if (paragraphLines.length) {
      output.push(paragraph(smartJoinLines(paragraphLines)));
      paragraphLines = [];
    }
  }

  function flushQuote() {
    if (quoteLines.length) {
      output.push(quote(quoteLines));
      quoteLines = [];
    }
  }

  function flushList() {
    if (listItems.length) {
      output.push(list(listItems, listStart));
      listItems = [];
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      flushParagraph();
      flushQuote();
      flushList();
      continue;
    }

    if (/^---+\s*$/.test(trimmed)) {
      flushParagraph();
      flushQuote();
      flushList();
      output.push(hr());
      continue;
    }

    const fence = trimmed.match(/^```([A-Za-z0-9_+.#-]*)\s*$/);
    if (fence) {
      flushParagraph();
      flushQuote();
      flushList();
      const lang = fence[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      output.push(codeBlock(codeLines.join('\n'), lang));
      continue;
    }

    if (trimmed.startsWith('|')) {
      flushParagraph();
      flushQuote();
      flushList();
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i]);
        i += 1;
      }
      i -= 1;
      output.push(table(tableLines));
      continue;
    }

    if (trimmed.startsWith('>')) {
      flushParagraph();
      flushList();
      quoteLines.push(trimmed.replace(/^>\s?/, ''));
      continue;
    }

    const listMatch = trimmed.match(/^(?:(\d{1,9})\.|[-*+])\s+(.+)$/);
    if (listMatch) {
      flushParagraph();
      flushQuote();
      const start = listMatch[1] === undefined ? null : Number(listMatch[1]);
      if ((start === null) !== (listStart === null)) flushList();
      if (listItems.length === 0) listStart = start;
      listItems.push(listMatch[2]);
      continue;
    }

    flushQuote();
    flushList();

    if (trimmed.startsWith('# ')) {
      flushParagraph();
      output.push(h1(trimmed.slice(2).trim()));
      continue;
    }
    if (trimmed.startsWith('## ')) {
      flushParagraph();
      output.push(h2(trimmed.slice(3).trim()));
      continue;
    }
    if (trimmed.startsWith('### ')) {
      flushParagraph();
      output.push(h3(trimmed.slice(4).trim()));
      continue;
    }
    if (trimmed.startsWith('#### ')) {
      flushParagraph();
      output.push(h4(trimmed.slice(5).trim()));
      continue;
    }

    const imageMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imageMatch) {
      flushParagraph();
      output.push(image(imageMatch[1], imageMatch[2]));
      continue;
    }

    paragraphLines.push(trimmed);
  }

  flushParagraph();
  flushQuote();
  flushList();

  return wrapDocument(output.join('\n'));
}

const getExampleMarkdown = () => {
  return `# 用 AI 读医学论文，我会先问这 3 个问题

> AI 工作台便签：这篇不是教你把论文丢给 AI 直接总结，而是把 AI 当成一个帮你拆结构的同桌。

## 01 先问问题，不急着要总结

读医学论文时，我会先让 AI 帮我找出研究问题、研究对象、方法和主要指标，而不是直接生成一段看起来很完整的摘要。

真正重要的不是 \`AI summary\` 写得像不像，而是 **它有没有帮你把问题拆清楚**。

- 研究对象是谁？
- 主要任务是什么？
- 结论依赖哪些数据和指标？

### 一个可以直接复制的提问方式

\`\`\`text
请帮我拆解这篇论文：研究问题、研究对象、数据来源、方法、评价指标、主要结论和局限。
不要直接写成摘要，先用表格列出结构。
\`\`\`

| 字段 | 自习时要看什么 |
| --- | --- |
| 研究问题 | 论文到底想解决哪一个医学或临床问题 |
| 数据来源 | 数据来自公开数据集、医院真实数据，还是模拟样本 |
| 评价指标 | 指标是否真的对应医学场景里的有效性 |

## 02 把回答拆成证据和局限

AI 给出的结论要被拆开：一边放它引用到的证据，一边放它没有说清楚的限制。
`;
};

export const WeChatConverter = () => {
  const { language, theme, setTheme } = useSettings();
  const navigate = useNavigate();
  const [markdown, setMarkdown] = useState(() => {
    try {
      return localStorage.getItem(draftKey) ?? getExampleMarkdown();
    } catch {
      return getExampleMarkdown();
    }
  });
  const [toast, setToast] = useState<{ message: string; error: boolean } | null>(null);
  const toastTimer = useRef<number | null>(null);
  const toastActive = useRef(false);
  const previewRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const previewHtml = useMemo(() => {
    return DOMPurify.sanitize(convertMarkdownToWechatHtml(markdown), { ADD_ATTR: ['target'] });
  }, [markdown]);

  useEffect(() => {
    try {
      localStorage.setItem(draftKey, markdown);
    } catch {
      // Editing still works when browser storage is unavailable.
    }
  }, [markdown]);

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

  const handleReset = () => {
    setMarkdown(getExampleMarkdown());
    showToast(language === 'zh' ? '已恢复示例数据' : 'Restored example content');
  };

  const handleImportClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result;
      if (typeof text === 'string') {
        setMarkdown(text);
        showToast(language === 'zh' ? '文件导入成功' : 'Imported successfully');
      }
    };
    reader.readAsText(file);
  };

  const copyHtml = async () => {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(previewHtml);
      showToast(language === 'zh' ? 'HTML 源码已复制' : 'HTML copied to clipboard');
    } catch (_) {
      showToast(language === 'zh' ? '复制失败，请手动选择复制' : 'Copy failed. Select and copy the content manually.', true);
    }
  };

  const copyRich = async () => {
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        const textPlain = previewRef.current?.innerText || '';
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([previewHtml], { type: 'text/html' }),
            'text/plain': new Blob([textPlain], { type: 'text/plain' }),
          }),
        ]);
        showToast(language === 'zh' ? '排版格式已复制，请直接粘贴到公众号后台' : 'Rich text copied for WeChat official editor');
      } else {
        throw new Error('ClipboardItem not supported');
      }
    } catch (_) {
      try {
        const selection = window.getSelection();
        if (!previewRef.current || !selection) throw new Error('Selection unavailable');
        const range = document.createRange();
        range.selectNodeContents(previewRef.current);
        selection.removeAllRanges();
        selection.addRange(range);
        if (!document.execCommand('copy')) throw new Error('Copy command failed');
        selection.removeAllRanges();
        showToast(language === 'zh' ? '已复制排版内容' : 'Copied formatted content');
      } catch {
        showToast(language === 'zh' ? '复制失败，请手动选择复制' : 'Copy failed. Select and copy the content manually.', true);
      }
    }
  };

  const t = {
    zh: {
      title: '时韵公众号排版转换器',
      editorTitle: 'Markdown 原文',
      previewTitle: '公众号实机排版预览',
      previewHint: '复制后可直接在公众号后台编辑器粘贴与微调',
      reset: '恢复示例',
      import: '导入 MD',
      copyHtml: '复制 HTML',
      copyRich: '复制到公众号'
    },
    en: {
      title: 'Shiyun WeChat Post Formatter',
      editorTitle: 'Markdown Source',
      previewTitle: 'WeChat Preview Layout',
      previewHint: 'Copy and paste directly into WeChat official post editor dashboard',
      reset: 'Restore Sample',
      import: 'Import MD',
      copyHtml: 'Copy HTML Source',
      copyRich: 'Copy Rich Layout'
    }
  }[language];

  const appearanceOptions = [
    { value: 'light', label: language === 'zh' ? '浅色' : 'Light' },
    { value: 'dark', label: language === 'zh' ? '深色' : 'Dark' },
    { value: 'system', label: language === 'zh' ? '跟随系统' : 'System' },
  ] as const;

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
              <span>{language === 'zh' ? '返回工具集' : 'Back'}</span>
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
              onClick={copyHtml}
              className="liquid-btn inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink cursor-pointer"
            >
              <Code size={13} />
              <span>{t.copyHtml}</span>
            </button>

            <button
              onClick={copyRich}
              className="liquid-btn-primary inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold"
            >
              <Copy size={13} />
              <span>{t.copyRich}</span>
            </button>
          </div>
        </header>

        {/* Editor & Preview Workspace grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 lg:h-[max(32rem,calc(100dvh-16rem))]">

          {/* Left pane: Editor */}
          <div className="liquid-glass-thick flex min-w-0 min-h-0 flex-col gap-3 rounded-3xl h-[360px] lg:h-full p-3 sm:p-4">
            <label htmlFor="wechat-markdown" className="liquid-glass-thin self-start rounded-full px-3 py-1.5 text-xs font-semibold text-ts-body">
              {t.editorTitle}
            </label>
            <textarea
              id="wechat-markdown"
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              className="liquid-input flex-1 min-h-0 w-full rounded-2xl p-3 sm:p-4 text-ts-ink placeholder:text-ts-muted text-base sm:text-sm resize-none leading-relaxed focus-visible:outline-2 focus-visible:outline-ts-primary-ink"
              spellCheck="false"
              placeholder="Type or paste markdown..."
            />
          </div>

          {/* Right pane: WeChat Preview */}
          <div className="liquid-glass flex min-w-0 min-h-0 flex-col rounded-3xl overflow-hidden h-[500px] lg:h-full">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3 sm:px-4 sm:pt-4">
              <h2 className="liquid-glass-thin rounded-full px-3 py-1.5 text-xs font-semibold text-ts-body" title={t.previewHint}>{t.previewTitle}</h2>
              <div role="group" aria-label={language === 'zh' ? '工作台外观' : 'Workbench appearance'} className="liquid-segment inline-flex max-w-full items-center gap-0.5 rounded-full p-1">
                {appearanceOptions.map(({ value, label }) => (
                  <label key={value} className={`liquid-pill ${theme === value ? 'liquid-pill-active' : ''} inline-flex min-h-11 items-center rounded-full px-2.5 text-xs font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ts-primary-ink`}>
                    <input type="radio" name="wechat-appearance" className="sr-only" checked={theme === value} onChange={() => setTheme(value)} />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 select-text scrollbar-thin">
              <div
                ref={previewRef}
                className="max-w-[620px] mx-auto rounded-xl shadow-lg ring-1 ring-black/10 dark:ring-white/15 overflow-hidden [overflow-wrap:anywhere]"
                style={{ backgroundColor: colors.paper }}
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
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
