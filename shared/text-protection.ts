interface TextSegment {
  value: string;
  masked: boolean;
}

const TOKEN_OPEN = '⟦';
const TOKEN_CLOSE = '⟧';

const URL_RE = /https?:\/\/[^\s<>()]+/gi;
const DOI_RE = /\b10\.\d{4,9}\/[^\s,;()<>[\]]+/g;
const INLINE_LATEX_RE = /\$([^\s$\n](?:[^$\n]{0,78}[^\s$\n])?)\$/g;
const SUB_SUP_VAR_RE = /(?<![A-Za-z0-9_Α-Ωα-ω])[A-Za-zΑ-Ωα-ω](?:_\{[A-Za-z0-9,+\-]{1,10}\}|\^\{[A-Za-z0-9,+\-*†‡]{1,10}\}){1,2}/g;
const CITATION_RE = /\[\s*\d+(?:\s*[-–—,]\s*\d+)*\s*\]/g;
const STAT_EXPR_RE =
  /\b(?:p\s*[<>=≤≥]\s*(?:0?\.\d+(?:[eE][-+]?\d+)?|\d+\.\d+[eE][-+]?\d+)|R(?:\^2|²)\s*=\s*\d+(?:\.\d+)?|CI\s*:?\s*-?\d+(?:\.\d+)?\s*(?:[-–—]|\bto\b)\s*-?\d+(?:\.\d+)?)/gi;

const TOKEN_PATTERN_RE = /[⟦〖]\s*[A-Z]+\d+\s*[⟧〗]/g;
const CJK_RE = /[\u4e00-\u9fff]/g;
const LATIN_LETTER_RE = /[A-Za-z]/g;
const ENGLISH_WORD_RE = /[A-Za-z]+(?:['’][A-Za-z]+)?/g;
const TRAILING_PUNCT_RE = /[.,;:!?]+$/;
const TRAILING_DOI_PUNCT_RE = /[.:!?]+$/;
const PLAIN_CURRENCY_RE = /^\d[\d,.\s]*$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function applyMaskRule(
  segments: TextSegment[],
  pattern: RegExp,
  prefix: string,
  sourceText: string,
  counters: Record<string, number>,
  tokens: Record<string, string>,
  transformMatch?: (raw: string, groups: string[]) => { core: string; suffix: string } | null,
): TextSegment[] {
  const next: TextSegment[] = [];

  for (const segment of segments) {
    if (segment.masked) {
      next.push(segment);
      continue;
    }

    pattern.lastIndex = 0;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(segment.value)) !== null) {
      const raw = match[0];
      const start = match.index;
      const groups = match.slice(1);
      const resolved = transformMatch ? transformMatch(raw, groups) : { core: raw, suffix: '' };

      if (!resolved || !resolved.core) {
        continue;
      }

      if (start > cursor) {
        next.push({ value: segment.value.slice(cursor, start), masked: false });
      }

      let tokenIndex = (counters[prefix] ?? 0) + 1;
      let token = `${TOKEN_OPEN}${prefix}${tokenIndex}${TOKEN_CLOSE}`;
      while (token in tokens || sourceText.includes(token)) {
        tokenIndex += 1;
        token = `${TOKEN_OPEN}${prefix}${tokenIndex}${TOKEN_CLOSE}`;
      }
      counters[prefix] = tokenIndex;
      tokens[token] = resolved.core;

      next.push({ value: token, masked: true });

      if (resolved.suffix) {
        next.push({ value: resolved.suffix, masked: false });
      }

      cursor = start + raw.length;
    }

    if (cursor < segment.value.length) {
      next.push({ value: segment.value.slice(cursor), masked: false });
    }
  }

  return next;
}

function stripTrailingPunctuation(raw: string, trailingRe: RegExp, minLength = 1): { core: string; suffix: string } | null {
  const punctMatch = raw.match(trailingRe);
  if (!punctMatch) {
    return raw.length >= minLength ? { core: raw, suffix: '' } : null;
  }
  const suffix = punctMatch[0];
  const core = raw.slice(0, raw.length - suffix.length);
  if (core.length < minLength) {
    return null;
  }
  return { core, suffix };
}

function stripForLanguageStats(text: string): string {
  return text
    .replace(TOKEN_PATTERN_RE, ' ')
    .replace(URL_RE, ' ')
    .replace(DOI_RE, ' ');
}

