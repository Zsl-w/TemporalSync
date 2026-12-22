import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Brain, Clock, ExternalLink, Radio, RefreshCw, Search, Sparkles, X, Zap } from "lucide-react";
import { NeuroFeed } from "../components/NeuroFeed";
import { cardRiseProps } from "../lib/motion";
import { cn } from "../lib/utils";
import {
  fetchHotTopics,
  fetchNews,
  getCachedHotTopics,
  getCachedNews,
  getStaleCachedHotTopics,
  getStaleCachedNews,
  prefetchHotTopics,
  type HotTopicItem,
  type NewsItem,
} from "../services/newsService";
import { prefetchNeuroFeed } from "../services/neuroFeedService";
import { type AihotCategory } from "../../shared/ai-news";

type FeedView = "timeline" | "hotspots" | "neuro";
type CategoryFilter = "all" | Exclude<AihotCategory, "other">;

const categoryKeys: Exclude<AihotCategory, "other">[] = ["ai-models", "ai-products", "industry", "paper", "tip"];

const categoryLabels: Record<AihotCategory, string> = {
  "ai-models": "Models",
  "ai-products": "Products",
  industry: "Industry",
  paper: "Papers",
  tip: "Tips",
  other: "Other",
};

const feedCopy = {
  title: "Feed",
  clearSearch: "Clear search",
  refresh: "Refresh",
  timeline: "Timeline",
  hotspots: "Hot topics",
  neuro: "Neuroimaging",
  searchNews: "Search feed…",
  searchTopics: "Search topics…",
  results: "items",
  sources: "sources",
  signals: "signals",
  emptyNewsTitle: "No matching items",
  emptyNewsDesc: "Try a different filter.",
  emptyHotTitle: "No hot topics",
  emptyHotDesc: "Refresh to check again.",
  retry: "Retry",
  reset: "Reset",
  errorTitle: "Unable to load",
  errorDesc: "Please try again.",
  loading: "Loading…",
  all: "All",
} as const;

const TIMELINE_PAGE_SIZE = 30;

const AuthorAvatar = ({ avatarUrl }: { avatarUrl?: string }) => {
  const [failed, setFailed] = useState(false);
  if (!avatarUrl || failed) return null;

  return (
    <div className="liquid-glass-thin h-8 w-8 shrink-0 overflow-hidden rounded-full ring-1 ring-ts-hairline">
      <img src={avatarUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setFailed(true)} />
    </div>
  );
};

