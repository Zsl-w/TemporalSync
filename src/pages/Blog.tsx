import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Eye, Loader2 } from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BlogMasonry } from '../components/blog/BlogMasonry';
import { BlogTagNav } from '../components/blog/BlogTagNav';
import { SiteFooter } from '../components/SiteFooter';
import { updateCachedPostViews, usePost, usePosts } from '../hooks/usePosts';
import { formatViewCount } from '../lib/blogPosts';
import { formatDate as formatMetaDate, renderSafeMarkdown } from '../lib/markdown';
import { recordBlogPostView } from '../services/blogService';

const POSTS_PER_PAGE = 12;
const VIEWED_SESSION_PREFIX = 'ts-blog-viewed:';
const recordedViewIds = new Set<string>();
let lastBlogListSearch = '';

function hasViewedInSession(id: string): boolean {
  if (recordedViewIds.has(id)) return true;
  try {
    return window.sessionStorage.getItem(`${VIEWED_SESSION_PREFIX}${id}`) === '1';
  } catch {
    return false;
  }
}

function markViewedInSession(id: string): void {
  recordedViewIds.add(id);
  try {
    window.sessionStorage.setItem(`${VIEWED_SESSION_PREFIX}${id}`, '1');
  } catch {
    // Session storage may be disabled; in-memory set still dedupes StrictMode remounts.
  }
}

