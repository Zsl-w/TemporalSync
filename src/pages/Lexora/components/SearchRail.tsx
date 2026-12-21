import React, { useState } from 'react';
import { Search, X, Loader2, Trash2 } from 'lucide-react';
import { useSettings } from '../../../context/SettingsContext';
import type { Concept, RecentSearch } from '../types';

const englishTimes = new Map([
  ['刚刚', 'Just now'],
  ['2小时前', '2h ago'],
  ['5小时前', '5h ago'],
  ['1天前', '1d ago'],
]);

function formatRelativeTime(value: string, isZh: boolean): string {
  if (!value) return '';
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return isZh ? value : englishTimes.get(value) ?? value;
  }
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return isZh ? value : englishTimes.get(value) ?? value;
  const diffMinutes = Math.floor((Date.now() - timestamp) / 60_000);
  if (diffMinutes < 1) return isZh ? '刚刚' : 'Just now';
  if (diffMinutes < 60) return isZh ? `${diffMinutes}分钟前` : `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return isZh ? `${diffHours}小时前` : `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return isZh ? `${diffDays}天前` : `${diffDays}d ago`;
  return new Intl.DateTimeFormat(isZh ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric' }).format(timestamp);
}

interface SearchRailProps {
  concepts: Concept[];
  recentSearches: RecentSearch[];
  activeConceptId: string;
  onSelectConcept: (id: string) => void;
  onSearch: (query: string) => void;
  onDeleteConcept?: (id: string) => void;
  isLoading: boolean;
}

export const SearchRail: React.FC<SearchRailProps> = ({
  concepts,
  recentSearches,
  activeConceptId,
  onSelectConcept,
  onSearch,
  onDeleteConcept,
  isLoading,
}) => {
  const { language } = useSettings();
  const isZh = language === 'zh';
  const [domain, setDomain] = useState('');
  const domainsById = new Map(concepts.map((concept) => [concept.id, concept.domain]));
  const domains = [...new Set(concepts.map((concept) => concept.domain).filter(Boolean))].sort();
  const visibleSearches = domain
    ? recentSearches.filter((concept) => domainsById.get(concept.id) === domain)
    : recentSearches;

  const [query, setQuery] = useState('');

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && query.trim() && !isLoading) {
      onSearch(query.trim());
    }
  };

  return (
    <div className="liquid-glass hidden min-h-0 w-60 shrink-0 flex-col overflow-y-auto rounded-3xl p-4 md:flex xl:w-72 xl:p-5">
      <h3 className="mb-5 font-display text-xl font-semibold text-ts-ink">{isZh ? '概念搜索' : 'Concept search'}</h3>
      
      {/* Search Input */}
      <div className="relative mb-4">
        <div 
          className="liquid-input flex h-12 w-full items-center rounded-2xl px-3 focus-within:ring-2 focus-within:ring-ts-primary-ink"
        >
          {isLoading ? (
            <Loader2 size={18} className="text-lexora-accent animate-spin flex-shrink-0" />
          ) : (
            <Search size={18} className="text-ts-muted flex-shrink-0" />
          )}
          <input 
            type="text" 
            aria-label={isZh ? '搜索概念' : 'Search concepts'}
            placeholder={isZh ? '输入术语并按回车' : 'Enter a term and press Enter'}
            className="min-w-0 flex-1 bg-transparent border-none outline-none ml-[10px] text-ts-ink placeholder:text-ts-muted text-[14px]"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isLoading}
          />
          {query && !isLoading && (
            <button 
              onClick={() => setQuery('')}
              aria-label={isZh ? '清空搜索' : 'Clear search'}
              className="liquid-btn grid size-7 min-h-0 shrink-0 place-items-center rounded-full text-ts-ink"
            >
              <X size={16} className="text-ts-muted" />
            </button>
          )}
        </div>
      </div>

      {/* Domain Filter */}
      <div role="group" aria-label={isZh ? '筛选领域' : 'Filter by domain'}
        className="liquid-segment mb-6 flex flex-wrap gap-1 rounded-2xl p-1">
        {['', ...(domain && !domains.includes(domain) ? [domain] : []), ...domains].map((item) => (
          <button type="button" key={item} aria-pressed={domain === item} onClick={() => setDomain(item)}
            className={`liquid-pill min-w-0 max-w-full break-words rounded-full px-3 py-2 text-xs text-ts-ink ${domain === item ? 'liquid-pill-active font-semibold' : ''}`}>
            {item || (isZh ? '全部领域' : 'All domains')}
          </button>
        ))}
      </div>

      {/* Recent Concepts */}
      <div>
        <h4 className="text-[13px] font-semibold text-ts-muted mb-2 tracking-[0.02em]">{isZh ? '最近概念' : 'Recent concepts'}</h4>
        {domain && visibleSearches.length === 0 && (
          <div className="py-3 text-sm text-ts-muted">
            <p>{isZh ? '此领域暂无概念。' : 'No concepts in this domain.'}</p>
            <button type="button" onClick={() => setDomain('')} className="mt-2 text-ts-ink underline">
              {isZh ? '显示全部领域' : 'Show all domains'}
            </button>
          </div>
        )}
        <div className="relative flex flex-col gap-2">
          {visibleSearches.map((concept) => {
            const isActive = concept.id === activeConceptId;
            const time = formatRelativeTime(concept.time, isZh);
            return (
              <div
                key={concept.id}
                className="group relative flex flex-col items-start rounded-2xl"
              >
                {isActive && (
                  <div className="liquid-pill-active pointer-events-none absolute inset-0 z-0 rounded-2xl transition-opacity duration-200" />
                )}
                <button type="button" onClick={() => onSelectConcept(concept.id)}
                  aria-current={isActive || undefined}
                  className={`relative z-10 w-full break-words rounded-2xl py-3 pl-3 pr-12 text-left ${isActive ? '' : 'liquid-glass-thin'}`}>
                  <span className={`font-display text-[15px] transition-colors ${isActive ? 'text-ts-ink font-semibold' : 'text-ts-ink'}`}>
                    {concept.english}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 mt-1">
                    <span className={`text-[13px] transition-colors ${isActive ? 'text-ts-ink font-medium' : 'text-ts-body'}`}>{concept.chinese}</span>
                    {time && <>
                      <span aria-hidden="true" className="text-xs text-ts-muted">•</span>
                      <span className="text-[12px] text-ts-muted">{time}</span>
                    </>}
                  </span>
                </button>
                {onDeleteConcept && (
                  <button type="button" onClick={() => onDeleteConcept(concept.id)}
                    title={isZh ? '删除概念' : 'Delete concept'}
                    aria-label={isZh ? `删除 ${concept.english}` : `Delete ${concept.english}`}
                    className="liquid-btn absolute right-2 top-2 z-10 grid size-8 min-h-0 place-items-center rounded-full text-ts-ink pointer-fine:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
