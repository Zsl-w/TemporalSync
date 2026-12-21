import { parseConcept, parseTutorAnswer } from '../../shared/lexora-validation';
import type { Concept } from '../pages/Lexora/types';

export async function fetchConceptExplanation(query: string): Promise<Concept> {
  const response = await fetch('/api/lexora/explain', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: '请求失败' }));
    throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
  }

  return parseConcept(await response.json());
}

function clampText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const sliced = value.slice(0, maxLength);
  return /[\uD800-\uDBFF]$/.test(sliced) ? sliced.slice(0, -1) : sliced;
}

export async function askLexoraTutor(
  concept: Concept,
  question: string
): Promise<string> {
  const response = await fetch('/api/lexora/tutor', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      conceptEnglish: clampText(concept.english, 200),
      conceptChinese: clampText(concept.chinese, 200),
      conciseDefinition: clampText(concept.conciseDefinition, 600),
      question,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ error: '提问失败' }));
    throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
  }

  return parseTutorAnswer(await response.json());
}