export function hashSourceText(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function protectInlineFragments(text: string): {
  maskedText: string;
  tokens: Record<string, string>;
} {
  const tokens: Record<string, string> = {};
  const counters: Record<string, number> = {};
  let segments: TextSegment[] = [{ value: text, masked: false }];

  // 1. URLs (strip trailing punctuation outside token)
  segments = applyMaskRule(segments, URL_RE, 'U', text, counters, tokens, (raw) => {
    const minLen = raw.toLowerCase().startsWith('https://') ? 9 : 8;
    return stripTrailingPunctuation(raw, TRAILING_PUNCT_RE, minLen);
  });

  // 2. DOIs
  segments = applyMaskRule(segments, DOI_RE, 'D', text, counters, tokens, (raw) =>
    stripTrailingPunctuation(raw, TRAILING_DOI_PUNCT_RE, 8),
  );

  // 3. Inline LaTeX (skip plain currency amounts and whitespace-bounded spans)
  segments = applyMaskRule(segments, INLINE_LATEX_RE, 'M', text, counters, tokens, (raw, groups) => {
    const inner = groups[0] ?? '';
    if (!inner || /^\s/.test(inner) || /\s$/.test(inner) || PLAIN_CURRENCY_RE.test(inner)) {
      return null;
    }
    return { core: raw, suffix: '' };
  });

  // 4. Explicit inline subscript/superscript math variables (e.g. d_{k}, d_{model}, W_{i}^{Q}, p_{FWE})
  segments = applyMaskRule(segments, SUB_SUP_VAR_RE, 'M', text, counters, tokens);

  // 5. Bracket citations
  segments = applyMaskRule(segments, CITATION_RE, 'C', text, counters, tokens);

  // 6. Inline statistical / math expressions
  segments = applyMaskRule(segments, STAT_EXPR_RE, 'M', text, counters, tokens);

  return {
    maskedText: segments.map((segment) => segment.value).join(''),
    tokens,
  };
}

export function restoreInlineFragments(
  translated: string,
  tokens: Record<string, string>,
): { text: string; missingTokens: string[] } {
  let result = translated;
  const missingTokens: string[] = [];

  for (const [tokenKey, original] of Object.entries(tokens)) {
    if (result.includes(tokenKey)) {
      result = result.split(tokenKey).join(original);
      continue;
    }

    const inner =
      tokenKey.startsWith(TOKEN_OPEN) && tokenKey.endsWith(TOKEN_CLOSE)
        ? tokenKey.slice(TOKEN_OPEN.length, -TOKEN_CLOSE.length)
        : tokenKey;
    const tolerantRe = new RegExp(`[⟦〖]\\s*${escapeRegExp(inner.trim())}\\s*[⟧〗]`, 'g');
    if (tolerantRe.test(result)) {
      tolerantRe.lastIndex = 0;
      result = result.replace(tolerantRe, () => original);
    } else {
      missingTokens.push(tokenKey);
    }
  }

  return { text: result, missingTokens };
}

export function validateTranslationQuality(
  source: string,
  translated: string,
  tokens?: Record<string, string>,
): { ok: boolean; reason?: string } {
  if (!translated || !translated.trim()) {
    return { ok: false, reason: 'Empty translation' };
  }

  if (tokens && Object.keys(tokens).length > 0) {
    const { missingTokens } = restoreInlineFragments(translated, tokens);
    if (missingTokens.length > 0) {
      return { ok: false, reason: `Missing protected token(s): ${missingTokens.join(', ')}` };
    }
  }

  // Reject hallucinated placeholder tokens that were never emitted for this source text.
  const allowedInner = new Set(
    Object.keys(tokens ?? {}).map((key) =>
      (key.startsWith(TOKEN_OPEN) && key.endsWith(TOKEN_CLOSE)
        ? key.slice(TOKEN_OPEN.length, -TOKEN_CLOSE.length)
        : key
      ).trim(),
    ),
  );
  // Exempt tokens literally present in the source text (e.g. 〖...〗 notation).
  const sourceLiterals = new Set<string>();
  TOKEN_PATTERN_RE.lastIndex = 0;
  let sourceMatch: RegExpExecArray | null;
  while ((sourceMatch = TOKEN_PATTERN_RE.exec(source)) !== null) {
    if (sourceMatch[0].startsWith('〖') && sourceMatch[0].endsWith('〗')) {
      sourceLiterals.add(sourceMatch[0].slice(1, -1).trim());
    }
  }
  TOKEN_PATTERN_RE.lastIndex = 0;
  let strayMatch: RegExpExecArray | null;
  while ((strayMatch = TOKEN_PATTERN_RE.exec(translated)) !== null) {
    const inner = strayMatch[0].slice(1, -1).trim();
    const isSourceLiteral = strayMatch[0].startsWith('〖') && strayMatch[0].endsWith('〗') && sourceLiterals.has(inner);
    if (!allowedInner.has(inner) && !isSourceLiteral) {
      return { ok: false, reason: `Unexpected hallucinated placeholder token: ${strayMatch[0]}` };
    }
  }

  const cleanedSource = stripForLanguageStats(source);
  const latinLetters = (cleanedSource.match(LATIN_LETTER_RE) ?? []).length;
  const words = (cleanedSource.match(ENGLISH_WORD_RE) ?? []).length;
  const sourceCjk = (cleanedSource.match(CJK_RE) ?? []).length;
  const sourceNonSpace = cleanedSource.replace(/\s+/g, '').length;
  const sourceCjkRatio = sourceNonSpace > 0 ? sourceCjk / sourceNonSpace : 0;

  if (latinLetters >= 60 && words >= 10 && sourceCjkRatio < 0.15) {
    const cleanedTranslated = stripForLanguageStats(translated);
    const translatedCjk = (cleanedTranslated.match(CJK_RE) ?? []).length;
    const translatedNonSpace = cleanedTranslated.replace(/\s+/g, '').length;
    const translatedCjkRatio = translatedNonSpace > 0 ? translatedCjk / translatedNonSpace : 0;

    if (translatedCjkRatio < 0.08 && translatedCjk < 4) {
      return {
        ok: false,
        reason: 'Translation appears untranslated (insufficient Chinese characters)',
      };
    }
  }

  return { ok: true };
}
