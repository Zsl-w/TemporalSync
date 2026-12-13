import React from 'react';
import { Clock, Network, CheckCircle2, RotateCcw } from 'lucide-react';
import { useSettings } from '../../../context/SettingsContext';
import type { Concept, LearningState } from '../types';

interface KnowledgeRailProps {
  concept: Concept;
  onUpdateLearningState: (conceptId: string, newState: LearningState) => void;
  onSelectRelation?: (englishTerm: string) => void;
}

export const KnowledgeRail: React.FC<KnowledgeRailProps> = ({ concept, onUpdateLearningState, onSelectRelation }) => {
  const { language } = useSettings();
  const isZh = language === 'zh';
  const renderLearningState = () => {
    switch (concept.learningState) {
      case 'mastered':
        return (
          <div className="liquid-glass-thin inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-ts-ink">
            <CheckCircle2 size={14} />
            <span className="text-[12px] font-medium">{isZh ? '已掌握' : 'Mastered'}</span>
          </div>
        );
      case 'review':
        return (
          <div className="liquid-glass-thin inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-ts-ink">
            <Clock size={14} />
            <span className="text-[12px] font-medium">{isZh ? '待复习' : 'To review'}</span>
          </div>
        );
      case 'learning':
        return (
          <div className="liquid-glass-thin inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-ts-ink">
            <div className="w-2 h-2 rounded-full border-[1.5px] border-current border-t-transparent animate-spin" />
            <span className="text-[12px] font-medium">{isZh ? '学习中' : 'Learning'}</span>
          </div>
        );
      case 'new':
      default:
        return (
          <div className="liquid-glass-thin inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-ts-muted">
            <span className="text-[12px] font-medium">{isZh ? '尚未学习' : 'New'}</span>
          </div>
        );
    }
  };

  const handleToggleReview = () => {
    const nextState: LearningState = concept.learningState === 'review' ? 'learning' : 'review';
    onUpdateLearningState(concept.id, nextState);
  };

  const handleToggleMastered = () => {
    const nextState: LearningState = concept.learningState === 'mastered' ? 'learning' : 'mastered';
    onUpdateLearningState(concept.id, nextState);
  };

  const getTypeLabel = (type: string) => {
    switch(type) {
      case 'prerequisite': return isZh ? '上游概念' : 'Prerequisite';
      case 'current': return isZh ? '当前概念' : 'Current';
      case 'derived': return isZh ? '衍生概念' : 'Derived';
      case 'analogy': return isZh ? '类比概念' : 'Analogy';
      default: return type;
    }
  };

  const isReviewing = concept.learningState === 'review';
  const isMastered = concept.learningState === 'mastered';

  return (
    <div className="liquid-glass hidden min-h-0 w-60 shrink-0 flex-col overflow-y-auto rounded-3xl p-4 lg:flex xl:w-72 xl:p-5">
      
      {/* Learning State Action Card */}
      <div className="liquid-glass-thin mb-6 rounded-2xl p-3 xl:p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-ts-muted tracking-wide">{isZh ? '学习状态' : 'Learning status'}</span>
          {renderLearningState()}
        </div>
        <div className="flex gap-2">
          <button 
            onClick={handleToggleReview}
            aria-pressed={isReviewing}
            className={`liquid-btn inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-ts-ink ${isReviewing ? 'liquid-pill-active' : ''}`}
          >
            {isReviewing ? <RotateCcw size={14} /> : <Clock size={14} />}
            <span>{isZh ? (isReviewing ? '已在复习中' : '加入复习') : (isReviewing ? 'In review' : 'Review')}</span>
          </button>
          <button 
            onClick={handleToggleMastered}
            aria-pressed={isMastered}
            className={`liquid-btn inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-ts-ink ${isMastered ? 'liquid-pill-active' : ''}`}
          >
            <CheckCircle2 size={14} />
            <span>{isZh ? (isMastered ? '已标记掌握' : '标记掌握') : (isMastered ? 'Mastered' : 'Mark mastered')}</span>
          </button>
        </div>
      </div>

      {/* Knowledge Path */}
      <div>
        <div className="flex items-center gap-2 mb-4">
          <Network size={16} className="text-ts-muted" />
          <h4 className="text-[13px] font-semibold text-ts-ink tracking-[0.02em]">{isZh ? '知识关系' : 'Knowledge relationships'}</h4>
        </div>
        
        <div className="flex flex-col relative before:absolute before:left-2.5 before:top-4 before:bottom-4 before:w-[1px] before:bg-ts-hairline">
          {concept.relations?.map((relation) => {
            const isCurrent = relation.type === 'current';
            return (
              <div key={relation.id} className="group relative flex items-start gap-4 py-1">
                <div className={`relative left-[8.5px] z-10 mt-4 size-1.5 shrink-0 rounded-full transition-colors ${
                  isCurrent 
                    ? 'bg-lexora-accent ring-4 ring-ts-canvas' 
                    : 'bg-ts-muted-soft group-hover:bg-lexora-accent'
                }`} />
                <div className={`min-w-0 flex-1 rounded-2xl p-3 ${isCurrent ? 'liquid-glass-thin' : 'liquid-glass'}`}>
                  <div className="mb-1 text-xs font-medium text-ts-muted">
                    {getTypeLabel(relation.type)}
                  </div>
                  {isCurrent ? (
                    <div className="text-[14px] font-medium text-ts-ink">
                      {relation.english}
                    </div>
                  ) : (
                    <>
                      <button 
                        onClick={() => onSelectRelation && onSelectRelation(relation.english)}
                        className="break-words rounded text-left text-sm font-semibold text-ts-ink hover:underline"
                      >
                        {relation.english}
                      </button>
                      <div className="text-[12px] text-ts-body mt-0.5">{relation.chinese}</div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
