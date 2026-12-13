import { useEffect, useMemo, useRef } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SiteFooter } from '../components/SiteFooter';
import { usePosts } from '../hooks/usePosts';
import { extractSafeCoverUrl, formatDate as formatMetaDate, getReadTime, renderSafeMarkdown } from '../lib/markdown';

const POSTS_PER_PAGE = 10;

const CoverPlaceholder = () => (
  <div className="absolute inset-0 grid place-items-center overflow-hidden bg-[radial-gradient(ellipse_at_30%_20%,color-mix(in_srgb,var(--color-ts-primary)_20%,transparent),transparent_72%)] p-6">
    <div className="liquid-glass-thin rounded-2xl p-3.5">
      <img src="/logo-mark.png" alt="" className="h-11 w-11 object-contain" />
    </div>
  </div>
);

const formatDate = (dateStr: string) => {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear().toString().slice(-2)}`;
};

export const Blog = () => {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const { posts, loading, error, refetch } = usePosts();
  const [searchParams, setSearchParams] = useSearchParams();
  const pageParam = searchParams.get('page') ?? '';
  const previousPageParam = useRef(pageParam);
  const selectedPost = id ? posts.find((post) => post.id === id) : undefined;
  const selectedContent = selectedPost?.content;
  const articleHtml = useMemo(
    () => ({ __html: renderSafeMarkdown(selectedContent ?? '', { stripFirstImage: true, cleanCodeFences: true }) }),
    [selectedContent],
  );
  const articleCover = useMemo(() => extractSafeCoverUrl(selectedContent ?? ''), [selectedContent]);
  const articleReadTime = useMemo(() => getReadTime(selectedContent ?? '', false), [selectedContent]);

  useEffect(() => {
    if (id && !loading && !error && !selectedPost) navigate('/blog', { replace: true });
  }, [id, loading, error, navigate, selectedPost]);

  useEffect(() => {
    if (selectedPost) document.title = `${selectedPost.title} · TemporalSync`;
  }, [selectedPost]);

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
  const availableTags = useMemo(
    () => [...new Set(posts.flatMap((post) => post.tags))].sort((a, b) => a.localeCompare(b, 'en')),
    [posts],
  );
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

  const displayedPostMeta = useMemo(
    () => displayedPosts.map((post) => ({
      coverUrl: extractSafeCoverUrl(post.content),
      readTime: getReadTime(post.content, false),
    })),
    [displayedPosts],
  );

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

  const retryButton = (primary = false) => (
    <button
      type="button"
      disabled={loading}
      onClick={() => void refetch()}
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
              {availableTags.length > 0 && (
                <div role="group" aria-label="Post tags" className="liquid-segment mt-4 inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl p-1 sm:rounded-full">
                  {[null, ...availableTags].map((tag) => {
                    const active = selectedTag === tag;
                    return (
                      <button
                        key={tag === null ? 'all' : `tag:${tag}`}
                        type="button"
                        onClick={() => changeTag(tag)}
                        aria-pressed={active}
                        className={`liquid-pill ${active ? 'liquid-pill-active text-ts-ink' : ''} min-h-10 shrink-0 whitespace-nowrap rounded-full px-4 text-xs font-medium sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary`}
                      >
                        {tag ?? 'All'}
                      </button>
                    );
                  })}
                </div>
              )}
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
                    <section className="grid grid-cols-1 gap-5 md:grid-cols-2" aria-label="Post list">
                      {displayedPosts.map((post, index) => {
                        const { coverUrl, readTime } = displayedPostMeta[index];
                        const featured = currentPage === 1 && index === 0;
                        return (
                          <m.article
                            key={post.id}
                            className={featured ? 'md:col-span-2' : undefined}
                            initial={reduceMotion ? false : { opacity: 0, y: 22 }}
                            whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
                            viewport={{ once: true, amount: 0.15 }}
                            transition={{ duration: 0.5, delay: index * 0.06, ease: 'easeOut' }}
                          >
                            <Link
                              to={`/blog/${post.id}`}
                              className={`liquid-card group min-h-11 rounded-[24px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary motion-reduce:transition-none motion-reduce:hover:transform-none ${featured
                                ? 'grid grid-cols-1 gap-6 p-4 sm:p-5 lg:grid-cols-12 lg:gap-7 lg:p-6'
                                : 'flex h-full flex-col p-4 sm:p-5'}`}
                            >
                              <div className={`relative overflow-hidden rounded-[18px] border border-ts-hairline/60 bg-ts-surface-elevated/40 ${featured
                                ? 'aspect-[16/10] sm:aspect-[3/2] lg:col-span-7'
                                : 'aspect-[3/2]'}`}>
                                {coverUrl ? (
                                  <img src={coverUrl} alt="" loading={featured ? 'eager' : 'lazy'} fetchPriority={featured ? 'high' : undefined} decoding="async" className="h-full w-full object-cover transition-transform duration-500 motion-safe:group-hover:scale-[1.02]" />
                                ) : <CoverPlaceholder />}
                              </div>
                              <div className={`flex flex-1 flex-col ${featured ? 'justify-between lg:col-span-5 lg:py-2' : 'pt-4'}`}>
                                <div>
                                  <p className="text-xs font-medium text-ts-muted">
                                    {formatDate(post.createdAt)} · {readTime}
                                  </p>
                                  {post.tags.length > 0 && (
                                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                                      {post.tags.slice(0, 2).map((tag) => (
                                        <span key={tag} className="liquid-glass-thin max-w-full break-words rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ts-muted">
                                          {tag}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  <h2 className={`mt-3 line-clamp-2 font-display font-semibold leading-tight tracking-tight text-ts-ink ${featured ? 'text-2xl sm:text-3xl' : 'text-xl'}`}>{post.title}</h2>
                                  <p className="mt-2 line-clamp-2 text-sm leading-6 text-ts-body">{post.summary}</p>
                                </div>
                                {featured && (
                                  <div className="mt-auto pt-4">
                                    <span className="liquid-btn-primary inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold">
                                      {copy.readArticle}
                                      <ArrowRight size={14} aria-hidden="true" />
                                    </span>
                                  </div>
                                )}
                              </div>
                            </Link>
                          </m.article>
                        );
                      })}
                    </section>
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
              to="/blog"
              className="liquid-btn inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-xs font-display font-bold text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              {copy.back}
            </Link>

            {!selectedPost ? (
              error ? (
                <div role="alert" className="liquid-glass my-8 flex flex-wrap items-center justify-between gap-4 rounded-[28px] p-5 text-ts-ink">
                  <p>{errorMessage}</p>
                  {retryButton(true)}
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
                    <span className="liquid-glass-thin rounded-full px-3 py-1 text-ts-muted">
                      {formatMetaDate(selectedPost.createdAt, 'en')} · {articleReadTime}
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
