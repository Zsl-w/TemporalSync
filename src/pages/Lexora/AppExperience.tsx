import React, { useEffect, useRef, useState } from 'react';
import { parseConcept } from '../../../shared/lexora-validation';
import { useSettings } from '../../context/SettingsContext';
import { askLexoraTutor, fetchConceptExplanation } from '../../services/lexoraService';
import { ConceptReader } from './components/ConceptReader';
import { KnowledgeRail } from './components/KnowledgeRail';
import { SearchRail } from './components/SearchRail';
import { MOCK_CONCEPTS, RECENT_SEARCHES } from './data';
import type { Concept, LearningState, RecentSearch, TutorMessage } from './types';

const STORAGE_KEY_CONCEPTS = 'lexora_concepts_v1';
const STORAGE_KEY_RECENT = 'lexora_recent_searches_v1';
const STORAGE_KEY_ACTIVE = 'lexora_active_id_v1';

interface TutorConversation {
  messages: TutorMessage[];
  pending: boolean;
}

function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* The library still works in memory. */ }
}

function parseSavedConcept(value: unknown): Concept {
  const concept = parseConcept(value);
  const { learningState, lastReviewedAt } = value as { learningState?: unknown; lastReviewedAt?: unknown };
  if (learningState !== 'new' && learningState !== 'learning' && learningState !== 'mastered' && learningState !== 'review') {
    throw new Error('Invalid saved learning state');
  }
  if (lastReviewedAt !== undefined && typeof lastReviewedAt !== 'string') {
    throw new Error('Invalid saved review date');
  }
  return { ...concept, learningState, ...(lastReviewedAt === undefined ? {} : { lastReviewedAt }) };
}

function isRecentSearch(value: unknown): value is RecentSearch {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string' &&
    'english' in value && typeof value.english === 'string' &&
    'chinese' in value && typeof value.chinese === 'string' &&
    'time' in value && typeof value.time === 'string';
}

function readRecentSearches(): RecentSearch[] {
  try {
    const stored = readStorage(STORAGE_KEY_RECENT);
    if (stored === null) return RECENT_SEARCHES;
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) && parsed.every(isRecentSearch) ? parsed : RECENT_SEARCHES;
  } catch {
    return RECENT_SEARCHES;
  }
}

function readLibrary(): { concepts: Concept[]; recentSearches: RecentSearch[] } {
  const history = readRecentSearches();
  let concepts = MOCK_CONCEPTS;
  try {
    const stored = readStorage(STORAGE_KEY_CONCEPTS);
    if (stored !== null) {
      const parsed: unknown = JSON.parse(stored);
      if (!Array.isArray(parsed)) throw new Error('Invalid saved library');
      concepts = parsed.map(parseSavedConcept);
    }
  } catch {
    return { concepts: MOCK_CONCEPTS, recentSearches: RECENT_SEARCHES };
  }

  // Older libraries shipped with a Transformer history entry but no matching concept.
  const transformer = MOCK_CONCEPTS.find((concept) => concept.id === 'transformer');
  if (transformer && concepts.length && history.some((item) => item.id === transformer.id) &&
    !concepts.some((concept) => concept.id === transformer.id)) {
    concepts = [...concepts, transformer];
  }

  const byId = new Map(concepts.map((concept) => [
    concept.id,
    { id: concept.id, english: concept.english, chinese: concept.chinese, time: '' },
  ]));
  const recentSearches = history.flatMap((item) => {
    const concept = byId.get(item.id);
    if (!concept) return [];
    byId.delete(item.id);
    return [{ ...concept, time: item.time }];
  });
  return { concepts, recentSearches: [...recentSearches, ...byId.values()] };
}

const normalize = (value: string) => value.trim().toLowerCase();
const EMPTY_MESSAGES: TutorMessage[] = [];