export const Blog = () => {
  const { id } = useParams<{ id?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const { posts, loading, error, refetch } = usePosts();
  const {
    post: selectedPost,
    loading: postLoading,
    error: postError,
    notFound: postNotFound,
    refetch: refetchPost,
  } = usePost(id);
  const [searchParams, setSearchParams] = useSearchParams();
  const pageParam = searchParams.get('page') ?? '';
  const previousPageParam = useRef(pageParam);
  const selectedContent = selectedPost?.content;
  const articleCover = selectedPost?.coverUrl ?? null;
  const articleHtml = useMemo(
    () => ({
      __html: renderSafeMarkdown(selectedContent ?? '', {
        stripFirstImage: Boolean(articleCover),
        stripCoverUrl: articleCover,
        cleanCodeFences: true,
      }),
    }),
    [selectedContent, articleCover],
  );
  const articleReadTime = selectedPost?.readTime ?? '1 min read';
  const [liveViews, setLiveViews] = useState<{ id: string; views: number } | null>(null);
  const displayViews = selectedPost
    ? (liveViews && liveViews.id === selectedPost.id ? liveViews.views : selectedPost.views)
    : undefined;

  useEffect(() => {
    if (!selectedPost || selectedPost.id.startsWith('local_')) return;
    if (hasViewedInSession(selectedPost.id)) return;
    markViewedInSession(selectedPost.id);
    const targetId = selectedPost.id;
    let active = true;
    void recordBlogPostView(targetId).then((result) => {
      if (!result) return;
      updateCachedPostViews(targetId, result.views);
      if (active) {
        setLiveViews({ id: targetId, views: result.views });
      }
    });
    return () => {
      active = false;
    };
  }, [selectedPost]);

  useEffect(() => {
    if (!id) {
      lastBlogListSearch = location.search;
    }
  }, [id, location.search]);

  useEffect(() => {
    if (id && !postLoading && postNotFound) navigate('/blog', { replace: true });
  }, [id, postLoading, postNotFound, navigate]);

  useEffect(() => {
    if (!id) return;
    document.title = selectedPost ? `${selectedPost.title} · TemporalSync` : 'Blog Article · TemporalSync';
  }, [id, selectedPost]);

  const locationStateSearch =
    typeof (location.state as { fromSearch?: unknown } | null)?.fromSearch === 'string'
      ? (location.state as { fromSearch: string }).fromSearch
      : '';
  const backToBlogTo = `/blog${location.search || locationStateSearch || lastBlogListSearch}`;

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [id]);

  useEffect(() => {
    const pageChanged = previousPageParam.current !== pageParam;
    previousPageParam.current = pageParam;
    if (!id && pageChanged) {
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  }, [id, pageParam, reduceMotion]);

  const selectedTag = searchParams.get('tag') || null;
  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of posts) {
      for (const tag of post.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en'));
  }, [posts]);
  const filteredPosts = useMemo(
    () => selectedTag ? posts.filter((post) => post.tags.includes(selectedTag)) : posts,
    [posts, selectedTag],
  );
  const changeTag = (tag: string | null) => {
    const nextParams = new URLSearchParams(searchParams);
    if (tag) nextParams.set('tag', tag);
    else nextParams.delete('tag');
    nextParams.delete('page');
    setSearchParams(nextParams);
  };

  const totalPages = Math.max(1, Math.ceil(filteredPosts.length / POSTS_PER_PAGE));
  const requestedPage = /^\d+$/.test(pageParam) ? Number(pageParam) : 1;
  const currentPage = Math.min(totalPages, Math.max(1, requestedPage));
  const changePage = (page: number) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('page', String(page));
    setSearchParams(nextParams);
  };

  const displayedPosts = useMemo(() => {
    const start = (currentPage - 1) * POSTS_PER_PAGE;
    return filteredPosts.slice(start, start + POSTS_PER_PAGE);
  }, [filteredPosts, currentPage]);

  const { prevPost, nextPost } = useMemo(() => {
    if (!selectedPost) return { prevPost: null, nextPost: null };
    const index = posts.findIndex((p) => p.id === selectedPost.id);
    if (index === -1) return { prevPost: null, nextPost: null };
    return {
      prevPost: index > 0 ? posts[index - 1] : null,
      nextPost: index < posts.length - 1 ? posts[index + 1] : null,
    };
  }, [posts, selectedPost]);

  const copy = {
    title: 'Blog',
    subtitle: 'Notes on AI, design, and engineering.',
    readArticle: 'Read',
    back: 'Back to blog',
    empty: 'No posts yet',
    newerPosts: 'Newer',
    olderPosts: 'Older',
  };

  const retryButton = (primary = false, onRetry: () => Promise<void> = refetch, disabled = loading) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void onRetry()}
      className={`${primary ? 'liquid-btn-primary' : 'liquid-btn'} min-h-11 rounded-full px-5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary disabled:opacity-60`}
    >
      Retry
    </button>
  );
  const errorMessage = 'Posts unavailable';
  const loadingIndicator = (
    <div role="status" className="liquid-glass flex min-h-72 flex-col rounded-[24px] items-center justify-center gap-3 text-ts-muted">
      <Loader2 size={28} className="motion-safe:animate-spin" aria-hidden="true" />
      <span className="text-sm">Loading…</span>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full flex-col bg-transparent pb-12">
      <div className="immersive-section text-left">
        {!id ? (
          <>
            <header className="border-b border-ts-hairline/70 pb-5 pt-1 sm:pb-6 sm:pt-3">
              <h1 className="inline-flex items-center gap-2.5 font-editorial text-3xl font-medium tracking-[-0.025em] text-ts-ink sm:text-4xl lg:text-[2.625rem]">
                <BookOpen size={24} aria-hidden="true" className="text-[var(--ts-accent)]" />
                <span>{copy.title}</span>
              </h1>
              <p className="mt-1.5 text-sm text-ts-muted sm:text-base">{copy.subtitle}</p>
              <BlogTagNav
                tags={availableTags}
                selectedTag={selectedTag}
                onSelectTag={changeTag}
                totalCount={posts.length}
                filteredCount={filteredPosts.length}
              />
            </header>
            <div className="mt-5 space-y-5 sm:mt-6">
              {error && posts.length === 0 ? (
                <section role="alert" className="liquid-glass flex min-h-56 flex-col items-center justify-center gap-4 rounded-[24px] px-6 text-center">
                  <p className="text-sm font-medium text-ts-ink sm:text-base">{errorMessage}</p>
                  {retryButton(true)}
                </section>
              ) : loading && posts.length === 0 ? loadingIndicator : (
                <>
                  {error && (
                    <div role="status" className="liquid-glass-thin flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm text-ts-ink">
                      <p>Offline · Local posts</p>
                      {retryButton()}
                    </div>
                  )}
                  {displayedPosts.length === 0 ? (
                    <section className="liquid-glass flex min-h-64 flex-col items-center justify-center gap-4 rounded-[24px] px-6 py-8 text-center">
                      <BookOpen size={32} className="text-ts-muted" aria-hidden="true" />
                      <p className="font-display text-lg font-semibold text-ts-ink">
                        {selectedTag ? 'No posts for this tag' : copy.empty}
                      </p>
                      {selectedTag && (
                        <button type="button" onClick={() => changeTag(null)} className="liquid-btn min-h-11 rounded-full px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">
                          View all
                        </button>
                      )}
                    </section>
                  ) : (
                    <BlogMasonry posts={displayedPosts} readArticleLabel={copy.readArticle} />
                  )}

                  {/* PAGINATION BAR */}
                  {totalPages > 1 && (
                    <nav className="liquid-glass flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 sm:px-5" aria-label="Blog Pagination">
                      <div>
                        {currentPage > 1 ? (
                          <button
                            type="button"
                            onClick={() => changePage(currentPage - 1)}
                            className="liquid-glass-thin liquid-pill inline-flex min-h-11 items-center gap-1 rounded-full px-4 font-display text-xs font-bold text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary cursor-pointer"
                          >
                            <ChevronLeft size={18} className="shrink-0" aria-hidden="true" />
                            <span>{copy.newerPosts}</span>
                          </button>
                        ) : <div />}
                      </div>
                      <span className="liquid-glass-thin shrink-0 rounded-full px-3 py-1 text-sm tabular-nums text-ts-muted" aria-live="polite">{currentPage} / {totalPages}</span>
                      <div className="text-right">
                        {currentPage < totalPages ? (
                          <button
                            type="button"
                            onClick={() => changePage(currentPage + 1)}
                            className="liquid-glass-thin liquid-pill inline-flex min-h-11 items-center gap-1 rounded-full px-4 font-display text-xs font-bold text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary cursor-pointer"
                          >
                            <span>{copy.olderPosts}</span>
                            <ChevronRight size={18} className="shrink-0" aria-hidden="true" />
                          </button>
                        ) : <div />}
                      </div>
                    </nav>
                  )}
                </>
              )}
            </div>
          </>
        ) : (
          <div className="mx-auto max-w-5xl space-y-5">
            <Link
              to={backToBlogTo}
              className="liquid-btn inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-display font-bold text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {copy.back}
            </Link>

            {!selectedPost ? (
              postError ? (
                <div role="alert" className="liquid-glass my-8 flex flex-wrap items-center justify-between gap-4 rounded-[28px] p-5 text-ts-ink">
                  <p>{errorMessage}</p>
                  {retryButton(true, refetchPost, postLoading)}
                </div>
              ) : loadingIndicator
            ) : (
              <m.article
                initial={reduceMotion ? false : { opacity: 0, y: 22 }}
                animate={reduceMotion ? undefined : { opacity: 1, y: 0 }}
                transition={{ duration: 0.55, ease: 'easeOut' }}
                className="liquid-glass-thick space-y-10 rounded-[28px] px-5 py-8 sm:rounded-[32px] sm:px-10 sm:py-12 lg:px-14 lg:py-14"
              >
                <header className="mx-auto max-w-4xl text-center">
                  <div className="flex flex-wrap justify-center gap-2 font-barlow text-xs font-bold">
                    {selectedPost.tags.map((tag) => (
                      <span key={tag} className="liquid-glass-thin max-w-full break-words rounded-full px-3 py-1 text-ts-primary-ink">{tag}</span>
                    ))}
                    <span className="liquid-glass-thin inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-ts-muted">
                      <span>{formatMetaDate(selectedPost.createdAt, 'en')} · {articleReadTime}</span>
                      {typeof displayViews === 'number' && !selectedPost.id.startsWith('local_') && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className="inline-flex items-center gap-1 tabular-nums"
                            aria-label={`${displayViews} views`}
                          >
                            <Eye size={13} aria-hidden="true" />
                            <span>{formatViewCount(displayViews)}</span>
                          </span>
                        </>
                      )}
                    </span>
                  </div>
                  <h1 className="mt-5 font-editorial text-3xl font-medium leading-[1.16] tracking-tight text-ts-ink sm:text-5xl lg:text-[3.5rem]">{selectedPost.title}</h1>
                  {selectedPost.summary && <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-ts-body">{selectedPost.summary}</p>}
                </header>

                {articleCover && (
                  <div className="overflow-hidden rounded-[22px] border border-ts-hairline/70 shadow-md">
                    <img src={articleCover} alt="" decoding="async" className="max-h-[760px] w-full object-cover" />
                  </div>
                )}

                <div
                  className="blog-content prose mx-auto max-w-3xl text-[15px] leading-8 text-ts-body dark:prose-invert sm:text-base
                    [&_h1]:mb-4 [&_h1]:mt-10 [&_h1]:text-3xl [&_h1]:font-bold [&_h1]:text-ts-ink
                    [&_h2]:mb-4 [&_h2]:mt-10 [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:text-ts-ink
                    [&_h3]:mb-3 [&_h3]:mt-8 [&_h3]:text-xl [&_h3]:font-bold [&_h3]:text-ts-ink
                    [&_p]:mb-6 [&_ul]:mb-6 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6
                    [&_ol]:mb-6 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-6
                    [&_blockquote]:my-7 [&_blockquote]:border-l-4 [&_blockquote]:border-ts-primary/55 [&_blockquote]:pl-5 [&_blockquote]:italic [&_blockquote]:text-ts-body
                    [&_pre]:my-7 [&_pre]:overflow-x-auto [&_pre]:rounded-xl [&_pre]:bg-neutral-100 [&_pre]:p-5 [&_pre]:font-mono [&_pre]:text-xs [&_pre]:text-neutral-800 dark:[&_pre]:bg-[#1C1C24] dark:[&_pre]:text-[#E3E3E6]
                    [&_code]:rounded [&_code]:bg-neutral-100 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[var(--ts-accent)] dark:[&_code]:bg-[#1C1C24] dark:[&_code]:text-[var(--ts-accent)]
                    [&_a]:text-ts-primary-ink [&_a]:underline [&_a]:underline-offset-4 [&_a]:focus-visible:outline-none [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-ts-primary [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-inherit dark:[&_pre_code]:bg-transparent dark:[&_pre_code]:text-inherit"
                  dangerouslySetInnerHTML={articleHtml}
                />

                {(prevPost || nextPost) && (
                  <nav aria-label="Adjacent articles" className="mx-auto grid max-w-3xl gap-3 sm:grid-cols-2">
                    {[
                      { post: prevPost, label: 'Previous', Icon: ChevronLeft },
                      { post: nextPost, label: 'Next', Icon: ChevronRight },
                    ].map(({ post, label, Icon }) => post && (
                      <Link
                        key={post.id}
                        to={`/blog/${post.id}`}
                        className={`liquid-card flex min-h-11 min-w-0 items-center gap-2 rounded-2xl p-4 text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary ${post === nextPost ? 'sm:col-start-2' : ''}`}
                      >
                        <Icon size={18} className="shrink-0" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-ts-muted">{label}</span>
                          <span className="line-clamp-2 text-sm font-bold">{post.title}</span>
                        </span>
                      </Link>
                    ))}
                  </nav>
                )}
              </m.article>
            )}
          </div>
        )}
      </div>

      {/* FOOTER SECTION */}
      <SiteFooter />
    </div>
  );
};