export const HotTopics = () => {
  const reduceMotion = useReducedMotion();
  const searchRef = useRef<HTMLInputElement>(null);
  const pendingRefresh = useRef<FeedView | null>(null);
  const initialNews = useMemo(() => getCachedNews() ?? getStaleCachedNews(), []);
  const initialTopics = useMemo(() => getCachedHotTopics() ?? getStaleCachedHotTopics(), []);
  const [view, setView] = useState<FeedView>("timeline");
  const [news, setNews] = useState<NewsItem[]>(() => initialNews ?? []);
  const [hotTopics, setHotTopics] = useState<HotTopicItem[]>(() => initialTopics ?? []);
  const [loading, setLoading] = useState(() => !initialNews);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadingLong, setLoadingLong] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<CategoryFilter>("all");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [toggledGroups, setToggledGroups] = useState<Record<string, boolean>>({});
  const [visibleTimelineCount, setVisibleTimelineCount] = useState(TIMELINE_PAGE_SIZE);
  const t = feedCopy;

  useEffect(() => {
    if (view === "neuro") return;
    let active = true;
    let hintTimer: ReturnType<typeof setTimeout>;
    setLoadingLong(false);
    const force = pendingRefresh.current === view;
    pendingRefresh.current = null;
    const freshNews = !force && view === "timeline" ? getCachedNews() : null;
    const freshTopics = !force && view === "hotspots" ? getCachedHotTopics() : null;

    if (freshNews) {
      setNews(freshNews);
      setLoading(false);
      setIsRevalidating(false);
      setLoadError(false);
      setRefreshError(false);
      return;
    }

    if (freshTopics) {
      setHotTopics(freshTopics);
      setLoading(false);
      setIsRevalidating(false);
      setLoadError(false);
      setRefreshError(false);
      return;
    }

    const staleNews = !force && view === "timeline" ? getStaleCachedNews() : null;
    const staleTopics = !force && view === "hotspots" ? getStaleCachedHotTopics() : null;
    const hasExisting = view === "timeline"
      ? Boolean(staleNews?.length || news.length)
      : Boolean(staleTopics?.length || hotTopics.length);

    if (staleNews && !news.length) {
      setNews(staleNews);
    }
    if (staleTopics && !hotTopics.length) {
      setHotTopics(staleTopics);
    }

    const load = async () => {
      if (!hasExisting) {
        hintTimer = setTimeout(() => { if (active) setLoadingLong(true); }, 5000);
        setLoading(true);
      } else {
        setLoading(false);
        setIsRevalidating(true);
      }
      setLoadError(false);
      setRefreshError(false);
      try {
        if (view === "timeline") {
          const items = await fetchNews(force);
          if (active) setNews(items);
        } else {
          const items = await fetchHotTopics(force);
          if (active) setHotTopics(items);
        }
      } catch (error) {
        console.error("Failed to fetch AI HOT data:", error);
        if (active) {
          if (!hasExisting) setLoadError(true);
          else setRefreshError(true);
        }
      } finally {
        clearTimeout(hintTimer);
        if (active) {
          setLoading(false);
          setIsRevalidating(false);
          setLoadingLong(false);
        }
      }
    };

    void load();
    return () => { active = false; clearTimeout(hintTimer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAttempt, view]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      prefetchHotTopics();
    }, 500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (view === 'neuro') return;
    const refresh = () => {
      if (document.visibilityState === 'visible') setLoadAttempt((attempt) => attempt + 1);
    };
    const timer = window.setInterval(refresh, 15 * 60 * 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [view]);

  const filteredNews = useMemo(() => news.filter((item) => {
    const query = searchQuery.trim().toLowerCase();
    const matchesSearch = !query || [item.title, item.summary, item.source].some((value) => value.toLowerCase().includes(query));
    return matchesSearch && (selectedCategory === "all" || item.category === selectedCategory);
  }), [news, searchQuery, selectedCategory]);

  const filteredHotTopics = useMemo(() => hotTopics.filter((item) => {
    const query = searchQuery.trim().toLowerCase();
    return !query || [item.title, item.source, ...item.sourceNames].some((value) => value.toLowerCase().includes(query));
  }), [hotTopics, searchQuery]);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" }),
    [],
  );
  const timeFormatter = useMemo(
    () => new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }),
    [],
  );

  const isFilteringNews = Boolean(searchQuery.trim()) || selectedCategory !== "all";
  const displayedNews = useMemo(
    () => (isFilteringNews ? filteredNews : filteredNews.slice(0, visibleTimelineCount)),
    [filteredNews, isFilteringNews, visibleTimelineCount],
  );
  const remainingTimelineCount = Math.max(0, filteredNews.length - displayedNews.length);

  const groupedNews = useMemo(() => {
    const groups: Record<string, NewsItem[]> = {};
    displayedNews.forEach((item) => {
      const date = new Date(item.time);
      const label = Number.isNaN(date.getTime()) ? "Earlier" : dateFormatter.format(date);
      (groups[label] ??= []).push(item);
    });
    return Object.entries(groups).map(([dateLabel, items]) => ({ dateLabel, items }));
  }, [displayedNews, dateFormatter]);

  const handleRefresh = () => {
    pendingRefresh.current = view;
    setLoadAttempt((attempt) => attempt + 1);
  };

  const activeResultCount = view === "timeline" ? filteredNews.length : filteredHotTopics.length;
  const toggleGroup = (dateLabel: string) => {
    setToggledGroups((current) => (current[dateLabel] ? current : { ...current, [dateLabel]: true }));
    setCollapsedGroups((current) => ({ ...current, [dateLabel]: !current[dateLabel] }));
  };
  const formatTime = (time: string) => {
    const date = new Date(time);
    return Number.isNaN(date.getTime()) ? "--:--" : timeFormatter.format(date);
  };
  const categoryLabel = (category: AihotCategory) => categoryLabels[category];

  return (
    <div className="flex min-h-screen w-full flex-col bg-transparent pb-12">
      <div className="immersive-section text-left">
        <m.header
          {...cardRiseProps(reduceMotion, 0, { distance: 14, duration: 0.38 })}
          className="flex flex-wrap items-center justify-between gap-3 border-b border-ts-hairline/70 pb-4 pt-1 sm:pt-3"
        >
          <h1 className="inline-flex items-center gap-2.5 font-editorial text-3xl font-medium tracking-[-0.025em] text-ts-ink sm:text-4xl lg:text-[2.625rem]">
            <Radio size={24} aria-hidden="true" className="text-[var(--ts-accent)]" />
            <span>{t.title}</span>
          </h1>
          <div role="group" aria-label="Feed views" className="liquid-segment inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl p-1 sm:rounded-full">
            {(["timeline", "hotspots", "neuro"] as FeedView[]).map((candidate) => {
              const active = view === candidate;
              const Icon = candidate === "timeline" ? Clock : candidate === "neuro" ? Brain : Radio;
              return (
                <button
                  key={candidate}
                  type="button"
                  onClick={() => { setView(candidate); setSearchQuery(""); }}
                  onPointerEnter={() => {
                    if (candidate === "hotspots") prefetchHotTopics();
                    else if (candidate === "neuro") prefetchNeuroFeed();
                  }}
                  onFocus={() => {
                    if (candidate === "hotspots") prefetchHotTopics();
                    else if (candidate === "neuro") prefetchNeuroFeed();
                  }}
                  className={cn(
                    "liquid-pill inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-medium sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary",
                    active && "liquid-pill-active text-ts-ink",
                  )}
                  aria-pressed={active}
                >
                  <Icon size={14} />
                  {t[candidate]}
                </button>
              );
            })}
          </div>
        </m.header>
        <div className="mt-5 space-y-5 sm:mt-6">
        {view !== "neuro" && (
          <m.div
            {...cardRiseProps(reduceMotion, 1, { distance: 14, duration: 0.38 })}
            className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between"
          >
          {view === "timeline" ? (
            <div role="group" aria-label="News categories" className="liquid-segment inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 rounded-2xl p-1 sm:rounded-full">
              {(["all", ...categoryKeys] as CategoryFilter[]).map((category) => {
                const active = selectedCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedCategory(category)}
                    className={cn(
                      "liquid-pill relative min-h-10 whitespace-nowrap rounded-full px-3.5 text-xs font-medium sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary",
                      active && "liquid-pill-active text-ts-ink",
                    )}
                  >
                    {category === "all" ? t.all : categoryLabel(category)}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="flex w-full items-center gap-2 md:ml-auto md:w-72 md:shrink-0">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-ts-muted-soft" size={16} aria-hidden="true" />
              <input
                ref={searchRef}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="liquid-input h-11 min-h-11 w-full rounded-full pl-10 pr-11 text-sm font-medium text-ts-ink placeholder:text-ts-muted-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                placeholder={view === "timeline" ? t.searchNews : t.searchTopics}
                aria-label={view === "timeline" ? t.searchNews : t.searchTopics}
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label={t.clearSearch}
                  onClick={() => { setSearchQuery(""); searchRef.current?.focus(); }}
                  className="absolute inset-y-0 right-0 z-10 grid min-h-11 w-11 place-items-center rounded-full text-ts-muted hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label={t.refresh}
              title={t.refresh}
              disabled={loading || isRevalidating}
              onClick={handleRefresh}
              className="liquid-btn grid h-11 min-h-11 w-11 shrink-0 place-items-center rounded-full text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary disabled:opacity-60"
            >
              <RefreshCw size={17} className={loading || isRevalidating ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
            </button>
          </div>
          </m.div>
        )}

        {view === "neuro" ? <NeuroFeed /> : <>
        {!loading && !loadError && <p className="text-xs text-ts-muted" aria-live="polite">{activeResultCount} {t.results}</p>}

        {!loading && !loadError && refreshError && (
          <div role="alert" className="liquid-glass-thin flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm text-ts-body">
            <p>{t.errorTitle}. Showing cached items.</p>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRevalidating}
              className="liquid-btn min-h-11 rounded-full px-4 text-xs font-semibold text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary disabled:opacity-60"
            >
              {t.retry}
            </button>
          </div>
        )}

        <div className="relative">
          {loading ? (
            <div className="grid gap-6 md:grid-cols-2 motion-safe:animate-pulse">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="liquid-glass space-y-4 rounded-[24px] p-5">
                  <div className="h-3 w-28 rounded bg-ts-surface-elevated" />
                  <div className="h-5 w-3/4 rounded bg-ts-surface-elevated" />
                  <div className="h-10 rounded bg-ts-surface-elevated" />
                </div>
              ))}
              {loadingLong && <p className="pt-2 text-center text-sm text-ts-muted md:col-span-2">{t.loading}</p>}
            </div>
          ) : loadError ? (
            <EmptyState title={t.errorTitle} description={t.errorDesc} actionLabel={t.retry} onAction={handleRefresh} />
          ) : view === "timeline" ? (
            groupedNews.length > 0 ? (
              <div className="space-y-10">
                {groupedNews.map((group, groupIndex) => (
                  <div key={group.dateLabel}>
                    <m.div {...cardRiseProps(reduceMotion, groupIndex, { inView: groupIndex > 0, distance: 14, duration: 0.36 })}>
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.dateLabel)}
                        className="liquid-glass-thin liquid-pill mb-4 inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-medium text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                        aria-expanded={!collapsedGroups[group.dateLabel]}
                      >
                        <Clock size={13} />
                        {group.dateLabel}
                      </button>
                    </m.div>

                    <AnimatePresence>
                      {!collapsedGroups[group.dateLabel] && (
                        <m.div
                          initial={reduceMotion || !toggledGroups[group.dateLabel] ? false : { height: 0, opacity: 0, overflow: "hidden" }}
                          animate={{ height: "auto", opacity: 1, transitionEnd: { overflow: "visible" } }}
                          exit={reduceMotion ? undefined : { height: 0, opacity: 0, overflow: "hidden" }}
                          transition={reduceMotion ? { duration: 0 } : { height: { duration: 0.25 }, opacity: { duration: 0.2 } }}
                          className="grid grid-cols-1 gap-5 md:grid-cols-2"
                        >
                          {group.items.map((item, index) => (
                            <m.article
                              key={item.id}
                              {...cardRiseProps(reduceMotion, index, { inView: index >= 4, step: 0.04, maxDelay: 0.2 })}
                              className="feed-card-opt liquid-card group flex min-w-0 flex-col rounded-[24px] p-5 motion-reduce:transition-none motion-reduce:hover:transform-none"
                            >
                              <div className="flex items-center justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <AuthorAvatar avatarUrl={item.avatar} />
                                  <span className="truncate text-xs font-medium text-ts-muted">{item.source}</span>
                                </div>
                                <time className="shrink-0 text-xs font-medium text-ts-muted">{formatTime(item.time)}</time>
                              </div>
                              <div className="mt-4 min-w-0 space-y-2">
                                <a href={item.link} target="_blank" rel="noopener noreferrer" className="group/link inline-flex min-h-11 max-w-full min-w-0 items-start gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">
                                  <h3 className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere] text-ts-ink transition-colors group-hover/link:text-ts-body">{item.title}</h3>
                                  <ExternalLink aria-hidden="true" size={14} className="mt-1 shrink-0 text-ts-muted transition-opacity group-hover/link:text-ts-ink" />
                                </a>
                                <p className="line-clamp-2 text-sm leading-6 [overflow-wrap:anywhere] text-ts-body">{item.summary}</p>
                              </div>
                              <div className="mt-auto pt-4">
                                <span className="liquid-glass-thin inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ts-muted">{categoryLabel(item.category)}</span>
                              </div>
                            </m.article>
                          ))}
                        </m.div>
                      )}
                    </AnimatePresence>
                  </div>
                ))}
                {remainingTimelineCount > 0 && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleTimelineCount((count) => count + TIMELINE_PAGE_SIZE)}
                      className="liquid-btn inline-flex min-h-11 items-center rounded-full px-6 text-sm font-medium text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                    >
                      Show more ({remainingTimelineCount} remaining)
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState
                title={t.emptyNewsTitle}
                description={t.emptyNewsDesc}
                actionLabel={isFilteringNews ? t.reset : t.refresh}
                onAction={isFilteringNews ? () => { setSearchQuery(""); setSelectedCategory("all"); } : handleRefresh}
              />
            )
          ) : filteredHotTopics.length > 0 ? (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {filteredHotTopics.map((item, index) => (
                <m.article
                  key={item.id}
                  {...cardRiseProps(reduceMotion, index, { inView: index >= 4, step: 0.04, maxDelay: 0.2 })}
                  className="feed-card-opt liquid-card group flex min-w-0 flex-col rounded-[24px] p-5 motion-reduce:transition-none motion-reduce:hover:transform-none"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AuthorAvatar avatarUrl={item.avatar} />
                      <span className="truncate text-xs font-medium text-ts-muted">{item.source}</span>
                    </div>
                    <span className="liquid-glass-thin inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ts-muted"><Radio size={11} /> {item.sourceCount} {t.sources}</span>
                  </div>
                  <a href={item.link} target="_blank" rel="noopener noreferrer" className="mt-4 group/link inline-flex min-h-11 max-w-full min-w-0 items-start gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">
                    <h3 className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere] text-ts-ink transition-colors group-hover/link:text-ts-body">{item.title}</h3>
                    <ExternalLink aria-hidden="true" size={14} className="mt-1 shrink-0 text-ts-muted transition-opacity group-hover/link:text-ts-ink" />
                  </a>
                  <div className="mt-auto space-y-3 pt-5">
                    <div className="flex flex-wrap gap-1.5">
                      {item.sourceNames.slice(0, 3).map((source) => <span key={source} className="liquid-glass-thin rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ts-muted">{source}</span>)}
                    </div>
                    <div className="flex items-center justify-between gap-3 text-xs font-medium text-ts-muted">
                      <span className="inline-flex items-center gap-1.5"><Sparkles size={12} /> {item.signalCount} {t.signals}</span>
                      <span>{formatTime(item.time)}</span>
                    </div>
                  </div>
                </m.article>
              ))}
            </div>
          ) : (
            <EmptyState
              title={t.emptyHotTitle}
              description={t.emptyHotDesc}
              actionLabel={searchQuery.trim() ? t.reset : t.refresh}
              onAction={searchQuery.trim() ? () => setSearchQuery("") : handleRefresh}
            />
          )}
        </div>

        <p className="pt-2 text-center text-xs text-ts-muted">
          Source:{" "}
          <a
            href="https://aihot.virxact.com/agent?tab=api"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-sm font-medium text-ts-muted transition-colors hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
          >
            AI HOT API
          </a>
        </p>
        </>}
        </div>
      </div>
    </div>
  );
};

function EmptyState({ title, description, actionLabel, onAction }: { title: string; description: string; actionLabel: string; onAction: () => void }) {
  return (
    <div className="liquid-glass flex flex-col items-center justify-center rounded-[24px] px-6 py-16 text-center">
      <span className="liquid-glass-thin mb-4 inline-grid size-12 place-items-center rounded-full text-ts-muted">
        <Zap size={22} aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-ts-ink">{title}</p>
      <p className="mt-1 text-xs text-ts-muted">{description}</p>
      <button type="button" onClick={onAction} className="liquid-btn-primary mt-5 min-h-11 rounded-full px-5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">{actionLabel}</button>
    </div>
  );
}
