import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  extractSafeCoverUrl,
  getReadTime,
  isSafeUrl,
  markdownToPlainText,
  validateCoverUrl,
} from '../../shared/markdown-text';

export { extractSafeCoverUrl, getReadTime, markdownToPlainText };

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

export function formatDate(dateStr: string, locale: 'zh' | 'en' = 'zh'): string {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr || '';
  if (locale === 'zh') return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}
