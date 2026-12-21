import DOMPurify from 'dompurify';
import { marked, type MarkedToken, type Token } from 'marked';

export interface SafeMarkdownOptions {
  stripFirstImage?: boolean;
  stripCoverUrl?: string | null;
  cleanCodeFences?: boolean;
  breaks?: boolean;
}

export const SAFE_MARKDOWN_FORBID_TAGS = [
  'style',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'optgroup',
  'fieldset',
] as const;

export const SAFE_MARKDOWN_FORBID_ATTR = ['style'] as const;

export const SAFE_MARKDOWN_DOMPURIFY_CONFIG = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: [...SAFE_MARKDOWN_FORBID_TAGS],
  FORBID_ATTR: [...SAFE_MARKDOWN_FORBID_ATTR],
  RETURN_DOM_FRAGMENT: true as const,
  ADD_ATTR: ['target'],
};

const htmlImgTag = /<img\b[^>]*>/i;
const htmlSrcAttr = /\s+src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

// Reject executable schemes even when disguised with URL control characters.
function isSafeUrl(url: string): boolean {
  const normalized = url.replace(/[\u0000-\u0020\u007f]/g, '');
  return !/\\/.test(normalized)
    && !/^\/\//.test(normalized)
    && (!/^[a-z][a-z\d+.-]*:/i.test(normalized)
      || /^(?:https?|mailto|tel):/i.test(normalized));
}

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?^---[ \t]*(?:\n|$)/m, (match, offset: number) => offset === 0 ? '' : match);
}

function extractSrcFromHtmlToken(rawHtml: string): string | null | undefined {
  const cleaned = rawHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|code|pre)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const match = cleaned.match(htmlImgTag);
  if (!match) return undefined;
  const source = match[0].match(htmlSrcAttr)?.slice(1).find((value) => value !== undefined);
  return source ?? null;
}

function findFirstImageSource(tokens: readonly Token[]): string | null | undefined {
  for (const token of tokens) {
    const item = token as MarkedToken;
    switch (item.type) {
      case 'code':
      case 'codespan':
      case 'def':
      case 'checkbox':
      case 'hr':
      case 'space':
      case 'br':
      case 'escape':
        continue;
      case 'image':
        return item.href;
      case 'html': {
        const htmlSrc = extractSrcFromHtmlToken(item.text);
        if (htmlSrc !== undefined) return htmlSrc;
        continue;
      }
      case 'list':
        for (const entry of item.items) {
          const found = findFirstImageSource(entry.tokens);
          if (found !== undefined) return found;
        }
        continue;
      case 'table':
        for (const row of [item.header, ...item.rows]) {
          for (const cell of row) {
            const found = findFirstImageSource(cell.tokens);
            if (found !== undefined) return found;
          }
        }
        continue;
      case 'heading':
      case 'paragraph':
      case 'blockquote':
      case 'strong':
      case 'em':
      case 'del':
      case 'link': {
        const found = findFirstImageSource(item.tokens);
        if (found !== undefined) return found;
        continue;
      }
      case 'text':
        if (item.tokens) {
          const found = findFirstImageSource(item.tokens);
          if (found !== undefined) return found;
        }
        continue;
      default:
        if ('tokens' in item && Array.isArray(item.tokens)) {
          const found = findFirstImageSource(item.tokens);
          if (found !== undefined) return found;
        }
    }
  }
  return undefined;
}

function validateCoverUrl(source: string | null | undefined): string | null {
  if (!source) return null;
  const url = source.trim();
  return /^(?:https?:\/\/|\/)/i.test(url) && isSafeUrl(url)
    && !/[\u0000-\u0020\u007f]/.test(url) ? url : null;
}

function stripMatchingFirstImage(fragment: DocumentFragment, coverUrl: string): void {
  const firstImg = fragment.querySelector('img');
  if (!firstImg) return;
  const imgSrc = firstImg.getAttribute('src')?.trim() ?? '';
  if (imgSrc !== coverUrl) return;
  const parent = firstImg.parentElement;
  firstImg.remove();
  if (parent && parent.tagName === 'A' && !parent.textContent?.trim() && parent.children.length === 0) {
    const grandParent = parent.parentElement;
    parent.remove();
    if (grandParent && grandParent.tagName === 'P' && !grandParent.textContent?.trim() && grandParent.children.length === 0) {
      grandParent.remove();
    }
  } else if (parent && parent.tagName === 'P' && !parent.textContent?.trim() && parent.children.length === 0) {
    parent.remove();
  }
}

