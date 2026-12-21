import { hashSourceText } from '../../shared/text-protection';
import type {
  BlockTranslationEntry,
  PageTextBlock,
  PageTextData,
  StructuredDensity,
} from '../pages/PaperReader/types';

function escapeEmphasisInline(text: string): string {
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\*/g, '\\*');
}

function collapseHeadingLine(text: string): string {
  return text.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
}

function isValidDoneEntry(
  block: PageTextBlock,
  entry: BlockTranslationEntry | undefined,
): entry is BlockTranslationEntry {
  if (!entry || entry.status !== 'done') return false;
  if (!entry.translation.trim()) return false;
  return entry.sourceHash === hashSourceText(block.text);
}

function toBlockquote(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => (line.trim().length > 0 ? `> ${line}` : '>'))
    .join('\n');
}

function shouldIncludeBlock(
  block: PageTextBlock,
  entry: BlockTranslationEntry | undefined,
): boolean {
  const role = block.role ?? 'body';
  if (role === 'skip' || role === 'header_footer') {
    return false;
  }

  const hasManualTranslation = Boolean(entry?.manualOverride && isValidDoneEntry(block, entry));

  if (role === 'formula' || role === 'table_cell' || role === 'figure_label' || role === 'reference') {
    return hasManualTranslation;
  }

  if (role === 'author') {
    return hasManualTranslation || block.text.trim().length > 0;
  }

  if (block.translatable === false) {
    return hasManualTranslation;
  }

  return block.text.trim().length > 0;
}

function formatBlockMarkdown(
  block: PageTextBlock,
  entry: BlockTranslationEntry | undefined,
  density: StructuredDensity,
): string {
  const role = block.role ?? 'body';
  const original = block.text.trim();
  const validEntry = isValidDoneEntry(block, entry);
  const translated = validEntry ? entry.translation.trim() : '';
  const hasTranslation = translated.length > 0;

  if (role === 'author') {
    const primary = hasTranslation ? translated : original;
    if (density === 'en-zh' && hasTranslation && translated !== original) {
      return `*${escapeEmphasisInline(primary)}*\n\n*${escapeEmphasisInline(original)}*`;
    }
    return `*${escapeEmphasisInline(primary)}*`;
  }

  const displayText = hasTranslation ? translated : original;

  const formatSingle = (text: string): string => {
    switch (role) {
      case 'title':
        return `# ${collapseHeadingLine(text)}`;
      case 'heading1':
      case 'heading':
      case 'appendix_heading':
        return `## ${collapseHeadingLine(text)}`;
      case 'heading2':
        return `### ${collapseHeadingLine(text)}`;
      case 'heading3':
        return `#### ${collapseHeadingLine(text)}`;
      case 'abstract':
        return toBlockquote(text);
      case 'caption':
        return `**${escapeEmphasisInline(text)}**`;
      case 'footnote':
        return `> *脚注*: ${text}`;
      default:
        return text;
    }
  };

  if (density === 'zh-only' || !hasTranslation || translated === original) {
    return formatSingle(displayText);
  }

  // 'en-zh' paired academic output
  switch (role) {
    case 'title':
      return `# ${collapseHeadingLine(translated)}\n\n*${escapeEmphasisInline(original)}*`;
    case 'heading1':
    case 'heading':
    case 'appendix_heading':
      return `## ${collapseHeadingLine(translated)}\n\n*${escapeEmphasisInline(original)}*`;
    case 'heading2':
      return `### ${collapseHeadingLine(translated)}\n\n*${escapeEmphasisInline(original)}*`;
    case 'heading3':
      return `#### ${collapseHeadingLine(translated)}\n\n*${escapeEmphasisInline(original)}*`;
    case 'abstract':
      return `${toBlockquote(original)}\n>\n${toBlockquote(translated)}`;
    case 'caption':
      return `**${escapeEmphasisInline(translated)}**\n\n*${escapeEmphasisInline(original)}*`;
    case 'footnote':
      return `> *脚注*: ${translated}\n>\n${toBlockquote(original)}`;
    default:
      return `${toBlockquote(original)}\n\n${translated}`;
  }
}

export function exportBilingualMarkdown(
  paperTitle: string,
  pagesText: PageTextData[],
  translationsByBlockId: Record<string, BlockTranslationEntry>,
  density: StructuredDensity,
): string {
  const safeTitle = paperTitle.trim() || 'Untitled Paper';
  const sections: string[] = [`# ${safeTitle}`];

  const sortedPages = [...pagesText].sort((a, b) => a.pageNumber - b.pageNumber);

  for (const page of sortedPages) {
    const blocks = [...(page.blocks ?? [])].sort((a, b) => a.index - b.index);
    const renderedBlocks: string[] = [];

    for (const block of blocks) {
      const entry = translationsByBlockId[block.id];
      if (!shouldIncludeBlock(block, entry)) continue;
      const md = formatBlockMarkdown(block, entry, density);
      if (md.trim().length > 0) {
        renderedBlocks.push(md);
      }
    }

    if (renderedBlocks.length === 0) continue;

    sections.push(`<!-- Page ${page.pageNumber} -->\n\n*[p.${page.pageNumber}]*`);
    sections.push(renderedBlocks.join('\n\n'));
  }

  return `${sections.join('\n\n')}\n`;
}

function sanitizeFilename(filename: string): string {
  const cleaned = filename
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/-+/g, '-')
    .slice(0, 120)
    .trim();
  const base = cleaned || 'paper-bilingual';
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`;
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeFilename(filename);
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
