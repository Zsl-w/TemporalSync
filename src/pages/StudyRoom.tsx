import { useState } from 'react';
import { ArrowRight, FolderGit2 } from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { useSettings } from '../context/SettingsContext';

type Project = {
  id: string;
  title: string;
  description: string;
  href: string;
  imageLight: string;
  imageDark: string;
  imageAlt: string;
  category: 'reading' | 'formatting' | 'feed';
};

const copy = {
  title: 'Tools',
  subtitle: 'Writing, reading, and formatting tools.',
  explore: 'Open',
  all: 'All',
  categories: {
    reading: 'Reading',
    formatting: 'Formatting',
    feed: 'Feed',
  },
} as const;

const projects: Project[] = [
  {
    id: 'lexora',
    title: 'Lexora',
    description: 'Concept cards with an AI tutor',
    href: '/lexora/app',
    imageLight: '/assets/work/lexora-light.webp',
    imageDark: '/assets/work/lexora-dark.webp',
    imageAlt: 'Lexora concept hub preview',
    category: 'reading',
  },
  {
    id: 'md2red',
    title: 'md2red',
    description: 'Markdown to Xiaohongshu cards',
    href: '/md2red',
    imageLight: '/assets/work/md2red-light.webp',
    imageDark: '/assets/work/md2red-dark.webp',
    imageAlt: 'md2red editor and preview workspace',
    category: 'formatting',
  },
  {
    id: 'shiyun-wechat-md',
    title: 'shiyun-wechat-md',
    description: 'Markdown formatter for WeChat',
    href: '/shiyun-wechat-md',
    imageLight: '/assets/work/wechat-light.webp',
    imageDark: '/assets/work/wechat-dark.webp',
    imageAlt: 'WeChat post formatter workspace',
    category: 'formatting',
  },
  {
    id: 'timesync-agent',
    title: 'TimeSync Agent',
    description: 'Curated AI news and hot topics',
    href: '/hot',
    imageLight: '/assets/work/hot-light.webp',
    imageDark: '/assets/work/hot-dark.webp',
    imageAlt: 'AI intelligence stream preview',
    category: 'feed',
  },
];

export const StudyRoom = () => {
  const reduceMotion = useReducedMotion();
  const { resolvedTheme } = useSettings();
  const [selectedCategory, setSelectedCategory] = useState<'all' | Project['category']>('all');

  const filteredProjects = selectedCategory === 'all'
    ? projects
    : projects.filter((project) => project.category === selectedCategory);

  return (
    <div className="flex min-h-screen w-full flex-col bg-transparent pb-12">
      <div className="immersive-section text-left">
        <header className="border-b border-ts-hairline/70 pb-5 pt-1 sm:pb-6 sm:pt-3">
          <h1 className="inline-flex items-center gap-2.5 font-editorial text-3xl font-medium tracking-[-0.025em] text-ts-ink sm:text-4xl lg:text-[2.625rem]">
            <FolderGit2 size={24} aria-hidden="true" className="text-[var(--ts-accent)]" />
            <span>{copy.title}</span>
          </h1>
          <p className="mt-1.5 text-sm text-ts-muted sm:text-base">{copy.subtitle}</p>
          <div role="group" aria-label="Tool categories" className="liquid-segment mt-4 inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl p-1 sm:rounded-full">
            {(['all', 'reading', 'formatting', 'feed'] as const).map((category) => {
              const isActive = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  className={[
                    'liquid-pill inline-flex min-h-10 items-center rounded-full px-4 text-xs font-medium sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary',
                    isActive ? 'liquid-pill-active text-ts-ink' : '',
                  ].join(' ')}
                  aria-pressed={isActive}
                >
                  {category === 'all' ? copy.all : copy.categories[category]}
                </button>
              );
            })}
          </div>
        </header>

        <section className="mt-5 sm:mt-6" aria-label="Project list">
          <div className="grid auto-rows-fr grid-cols-1 gap-5 md:grid-cols-2">
            {filteredProjects.map((project, index) => {
              const previewImage = resolvedTheme === 'dark' ? project.imageDark : project.imageLight;
              return (
                <m.article
                  key={project.id}
                  className="liquid-card flex h-full flex-col rounded-[24px] motion-reduce:transition-none motion-reduce:hover:transform-none"
                  initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                  whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.15 }}
                  transition={{ duration: 0.5, delay: index * 0.08, ease: 'easeOut' }}
                >
                  <Link
                    to={project.href}
                    className="group block rounded-t-[24px] p-3 pb-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                  >
                    <div className="relative h-52 overflow-hidden rounded-[18px] border border-ts-hairline/70 bg-ts-surface-elevated/35 sm:h-56">
                      <img
                        src={previewImage}
                        alt={project.imageAlt}
                        loading={index === 0 ? 'eager' : 'lazy'}
                        fetchPriority={index === 0 ? 'high' : undefined}
                        decoding="async"
                        className="h-full w-full object-cover object-top transition duration-700 motion-safe:group-hover:scale-[1.025] motion-reduce:transition-none"
                      />
                    </div>
                  </Link>

                  <div className="mt-auto flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display text-lg font-semibold tracking-tight text-ts-ink">{project.title}</h2>
                      <p className="mt-0.5 line-clamp-1 text-sm text-ts-muted">{project.description}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {project.id === 'lexora' && (
                        <Link to="/lexora" className="inline-flex min-h-10 items-center rounded-full px-2 text-xs font-medium text-ts-muted transition-colors hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary">
                          Extension
                        </Link>
                      )}
                      <Link
                        to={project.href}
                        className="liquid-btn-primary group inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-semibold sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                      >
                        {copy.explore}
                        <ArrowRight size={14} className="transition-transform motion-safe:group-hover:translate-x-1" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </m.article>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