export function renderSafeMarkdown(markdown: string, options?: SafeMarkdownOptions): string {
  if (!markdown) return '';
  let processed = markdown;
  if (options?.cleanCodeFences) {
    processed = processed.replace(/(^[ \t]*```[^\r\n]*\r?\n)([\s\S]*?)(^[ \t]*```[ \t]*\r?$)/gm,
      (_match: string, opening: string, body: string, closing: string) =>
        opening + body.replace(/^(?:[ \t]*\r?\n)+/, '') + closing);
  }
  const html = marked.parse(processed, { async: false, breaks: options?.breaks ?? false });

  // The default Node export is an uninitialized factory. Never return raw HTML
  // when no DOM-backed sanitizer is available; pure text helpers still work.
  if (typeof DOMPurify.sanitize !== 'function' || DOMPurify.isSupported === false) return '';
  const fragment = DOMPurify.sanitize(html, SAFE_MARKDOWN_DOMPURIFY_CONFIG);
  if (!fragment) return '';
  for (const element of fragment.querySelectorAll('[href], [src], [xlink\\:href]')) {
    for (const attribute of ['href', 'src', 'xlink:href']) {
      const value = element.getAttribute(attribute);
      if (value !== null && !isSafeUrl(value)) element.removeAttribute(attribute);
    }
  }
  if (options?.stripFirstImage) {
    const coverToStrip = options.stripCoverUrl !== undefined
      ? validateCoverUrl(options.stripCoverUrl)
      : extractSafeCoverUrl(markdown);
    if (coverToStrip) {
      stripMatchingFirstImage(fragment, coverToStrip);
    }
  }
  for (const anchor of fragment.querySelectorAll('a')) {
    if (/^https?:\/\//i.test(anchor.getAttribute('href')?.trim() ?? '')
      || anchor.getAttribute('target')?.toLowerCase() === '_blank') {
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
  }
  const container = fragment.ownerDocument.createElement('div');
  container.append(fragment);
  return container.innerHTML;
}

export function extractSafeCoverUrl(markdown: string): string | null {
  if (!markdown) return null;
  const body = stripFrontmatter(markdown);
  const firstSource = findFirstImageSource(marked.lexer(body));
  return validateCoverUrl(firstSource);
}

function tokensToPlainText(tokens: readonly Token[]): string {
  // Only built-in tokens from the default lexer are used here.
  return tokens.map((token) => {
    const item = token as MarkedToken;
    switch (item.type) {
      case 'image':
      case 'def':
      case 'checkbox':
      case 'hr': return '';
      case 'space': return item.raw;
      case 'br': return '\n';
      case 'code': return `${item.text}\n\n`;
      case 'codespan':
      case 'escape': return item.text;
      case 'html': return item.text
        .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '');
      case 'list': return item.items.map((entry, index) => {
        const marker = item.ordered ? `${Number(item.start) + index}.` : '•';
        return `${marker} ${tokensToPlainText(entry.tokens).trim()}`;
      }).join('\n') + '\n\n';
      case 'table': return [item.header, ...item.rows]
        .map((row) => row.map((cell) => tokensToPlainText(cell.tokens)).join(' | '))
        .join('\n') + '\n\n';
      case 'heading':
      case 'paragraph':
      case 'blockquote': return `${tokensToPlainText(item.tokens)}\n\n`;
      case 'text': return item.tokens ? tokensToPlainText(item.tokens) : item.text;
      default: return tokensToPlainText(item.tokens);
    }
  }).join('');
}

export function markdownToPlainText(markdown: string): string {
  if (!markdown) return '';
  const body = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?^---[ \t]*(?:\n|$)/m, (match, offset: number) => offset === 0 ? '' : match);
  return tokensToPlainText(marked.lexer(body))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function formatDate(dateStr: string, locale: 'zh' | 'en' = 'zh'): string {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr || '';
  if (locale === 'zh') return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

export function getReadTime(content: string, isZh: boolean = true): string {
  const text = typeof content === 'string' ? markdownToPlainText(content) : '';
  const chineseChars = (text.match(/\p{Script=Han}/gu) ?? []).length;
  const words = (text.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
  const estimate = Math.ceil(words / 200 + chineseChars / 400);
  const minutes = Number.isNaN(estimate) ? 1 : Math.max(1, estimate);
  return isZh ? `${minutes} 分钟阅读` : `${minutes} min read`;
}
