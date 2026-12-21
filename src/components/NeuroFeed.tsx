import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { m, useReducedMotion } from "motion/react";
import { Clock, ExternalLink, RefreshCw, Search, X } from "lucide-react";
import { fetchNeuroFeed, getCachedNeuroFeed, getStaleCachedNeuroFeed } from "../services/neuroFeedService";
import { cardRiseProps } from "../lib/motion";
import type { NeuroFeedResponse } from "../../shared/neuro-feed";

export function NeuroFeed() {
  const reduceMotion = useReducedMotion();
  const searchRef = useRef<HTMLInputElement>(null);
  const initialFeed = useMemo(() => getCachedNeuroFeed() ?? getStaleCachedNeuroFeed(), []);
  const [feed, setFeed] = useState<NeuroFeedResponse | null>(() => initialFeed);
  const feedRef = useRef<NeuroFeedResponse | null>(initialFeed);
  const [loading, setLoading] = useState(() => !initialFeed);
  const [error, setError] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    feedRef.current = feed;
  }, [feed]);

  const forceRefresh = useRef(false);
  const checkForUpdates = useCallback(() => {
    forceRefresh.current = false;
    setAttempt((value) => value + 1);
  }, []);
  const refresh = useCallback(() => {
    forceRefresh.current = true;
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const isForced = forceRefresh.current;
    forceRefresh.current = false;
    if (!isForced) {
      const fresh = getCachedNeuroFeed();
      if (fresh) {
        feedRef.current = fresh;
        setFeed(fresh);
        setLoading(false);
        setError(false);
        setRefreshError(false);
        return;
      }
    }
    setLoading(true);
    setError(false);
    setRefreshError(false);
    void fetchNeuroFeed(isForced).then((data) => {
      if (active) {
        feedRef.current = data;
        setFeed(data);
      }
    }).catch(() => {
      if (active) {
        if (!feedRef.current) setError(true);
        else setRefreshError(true);
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") checkForUpdates();
    }, 15 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") checkForUpdates(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [checkForUpdates]);

  const dateFormatter = useMemo(() => new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "short", day: "numeric",
  }), []);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (feed?.items ?? []).filter((item) => !needle || [item.title, item.source, item.summary].some((text) => text.toLowerCase().includes(needle)));
  }, [feed, query]);
  const groups = useMemo(() => {
    const entries = new Map<string, typeof filtered>();
    for (const item of filtered) {
      const date = dateFormatter.format(new Date(item.time));
      const group = entries.get(date);
      if (group) group.push(item);
      else entries.set(date, [item]);
    }
    return [...entries];
  }, [filtered, dateFormatter]);
  const relevantSources = feed?.sources ?? [];
  const unavailable = relevantSources.filter((source) => source.status === "error" || source.status === "stale");
  const updatedAt = relevantSources.map((source) => source.updatedAt).filter((value): value is string => !!value).sort().at(-1);
  const syncFormatter = useMemo(() => new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  }), []);
  const syncLabel = updatedAt ? syncFormatter.format(new Date(updatedAt)) : null;

  const clearSearch = () => {
    setQuery("");
    searchRef.current?.focus();
  };

  return (
    <section className="space-y-5" aria-label="Neuroimaging and AI feed">
      <m.div
        {...cardRiseProps(reduceMotion, 0, { distance: 14, duration: 0.38 })}
        className="liquid-glass-thin flex flex-col gap-3 rounded-[22px] p-4 sm:px-5 md:flex-row md:items-center md:justify-between"
      >
        <p className="text-sm leading-6 text-ts-muted">
          Depression · Alzheimer's · Parkinson's · Bipolar
        </p>
        <div className="flex w-full items-center gap-2 md:w-72 md:shrink-0">
          <div className="relative min-w-0 flex-1">
            <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 z-10 -translate-y-1/2 text-ts-muted-soft" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search papers…"
              aria-label="Search research feed"
              className="liquid-input h-11 min-h-11 w-full rounded-full pl-10 pr-11 text-sm font-medium text-ts-ink placeholder:text-ts-muted-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            />
            {query && (
              <button type="button" onClick={clearSearch} aria-label="Clear search"
                className="absolute inset-y-0 right-0 z-10 grid min-h-11 w-11 place-items-center rounded-full text-ts-muted hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <button type="button" onClick={refresh} disabled={loading} aria-label="Refresh"
            className="liquid-btn flex h-11 min-h-11 w-11 shrink-0 items-center justify-center rounded-full text-ts-ink disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">
            <RefreshCw size={17} className={loading ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
          </button>
        </div>
      </m.div>

      {!loading && feed && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ts-muted" aria-live="polite">
        <span>{filtered.length} papers</span>
        {syncLabel && <span>Synced · {syncLabel}</span>}
      </div>}

      {error && <div role="alert" className="liquid-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 text-sm text-ts-body sm:p-5">
        <p>Unable to load papers. Please try again.</p>
        <button type="button" onClick={refresh} className="liquid-btn min-h-11 rounded-full px-4 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">Retry</button>
      </div>}
      {!error && refreshError && feed && <div role="alert" className="liquid-glass-thin flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 text-sm text-ts-body sm:px-5">
        <p>Unable to refresh papers. Showing cached results.</p>
        <button type="button" onClick={refresh} disabled={loading} className="liquid-btn min-h-11 rounded-full px-4 font-medium disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">Retry</button>
      </div>}
      {unavailable.length > 0 && <div role="status" className="liquid-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 text-sm leading-6 text-ts-body sm:p-5">
        <p>Unavailable sources: {unavailable.map((source) => source.name).join(", ")}
          {unavailable.some((source) => source.status === "stale") && " (showing cached)"}</p>
        <button type="button" onClick={refresh} disabled={loading} className="liquid-btn min-h-11 rounded-full px-4 font-medium disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">Retry</button>
      </div>}

      {loading && !feed ? <div className="grid motion-safe:animate-pulse gap-5 md:grid-cols-2" aria-label="Loading">
        {[0, 1, 2, 3].map((index) => <div key={index} className="liquid-glass space-y-4 rounded-[24px] p-5">
          <div className="h-3 w-28 rounded bg-ts-surface-elevated" /><div className="h-10 rounded bg-ts-surface-elevated" />
          <div className="h-12 rounded bg-ts-surface-elevated" />
        </div>)}
      </div> : groups.length > 0 ? <div className="space-y-8">
        {groups.map(([date, items]) => <div key={date}>
          <h2 className="liquid-glass-thin mb-3.5 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-ts-ink">
            <Clock size={13} />{date}
          </h2>
          <div className="grid gap-5 md:grid-cols-2">
            {items.map((item, index) => <m.article
              key={item.id}
              {...cardRiseProps(reduceMotion, index, { inView: index >= 4, step: 0.04, maxDelay: 0.2 })}
              className="feed-card-opt liquid-card group flex min-w-0 flex-col gap-3 rounded-[24px] p-5 motion-reduce:transition-none motion-reduce:hover:transform-none"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0 break-words text-xs font-medium leading-5 text-ts-muted">{item.source}</span>
                <span className="liquid-glass-thin inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ts-muted">
                  {item.preprint ? "Preprint" : "Paper"}
                </span>
              </div>
              <a href={item.link} target="_blank" rel="noopener noreferrer" className="group/link inline-flex min-h-11 max-w-full min-w-0 items-start gap-1.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">
                <h3 className="min-w-0 [overflow-wrap:anywhere] text-base font-semibold leading-snug text-ts-ink transition-colors group-hover/link:text-ts-body">{item.title}</h3>
                <ExternalLink size={14} aria-hidden="true" className="mt-1 shrink-0 text-ts-muted transition-opacity group-hover/link:text-ts-ink" />
              </a>
              {item.summary && <p className="line-clamp-2 text-sm leading-6 [overflow-wrap:anywhere] text-ts-body">{item.summary}</p>}
              <div className="mt-auto pt-2 text-xs text-ts-muted">
                <time dateTime={item.time}>{dateFormatter.format(new Date(item.time))}</time>
              </div>
            </m.article>)}
          </div>
        </div>)}
      </div> : !loading && !error && unavailable.length === 0 ?
        <div className="liquid-glass rounded-[24px] px-6 py-16 text-center text-sm text-ts-muted">
          <p>{query.trim() ? "No matching papers." : "No recent papers."}</p>
          {query.trim() && <button type="button" onClick={clearSearch} className="liquid-btn mt-4 min-h-11 rounded-full px-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">Reset</button>}
        </div> : null}

      <p className="pt-2 text-center text-xs text-ts-muted">
        Source: <a href="https://europepmc.org" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center rounded-sm font-medium hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">Europe PMC</a>{" "}(90d)
      </p>
    </section>
  );
}
