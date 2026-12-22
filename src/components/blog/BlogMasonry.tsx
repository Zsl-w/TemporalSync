import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Eye } from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import {
  assignMasonryVariants,
  distributeMasonryColumns,
  estimateCardWeight,
  type MasonryPostItem,
} from '../../lib/blogMasonry';
import { formatViewCount, type BlogPostSummary } from '../../lib/blogPosts';

export interface BlogMasonryProps {
  posts: BlogPostSummary[];
  readArticleLabel: string;
}

const CARD_LINK_CLASS =
  'liquid-card group block min-h-11 w-full overflow-hidden rounded-[22px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary focus-visible:ring-offset-2 focus-visible:ring-offset-ts-canvas motion-reduce:transition-none motion-reduce:hover:transform-none';

const TAG_PILL_CLASS =
  'liquid-glass-thin max-w-full break-words rounded-full px-2.5 py-0.5 text-[11px] font-medium text-ts-muted';

const COVER_IMAGE_CLASS =
  'h-full w-full object-cover transition-transform duration-500 motion-safe:group-hover:scale-[1.02] motion-reduce:transition-none';

function formatShortDate(dateStr: string): string {
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear().toString().slice(-2)}`;
}

function getColumnCountFromMedia(): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 3;
  }
  if (window.matchMedia('(min-width: 1024px)').matches) return 3;
  if (window.matchMedia('(min-width: 768px)').matches) return 2;
  return 1;
}

function useMasonryLayout(): { columnCount: number; hasResized: boolean } {
  const [layout, setLayout] = useState<{ columnCount: number; hasResized: boolean }>(() => ({
    columnCount: getColumnCountFromMedia(),
    hasResized: false,
  }));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const desktopQuery = window.matchMedia('(min-width: 1024px)');
    const tabletQuery = window.matchMedia('(min-width: 768px)');
    const updateColumns = () => {
      const nextCount = desktopQuery.matches ? 3 : tabletQuery.matches ? 2 : 1;
      setLayout((prev) =>
        prev.columnCount === nextCount
          ? prev
          : { columnCount: nextCount, hasResized: true },
      );
    };

    updateColumns();
    desktopQuery.addEventListener('change', updateColumns);
    tabletQuery.addEventListener('change', updateColumns);
    return () => {
      desktopQuery.removeEventListener('change', updateColumns);
      tabletQuery.removeEventListener('change', updateColumns);
    };
  }, []);

  return layout;
}

interface CardTagsProps {
  tags: readonly string[];
  max: number;
  className?: string;
}

function CardTags({ tags, max, className = 'mt-2.5 flex flex-wrap gap-1.5' }: CardTagsProps) {
  if (tags.length === 0) return null;
  return (
    <div className={className}>
      {tags.slice(0, max).map((tag) => (
        <span key={tag} className={TAG_PILL_CLASS}>
          {tag}
        </span>
      ))}
    </div>
  );
}

interface MasonryCardProps {
  item: MasonryPostItem;
  readArticleLabel: string;
}

function CardMeta({ createdAt, readTime, views, isLocal }: {
  createdAt: string;
  readTime: string;
  views?: number;
  isLocal: boolean;
}) {
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-ts-muted">
      <span>{formatShortDate(createdAt)} · {readTime}</span>
      {typeof views === 'number' && !isLocal && (
        <>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 tabular-nums" aria-label={`${views} views`}>
            <Eye size={12} aria-hidden="true" />
            <span>{formatViewCount(views)}</span>
          </span>
        </>
      )}
    </p>
  );
}

function MasonryCard({ item, readArticleLabel }: MasonryCardProps) {
  const { post, coverUrl, readTime, index } = item;
  const variant = coverUrl ? item.variant : 'note';
  const isLocal = post.id.startsWith('local_');
  const metaNode = (
    <CardMeta createdAt={post.createdAt} readTime={readTime} views={post.views} isLocal={isLocal} />
  );
  const isAboveFold = index < 3;

  const coverImg = coverUrl ? (
    <img
      src={coverUrl}
      alt=""
      loading={isAboveFold ? 'eager' : 'lazy'}
      fetchPriority={isAboveFold ? 'high' : undefined}
      decoding="async"
      className={COVER_IMAGE_CLASS}
    />
  ) : null;

  if (variant === 'feature') {
    return (
      <Link to={`/blog/${post.id}`} className={CARD_LINK_CLASS}>
        <article>
          <div className="aspect-[16/10] overflow-hidden rounded-t-[21px] border-b border-ts-hairline/60 bg-ts-surface-elevated/40">
            {coverImg}
          </div>
          <div className="p-5 sm:p-6">
            {metaNode}
            <CardTags tags={post.tags} max={3} />
            <h2 className="mt-3 line-clamp-3 font-display text-xl font-semibold leading-snug tracking-tight text-ts-ink">
              {post.title}
            </h2>
            {post.summary && (
              <p className="mt-2.5 line-clamp-4 text-sm leading-6 text-ts-body">{post.summary}</p>
            )}
            <div className="mt-5 flex items-center justify-between border-t border-ts-hairline/60 pt-3.5 text-xs font-semibold text-ts-ink">
              <span>{readArticleLabel}</span>
              <ArrowRight
                size={14}
                aria-hidden="true"
                className="transition-transform duration-300 motion-safe:group-hover:translate-x-0.5 motion-reduce:transition-none"
              />
            </div>
          </div>
        </article>
      </Link>
    );
  }

  if (variant === 'compact') {
    return (
      <Link to={`/blog/${post.id}`} className={CARD_LINK_CLASS}>
        <article>
          <div className="p-3 pb-0">
            <div className="aspect-[16/9] overflow-hidden rounded-[15px] border border-ts-hairline/60 bg-ts-surface-elevated/40">
              {coverImg}
            </div>
          </div>
          <div className="p-4">
            {metaNode}
            <h2 className="mt-2 line-clamp-2 font-display text-base font-semibold leading-snug tracking-tight text-ts-ink sm:text-[17px]">
              {post.title}
            </h2>
            {post.summary && (
              <p className="mt-1.5 line-clamp-2 text-[13px] leading-5 text-ts-body">
                {post.summary}
              </p>
            )}
            <CardTags tags={post.tags} max={2} className="mt-3 flex flex-wrap gap-1.5" />
          </div>
        </article>
      </Link>
    );
  }

  if (variant === 'editorial') {
    return (
      <Link to={`/blog/${post.id}`} className={CARD_LINK_CLASS}>
        <article>
          <div className="p-5 pb-3.5">
            {metaNode}
            <CardTags tags={post.tags} max={2} />
            <h2 className="mt-2.5 line-clamp-3 font-display text-lg font-semibold leading-snug tracking-tight text-ts-ink sm:text-[19px]">
              {post.title}
            </h2>
          </div>
          <div className="px-4">
            <div className="aspect-[16/10] overflow-hidden rounded-[14px] border border-ts-hairline/60 bg-ts-surface-elevated/40">
              {coverImg}
            </div>
          </div>
          <div className="px-5 pb-5 pt-3.5">
            {post.summary && (
              <p className="line-clamp-3 text-sm leading-6 text-ts-body">{post.summary}</p>
            )}
          </div>
        </article>
      </Link>
    );
  }

  if (variant === 'showcase') {
    return (
      <Link to={`/blog/${post.id}`} className={CARD_LINK_CLASS}>
        <article>
          <div className="aspect-[16/10] overflow-hidden rounded-t-[21px] border-b border-ts-hairline/60 bg-ts-surface-elevated/40">
            {coverImg}
          </div>
          <div className="p-4 sm:p-5">
            {metaNode}
            <h2 className="mt-2 line-clamp-2 font-display text-lg font-semibold leading-snug tracking-tight text-ts-ink">
              {post.title}
            </h2>
            {post.summary && (
              <p className="mt-2 line-clamp-3 text-sm leading-6 text-ts-body">{post.summary}</p>
            )}
            <CardTags tags={post.tags} max={2} className="mt-3.5 flex flex-wrap gap-1.5" />
          </div>
        </article>
      </Link>
    );
  }

  return (
    <Link to={`/blog/${post.id}`} className={CARD_LINK_CLASS}>
      <article className="bg-[radial-gradient(ellipse_at_20%_0%,var(--ts-accent-soft),transparent_68%)] p-5 sm:p-6">
        {metaNode}
        <CardTags tags={post.tags} max={2} />
        <h2 className="mt-3 line-clamp-3 font-editorial text-xl font-medium leading-snug tracking-[-0.015em] text-ts-ink sm:text-[22px]">
          {post.title}
        </h2>
        {post.summary && (
          <p className="mt-3 line-clamp-5 text-sm leading-6 text-ts-body">{post.summary}</p>
        )}
        <div className="mt-4 flex items-center justify-between border-t border-ts-hairline/60 pt-3 text-xs font-semibold text-ts-ink">
          <span>{readArticleLabel}</span>
          <ArrowRight
            size={14}
            aria-hidden="true"
            className="transition-transform duration-300 motion-safe:group-hover:translate-x-0.5 motion-reduce:transition-none"
          />
        </div>
      </article>
    </Link>
  );
}

export function BlogMasonry({ posts, readArticleLabel }: BlogMasonryProps) {
  const reduceMotion = useReducedMotion();
  const { columnCount, hasResized } = useMasonryLayout();
  const revealedIdsRef = useRef<Set<string>>(new Set());

  const items = useMemo<MasonryPostItem[]>(() => {
    const coverUrls = posts.map((post) => post.coverUrl);
    const variants = assignMasonryVariants(posts, coverUrls);
    return posts.map((post, index) => {
      const coverUrl = coverUrls[index];
      const variant = coverUrl ? variants[index] : 'note';
      return {
        post,
        coverUrl,
        readTime: post.readTime,
        variant,
        weight: estimateCardWeight(post, variant, Boolean(coverUrl)),
        index,
      };
    });
  }, [posts]);

  const columns = useMemo(
    () => distributeMasonryColumns(items, columnCount, (item) => item.weight + 24),
    [items, columnCount],
  );

  return (
    <section
      aria-label="Post list"
      className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 lg:grid-cols-3 lg:gap-6"
    >
      {columns.map((columnItems, columnIndex) => (
        <div key={columnIndex} className="flex min-w-0 flex-col gap-5 lg:gap-6">
          {columnItems.map((item) => {
            const isAboveFold = item.index < 3;
            const skipInitial =
              Boolean(reduceMotion) || hasResized || revealedIdsRef.current.has(item.post.id);
            const transition = {
              duration: 0.42,
              delay: isAboveFold
                ? item.index * 0.04
                : Math.min((item.index - 3) * 0.03, 0.18),
              ease: 'easeOut' as const,
            };

            return (
              <m.div
                key={item.post.id}
                initial={skipInitial ? false : { opacity: 0, y: 18 }}
                animate={isAboveFold || skipInitial ? { opacity: 1, y: 0 } : undefined}
                whileInView={isAboveFold || skipInitial ? undefined : { opacity: 1, y: 0 }}
                viewport={isAboveFold || skipInitial ? undefined : { once: true, amount: 'some' }}
                onViewportEnter={() => {
                  revealedIdsRef.current.add(item.post.id);
                }}
                onAnimationComplete={() => {
                  revealedIdsRef.current.add(item.post.id);
                }}
                transition={transition}
              >
                <MasonryCard item={item} readArticleLabel={readArticleLabel} />
              </m.div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
