import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, Loader2, Sparkles, Search, CheckCircle2, Clock, Network, Trash2 } from 'lucide-react';
import { useSettings } from '../../../context/SettingsContext';
import type { Concept, LearningState, RecentSearch, TutorMessage } from '../types';
import { AITutor } from './AITutor';

interface ConceptContentProps {
  concept: Concept;
  onUpdateLearningState: (conceptId: string, newState: LearningState) => void;
  onSelectRelation: (englishTerm: string) => void;
  messages: TutorMessage[];
  isTutorPending: boolean;
  onAskTutor: (concept: Concept, question: string) => void;
}

interface ConceptReaderProps extends Omit<ConceptContentProps, 'concept'> {
  concept: Concept | undefined;
  isLoading: boolean;
  recentSearches: RecentSearch[];
  activeConceptId: string;
  onSelectConcept: (id: string) => void;
  onSearch: (query: string) => void;
  onDeleteConcept: (id: string) => void;
  children?: React.ReactNode;
}

export const ConceptReader: React.FC<ConceptReaderProps> = ({
  concept, isLoading, recentSearches, activeConceptId, onSelectConcept, onSearch, onDeleteConcept, children, ...contentProps
}) => {
  const { language } = useSettings();
  const isZh = language === 'zh';
  const [mobileQuery, setMobileQuery] = useState('');

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-0.5 sm:px-1">
      <div className="max-w-[760px] mx-auto w-full">
        <div className="liquid-glass-thin mb-4 flex flex-col gap-2.5 rounded-3xl p-2.5 md:hidden">
          <form
            className="liquid-input flex min-h-12 w-full items-center gap-1 rounded-2xl py-1 pl-3 pr-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (mobileQuery.trim() && !isLoading) onSearch(mobileQuery.trim());
            }}
          >
            <input
              type="search"
              aria-label={isZh ? '搜索概念' : 'Search concepts'}
              placeholder={isZh ? '输入术语' : 'Enter a term'}
              className="min-w-0 flex-1 bg-transparent text-ts-ink placeholder:text-ts-muted text-sm"
              value={mobileQuery}
              onChange={(event) => setMobileQuery(event.target.value)}
              disabled={isLoading}
            />
            <button type="submit" aria-label={isZh ? '搜索' : 'Search'} disabled={isLoading || !mobileQuery.trim()}
              className="liquid-btn grid size-10 shrink-0 place-items-center rounded-full text-ts-ink disabled:text-ts-muted">
              <Search size={16} />
            </button>
          </form>
          {recentSearches.length > 0 && (
            <div className="liquid-segment flex items-center gap-1.5 overflow-x-auto rounded-full p-1">
              {recentSearches.map((item) => (
                <div key={item.id} className={`liquid-pill flex shrink-0 items-center rounded-full text-ts-ink ${
                  item.id === activeConceptId ? 'liquid-pill-active' : ''
                }`}>
                  <button type="button" onClick={() => onSelectConcept(item.id)}
                    aria-current={item.id === activeConceptId || undefined} className="min-h-11 rounded-full px-3 text-xs font-medium">
                    {item.english}
                  </button>
                  <button type="button" onClick={() => onDeleteConcept(item.id)}
                    aria-label={isZh ? `删除 ${item.english}` : `Delete ${item.english}`}
                    className="inline-grid size-11 place-items-center rounded-full text-ts-muted transition-colors hover:bg-ts-surface-elevated/60 hover:text-ts-ink focus-visible:outline-2 focus-visible:outline-ts-primary-ink">
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        {children}
        {isLoading ? (
          <div role="status" className="flex flex-col items-center justify-center py-20 gap-4 text-sm text-ts-muted">
            <Loader2 size={36} className="animate-spin text-lexora-accent" />
            {isZh ? '正在生成概念解释…' : 'Generating an explanation…'}
          </div>
        ) : concept && <ConceptContent concept={concept} {...contentProps} />}
      </div>
    </div>
  );
};

function ConceptContent({ concept, onUpdateLearningState, onSelectRelation, messages, isTutorPending, onAskTutor }: ConceptContentProps) {
  const { language } = useSettings();
  const isZh = language === 'zh';
  const [readingMode, setReadingMode] = useState<'simple' | 'deep' | 'tutor'>('simple');
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechRef = useRef<SpeechSynthesisUtterance | null>(null);

  const stopPlayback = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audioRef.current = null;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.currentTime = 0;
    }
    const speech = speechRef.current;
    if (speech) {
      speechRef.current = null;
      speech.onend = null;
      speech.onerror = null;
      window.speechSynthesis.cancel();
    }
  }, []);

  useEffect(() => {
    setIsPlayingAudio(false);
    return stopPlayback;
  }, [concept.id, concept.english, stopPlayback]);

  const handlePlayPronunciation = () => {
    stopPlayback();
    const audio = new Audio(`https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(concept.english)}&type=2`);
    audioRef.current = audio;
    setIsPlayingAudio(true);

    const finish = () => {
      stopPlayback();
      setIsPlayingAudio(false);
    };
    const fallback = () => {
      if (audioRef.current !== audio) return;
      finish();
      if (!('speechSynthesis' in window)) return;
      try {
        const speech = new SpeechSynthesisUtterance(concept.english);
        speech.lang = 'en-US';
        speech.rate = 0.9;
        speech.onend = finish;
        speech.onerror = finish;
        speechRef.current = speech;
        setIsPlayingAudio(true);
        window.speechSynthesis.speak(speech);
      } catch {
        finish();
      }
    };

    audio.onended = finish;
    audio.onerror = fallback;
    void audio.play().catch(fallback);
  };

  const isReviewing = concept.learningState === 'review';
  const isMastered = concept.learningState === 'mastered';
  const relationLabels = isZh
    ? { prerequisite: '上游概念', derived: '衍生概念', analogy: '类比概念', current: '当前概念' }
    : { prerequisite: 'Prerequisite', derived: 'Derived', analogy: 'Analogy', current: 'Current' };

  return (
    <article className="liquid-glass-thick rounded-[28px] p-5 sm:p-8 xl:p-10">
      {/* Category Overline */}
      <div className="liquid-glass-thin mb-4 w-fit break-words rounded-full px-3 py-1.5 text-xs font-semibold tracking-wide text-ts-body">
        {concept.domain}
      </div>

      {/* Title Group */}
      <h1 className="font-display font-bold text-3xl sm:text-4xl xl:text-5xl leading-[1.15] text-ts-ink mb-2 sm:mb-[18px] break-words">
        {concept.english}
      </h1>
      <h2 className="text-xl sm:text-3xl leading-tight font-medium text-ts-ink mb-3 sm:mb-[24px]">
        {concept.chinese}
      </h2>

      {/* Pronunciation & Mobile Mastery Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6 sm:mb-[32px]">
        <div className="liquid-glass-thin inline-flex max-w-full items-center gap-2 rounded-full py-1 pl-1 pr-3">
          <button
            onClick={handlePlayPronunciation}
            title={isZh ? '播放英文发音' : 'Play English pronunciation'}
            aria-label={isZh ? '播放英文发音' : 'Play English pronunciation'}
            className={`liquid-btn flex size-10 min-h-0 shrink-0 items-center justify-center rounded-full text-ts-ink ${
              isPlayingAudio ? 'ring-2 ring-ts-primary-ink motion-safe:animate-pulse' : ''
            }`}
          >
            <Volume2 size={16} className={isPlayingAudio ? 'scale-110' : ''} />
          </button>
          <span className="break-words text-[13px] text-ts-body">
            {concept.pronunciation}
          </span>
        </div>

        {/* Mobile Mastery Control Buttons (< lg) */}
          <div className="flex flex-wrap items-center gap-2 lg:hidden">
            <button
              onClick={() => onUpdateLearningState(concept.id, isReviewing ? 'learning' : 'review')}
              aria-pressed={isReviewing}
              className={`liquid-btn flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold text-ts-ink ${isReviewing ? 'liquid-pill-active' : ''}`}
            >
              <Clock size={13} />
              <span>{isZh ? (isReviewing ? '已在复习中' : '加入复习') : (isReviewing ? 'In review' : 'Review')}</span>
            </button>
            <button
              onClick={() => onUpdateLearningState(concept.id, isMastered ? 'learning' : 'mastered')}
              aria-pressed={isMastered}
              className={`liquid-btn flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold text-ts-ink ${isMastered ? 'liquid-pill-active' : ''}`}
            >
              <CheckCircle2 size={13} />
              <span>{isZh ? (isMastered ? '已掌握' : '标记掌握') : (isMastered ? 'Mastered' : 'Mark mastered')}</span>
            </button>
          </div>
      </div>

      {/* Reading Mode Control */}
      <div role="group" aria-label={isZh ? '阅读模式' : 'Reading mode'}
        className="liquid-segment mb-6 inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl sm:rounded-full p-1">
        <button
          onClick={() => setReadingMode('simple')}
          aria-pressed={readingMode === 'simple'}
          className={`liquid-pill inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-ts-ink sm:px-4 sm:text-sm ${readingMode === 'simple' ? 'liquid-pill-active font-semibold' : ''}`}
        >
          {isZh ? '简单' : 'Summary'}
        </button>
        <button
          onClick={() => setReadingMode('deep')}
          aria-pressed={readingMode === 'deep'}
          className={`liquid-pill inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-ts-ink sm:px-4 sm:text-sm ${readingMode === 'deep' ? 'liquid-pill-active font-semibold' : ''}`}
        >
          {isZh ? '深入' : 'In depth'}
        </button>
        <button
          onClick={() => setReadingMode('tutor')}
          aria-pressed={readingMode === 'tutor'}
          className={`liquid-pill inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-ts-ink sm:px-4 sm:text-sm ${readingMode === 'tutor' ? 'liquid-pill-active font-semibold' : ''}`}
        >
          <Sparkles size={14} />
          {isZh ? 'AI 导师' : 'AI Tutor'}
        </button>
      </div>

      {/* Concept Content */}
      {readingMode === 'simple' && (
        <div className="liquid-glass-thin rounded-2xl p-4 text-[15px] leading-7 text-ts-body sm:p-5 sm:text-base">
          <div className="font-semibold text-ts-ink mb-2 text-[15px] sm:text-[16px]">{isZh ? '一句话总结 / 核心定义' : 'Definition'}</div>
          <p className="text-ts-body">{concept.conciseDefinition}</p>
        </div>
      )}

      {readingMode === 'deep' && (
        <div className="max-w-prose text-[15px] leading-7 text-ts-body sm:text-base">
          <div className="liquid-glass-thin mb-5 rounded-2xl p-4 font-semibold text-ts-ink">
            {concept.conciseDefinition}
          </div>
          {concept.deepExplanation?.map((paragraph, idx) => (
            <p key={idx} className="mb-4 last:mb-0">{paragraph}</p>
          ))}
        </div>
      )}

      {readingMode === 'tutor' && (
        <AITutor key={concept.id} conceptEnglish={concept.english} messages={messages}
          isLoading={isTutorPending} onAsk={(question) => onAskTutor(concept, question)} />
      )}

      {/* Mobile Upstream / Downstream Relations Graph (< lg) */}
      {concept.relations && concept.relations.length > 0 && (
        <div className="lg:hidden mt-10 pt-6 border-t border-ts-hairline">
          <div className="flex items-center gap-2 mb-3.5">
            <Network size={16} className="text-ts-muted" />
            <h4 className="text-xs font-bold text-ts-ink uppercase tracking-wider">{isZh ? '上下游关联概念' : 'Related concepts'}</h4>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {concept.relations.map((rel) => {
              const isCurrent = rel.type === 'current';
              return (
                isCurrent ? (
                  <div key={rel.id} className="liquid-glass-thin rounded-2xl p-3">
                    <div className="text-xs font-medium text-ts-muted">{relationLabels[rel.type]}</div>
                    <div className="mt-1 text-sm font-semibold text-ts-ink">{rel.english}</div>
                    <div className="text-xs text-ts-body">{rel.chinese}</div>
                  </div>
                ) : (
                  <button key={rel.id} type="button" onClick={() => onSelectRelation(rel.english)}
                    className="liquid-card rounded-2xl p-3 text-left">
                    <span className="block text-xs font-medium text-ts-muted">{relationLabels[rel.type]}</span>
                    <span className="mt-1 block text-sm font-semibold text-ts-ink">{rel.english}</span>
                    <span className="block text-xs text-ts-body">{rel.chinese}</span>
                  </button>
                )
              );
            })}
          </div>
        </div>
      )}

    </article>
  );
}