export const LexoraExperience: React.FC = () => {
  const { language } = useSettings();
  const isZh = language === 'zh';
  const [{ concepts, recentSearches }, setLibrary] = useState(readLibrary);
  const [activeConceptId, setActiveConceptId] = useState(() => readStorage(STORAGE_KEY_ACTIVE) ?? '');
  const [isLoading, setIsLoading] = useState(false);
  const [hasSearchError, setHasSearchError] = useState(false);
  const [conversations, setConversations] = useState(() => new Map<string, TutorConversation>());
  const nextMessageId = useRef(0);
  const searchInFlight = useRef(false);
  const tutorInFlight = useRef(new Set<string>());

  const activeConcept = concepts.find((concept) => concept.id === activeConceptId) ?? concepts[0];
  const selectedId = activeConcept?.id ?? '';
  const conversation = conversations.get(selectedId);

  useEffect(() => { writeStorage(STORAGE_KEY_CONCEPTS, JSON.stringify(concepts)); }, [concepts]);
  useEffect(() => { writeStorage(STORAGE_KEY_RECENT, JSON.stringify(recentSearches)); }, [recentSearches]);
  useEffect(() => { writeStorage(STORAGE_KEY_ACTIVE, selectedId); }, [selectedId]);

  const handleSelect = (id: string) => {
    setActiveConceptId(id);
    setHasSearchError(false);
  };

  const handleSearch = async (query: string) => {
    const normalized = normalize(query);
    if (!normalized || searchInFlight.current) return;
    const existing = concepts.find((concept) =>
      [concept.id, concept.english, concept.chinese].some((value) => normalize(value) === normalized),
    );
    if (existing) {
      handleSelect(existing.id);
      return;
    }

    searchInFlight.current = true;
    setIsLoading(true);
    setHasSearchError(false);
    try {
      const generated = await fetchConceptExplanation(query.trim());
      setLibrary((previous) => ({
        concepts: previous.concepts.some((concept) => concept.id === generated.id)
          ? previous.concepts : [generated, ...previous.concepts],
        recentSearches: [
          { id: generated.id, english: generated.english, chinese: generated.chinese, time: new Date().toISOString() },
          ...previous.recentSearches.filter((item) => item.id !== generated.id),
        ],
      }));
      handleSelect(generated.id);
    } catch {
      setHasSearchError(true);
    } finally {
      searchInFlight.current = false;
      setIsLoading(false);
    }
  };

  const handleUpdateLearningState = (conceptId: string, learningState: LearningState) => {
    setLibrary((previous) => ({
      ...previous,
      concepts: previous.concepts.map((concept) => concept.id === conceptId ? { ...concept, learningState } : concept),
    }));
  };

  const handleDeleteConcept = (conceptId: string) => {
    setLibrary((previous) => ({
      concepts: previous.concepts.filter((concept) => concept.id !== conceptId),
      recentSearches: previous.recentSearches.filter((item) => item.id !== conceptId),
    }));
    if (selectedId === conceptId) setActiveConceptId('');
  };

  const handleRestoreSamples = () => {
    setLibrary({ concepts: MOCK_CONCEPTS, recentSearches: RECENT_SEARCHES });
    handleSelect(MOCK_CONCEPTS[0].id);
  };

  const handleTutorQuestion = async (concept: Concept, question: string) => {
    const appendMessage = (sender: TutorMessage['sender'], text: string, pending: boolean) => {
      const message = { id: nextMessageId.current++, sender, text };
      setConversations((previous) => new Map(previous).set(concept.id, {
        messages: [...(previous.get(concept.id)?.messages ?? []), message],
        pending,
      }));
    };

    if (tutorInFlight.current.has(concept.id)) return;
    tutorInFlight.current.add(concept.id);
    appendMessage('user', question, true);
    try {
      appendMessage('tutor', await askLexoraTutor(concept, question), false);
    } catch {
      appendMessage('error', '', false);
    } finally {
      tutorInFlight.current.delete(concept.id);
    }
  };

  return (
    <div className="flex w-full flex-1 flex-col gap-3 p-3 text-ts-ink md:flex-row lg:gap-4 lg:p-4" style={{ height: 'calc(100dvh - 72px)' }}>
      <SearchRail concepts={concepts} recentSearches={recentSearches} activeConceptId={selectedId}
        onSelectConcept={handleSelect} onSearch={handleSearch} onDeleteConcept={handleDeleteConcept} isLoading={isLoading} />
      <ConceptReader concept={activeConcept} isLoading={isLoading} recentSearches={recentSearches}
        activeConceptId={selectedId} onSelectConcept={handleSelect} onSearch={handleSearch}
        onDeleteConcept={handleDeleteConcept} onUpdateLearningState={handleUpdateLearningState} onSelectRelation={handleSearch}
        messages={conversation?.messages ?? EMPTY_MESSAGES} isTutorPending={conversation?.pending ?? false}
        onAskTutor={handleTutorQuestion}>
        {hasSearchError && (
          <p role="alert" className="liquid-popover mb-6 rounded-2xl p-4 text-sm font-medium text-ts-ink">
            {isZh ? '无法生成概念解释，请重试。' : 'Could not generate the explanation. Try again.'}
          </p>
        )}
        {!activeConcept && !isLoading && (
          <div className="mx-auto py-16 text-center">
            <h1 className="text-xl font-semibold text-ts-ink">{isZh ? '暂无保存的概念' : 'No saved concepts'}</h1>
            <p className="mt-2 text-sm text-ts-muted">{isZh ? '搜索一个新概念，或恢复示例。' : 'Search for a concept or restore the samples.'}</p>
            <button type="button" onClick={handleRestoreSamples}
              className="liquid-btn-primary mt-5 rounded-full px-4 py-2 text-sm font-medium">
              {isZh ? '恢复示例概念' : 'Restore sample concepts'}
            </button>
          </div>
        )}
      </ConceptReader>
      {activeConcept && <KnowledgeRail concept={activeConcept} onUpdateLearningState={handleUpdateLearningState} onSelectRelation={handleSearch} />}
    </div>
  );
};
