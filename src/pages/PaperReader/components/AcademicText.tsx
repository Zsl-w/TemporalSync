import React from 'react';

export type AcademicTextSegment =
  | { kind: 'text'; value: string }
  | { kind: 'math'; base: string; sub?: string; sup?: string }
  | { kind: 'sup'; value: string }
  | { kind: 'sub'; value: string };

const ACADEMIC_TOKEN_RE =
  /([A-Za-zΑ-Ωα-ω])(?:_\{([A-Za-z0-9,+\-]{1,10})\}(?:\^\{([A-Za-z0-9,+\-*†‡]{1,10})\})?|\^\{([A-Za-z0-9,+\-*†‡]{1,10})\}(?:_\{([A-Za-z0-9,+\-]{1,10})\})?)|\^\{([A-Za-z0-9,+\-*†‡]{1,10})\}|_\{([A-Za-z0-9,+\-]{1,10})\}/g;

export function parseAcademicTextSegments(text: string): AcademicTextSegment[] {
  if (!text || (!text.includes('_{') && !text.includes('^{'))) {
    return [{ kind: 'text', value: text }];
  }

  const segments: AcademicTextSegment[] = [];
  ACADEMIC_TOKEN_RE.lastIndex = 0;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = ACADEMIC_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    if (start > cursor) {
      segments.push({ kind: 'text', value: text.slice(cursor, start) });
    }
    if (match[1]) {
      const sub = match[2] || match[5] || undefined;
      const sup = match[3] || match[4] || undefined;
      segments.push({ kind: 'math', base: match[1], ...(sub ? { sub } : {}), ...(sup ? { sup } : {}) });
    } else if (match[6]) {
      segments.push({ kind: 'sup', value: match[6] });
    } else if (match[7]) {
      segments.push({ kind: 'sub', value: match[7] });
    }
    cursor = start + match[0].length;
  }

  if (cursor < text.length) {
    segments.push({ kind: 'text', value: text.slice(cursor) });
  }
  return segments;
}

export const AcademicText: React.FC<{ text: string }> = ({ text }) => {
  const segments = parseAcademicTextSegments(text);
  if (segments.length === 1 && segments[0].kind === 'text') {
    return <>{text}</>;
  }

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
        }
        if (seg.kind === 'math') {
          return (
            <span key={idx} className="whitespace-nowrap font-serif">
              <span className="italic">{seg.base}</span>
              {seg.sub && (
                <sub className="relative top-[0.22em] text-[0.72em] leading-none italic">
                  {seg.sub}
                </sub>
              )}
              {seg.sup && (
                <sup className="relative -top-[0.35em] text-[0.72em] leading-none italic">
                  {seg.sup}
                </sup>
              )}
            </span>
          );
        }
        if (seg.kind === 'sup') {
          return (
            <sup key={idx} className="relative -top-[0.35em] text-[0.72em] leading-none">
              {seg.value}
            </sup>
          );
        }
        return (
          <sub key={idx} className="relative top-[0.22em] text-[0.72em] leading-none">
            {seg.value}
          </sub>
        );
      })}
    </>
  );
};
