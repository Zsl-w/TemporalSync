import { isRecord } from './neuro-feed';
import type { Concept } from '../src/pages/Lexora/types';

export function parseExplainInput(value: unknown): { query: string } {
  if (!isRecord(value) || typeof value.query !== 'string' || !value.query.trim() || value.query.length > 2000) {
    throw new Error('Query must be a non-empty string of at most 2000 characters');
  }
  return { query: value.query.trim() };
}

export function parseTutorInput(value: unknown): { question: string; conceptEnglish: string; conceptChinese: string; conciseDefinition: string } {
  if (!isRecord(value) || typeof value.question !== 'string' || !value.question.trim() || value.question.length > 2000) {
    throw new Error('Question must be a non-empty string of at most 2000 characters');
  }
  const result = { question: value.question.trim(), conceptEnglish: '', conceptChinese: '', conciseDefinition: '' };
  for (const key of ['conceptEnglish', 'conceptChinese', 'conciseDefinition'] as const) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'string' || value[key].length > (key === 'conciseDefinition' ? 1200 : 200)) throw new Error('Invalid concept context');
    result[key] = value[key];
  }
  return result;
}

export function parseConcept(value: unknown): Concept {
  if (!isRecord(value)) throw new Error('Invalid concept response');
  const stringField = (record: Record<string, unknown>, key: string): string => {
    const field = record[key];
    if (typeof field !== 'string') throw new Error('Invalid concept response');
    return field;
  };
  const id = stringField(value, 'id');
  if (!id.trim() || !Array.isArray(value.deepExplanation) ||
    !value.deepExplanation.every((text): text is string => typeof text === 'string') ||
    !Array.isArray(value.relations)) throw new Error('Invalid concept response');
  return {
    id: id.trim().slice(0, 120),
    domain: stringField(value, 'domain').trim().slice(0, 120),
    english: stringField(value, 'english').trim().slice(0, 200),
    chinese: stringField(value, 'chinese').trim().slice(0, 200),
    pronunciation: stringField(value, 'pronunciation').trim().slice(0, 120),
    conciseDefinition: stringField(value, 'conciseDefinition').trim().slice(0, 1200),
    deepExplanation: value.deepExplanation.slice(0, 12).map((text) => text.trim().slice(0, 4000)),
    learningState: 'new',
    relations: value.relations.slice(0, 20).map((relation) => {
      if (!isRecord(relation)) throw new Error('Invalid concept response');
      const type = relation.type;
      if (type !== 'prerequisite' && type !== 'current' && type !== 'derived' && type !== 'analogy') {
        throw new Error('Invalid concept response');
      }
      return {
        id: stringField(relation, 'id').trim().slice(0, 120),
        type,
        english: stringField(relation, 'english').trim().slice(0, 200),
        chinese: stringField(relation, 'chinese').trim().slice(0, 200),
      };
    }),
  };
}

export function stripMarkdownCodeFences(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
}

export function parseConceptJson(raw: string): Concept {
  return parseConcept(JSON.parse(stripMarkdownCodeFences(raw)));
}

export function parseTutorAnswer(value: unknown): string {
  if (!isRecord(value) || typeof value.answer !== 'string' || !value.answer.trim()) throw new Error('Invalid tutor response');
  return value.answer;
}

export function completionText(value: unknown): string {
  if (!isRecord(value) || !Array.isArray(value.choices) || !isRecord(value.choices[0]) ||
    !isRecord(value.choices[0].message) || typeof value.choices[0].message.content !== 'string' || !value.choices[0].message.content.trim()) {
    throw new Error('Invalid upstream completion');
  }
  return value.choices[0].message.content;
}
