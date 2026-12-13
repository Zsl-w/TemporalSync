import DOMPurify from 'dompurify';
import { marked, type MarkedToken, type Token } from 'marked';

export interface SafeMarkdownOptions {
  stripFirstImage?: boolean;
  cleanCodeFences?: boolean;
  breaks?: boolean;
}

const firstImage = /!\[.*?\]\((.*?)\)|<img\b[^>]*>/i;

// Reject executable schemes even when disguised with URL control characters.
function isSafeUrl(url: string): boolean {
  const normalized = url.replace(/[\u0000-\u0020\u007f]/g, '');
  return !/\\/.test(normalized)
    && !/^\/\//.test(normalized)
    && (!/^[a-z][a-z\d+.-]*:/i.test(normalized)
      || /^(?:https?|mailto|tel):/i.test(normalized));
}

export function renderSafeMarkdown(markdown: string, options?: SafeMarkdownOptions): string {
  if (!markdown) return '';
  let processed = options?.stripFirstImage ? markdown.replace(firstImage, '') : markdown;
  if (options?.cleanCodeFences) {
    processed = processed.replace(/(^[ \t]*```[^\r\n]*\r?\n)([\s\S]*?)(^[ \t]*```[ \t]*\r?$)/gm,
      (_match: string, opening: string, body: string, closing: string) =>
        opening + body.replace(/^(?:[ \t]*\r?\n)+/, '') + closing);
  }
  const html = marked.parse(processed, { async: false, breaks: options?.breaks ?? false });

  // The default Node export is an uninitialized factory. Never return raw HTML
  // when no DOM-backed sanitizer is available; pure text helpers still work.
  if (typeof DOMPurify.sanitize !== 'function' || DOMPurify.isSupported === false) return '';
  const fragment = DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true, ADD_ATTR: ['target'] });
  if (!fragment) return '';
  for (const element of fragment.querySelectorAll('[href], [src], [xlink\\:href]')) {
    for (const attribute of ['href', 'src', 'xlink:href']) {
      const value = element.getAttribute(attribute);
      if (value !== null && !isSafeUrl(value)) element.removeAttribute(attribute);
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
  const match = markdown.match(firstImage);
  if (!match) return null;
  const source = match[1] ?? match[0].match(/\s+src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    ?.slice(1).find((value) => value !== undefined);
  if (!source) return null;
  const url = source.trim();
  return /^(?:https?:\/\/|\/)/i.test(url) && isSafeUrl(url)
    && !/[\u0000-\u0020\u007f]/.test(url) ? url : null;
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
