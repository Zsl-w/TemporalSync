import { markdownToPlainText } from './markdown';

export type FrontmatterValue = string | number | boolean | string[];

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseValue(value: string): FrontmatterValue {
  const trimmed = value.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map(unquote)
      .filter(Boolean);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return unquote(trimmed);
}

export function parseFrontmatter(rawText: string): {
  data: Record<string, FrontmatterValue>;
  content: string;
} {
  const withoutBom = rawText.replace(/^\uFEFF/, '');
  const normalized = withoutBom.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return { data: {}, content: withoutBom };

  const closingFence = /^---[ \t]*(?:\n|$)/m.exec(normalized.slice(4));
  if (!closingFence) return { data: {}, content: withoutBom };
  const closingIndex = closingFence.index + 4;

  const data: Record<string, FrontmatterValue> = {};
  let listKey: string | null = null;
  for (const line of normalized.slice(4, closingIndex).split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const listItem = line.match(/^\s*-\s+(.+?)\s*$/);
    if (listKey && listItem) {
      const list = data[listKey];
      if (Array.isArray(list)) list.push(unquote(listItem[1]));
      else data[listKey] = [unquote(listItem[1])];
      continue;
    }
    listKey = null;
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    if (!key) continue;
    const value = line.slice(separator + 1).trim();
    data[key] = parseValue(value);
    if (!value) listKey = key;
  }

  return { data, content: normalized.slice(closingIndex + closingFence[0].length) };
}

export function parseMarkdownFile(fileName: string, rawText: string) {
  const { data, content: parsedContent } = parseFrontmatter(rawText);
  let content = parsedContent;
  let title = data.title ? String(data.title).trim() : '';
  let summary = data.summary || data.description
    ? String(data.summary || data.description).trim()
    : '';
  const rawTags = data.tags || data.keywords;
  let tags: string[] = [];

  if (Array.isArray(rawTags)) {
    tags = rawTags.map((tag) => String(tag).trim());
  } else if (typeof rawTags === 'string') {
    tags = rawTags.split(',').map((tag) => tag.trim());
  }

  if (!title) {
    const heading = content.match(/^(?:#\s+)(.+)$/m);
    if (heading) {
      title = heading[1].trim();
      content = content.replace(/^(?:#\s+)(.+)$/m, '').trim();
    } else {
      title = fileName.replace(/\.[^/.]+$/, '');
    }
  }

  if (!summary) {
    const plainText = markdownToPlainText(content)
      .replace(/^\s*(?:•|\d+\.)\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
    summary = `${plainText.slice(0, 120)}${plainText.length > 120 ? '...' : ''}`;
  }

  return { title, summary, tags: tags.filter(Boolean), content };
}
