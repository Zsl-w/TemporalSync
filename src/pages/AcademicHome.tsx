import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  FileText,
  FolderGit2,
  GraduationCap,
  LayoutGrid,
  Mail,
  MapPin,
  Pause,
  Play,
  Rss,
  ShieldCheck,
  Sparkles,
  Terminal,
  Volume2,
  Wrench,
} from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import { AsciiWhales } from '../components/AsciiWhales';
import { SiteFooter } from '../components/SiteFooter';
import { cardRiseProps } from '../lib/motion';
import {
  academicProfile,
  type AcademicLink,
  type BioSegment,
  type ProfileMetric,
  type Publication,
  type ResearchInterest,
  type SelectedProject,
} from '../data/academicProfile';

type PubFilter = 'all' | Publication['category'];

function GitHubMark({ size = 14, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

const dockIcons: Record<AcademicLink['id'], typeof FileText | typeof GitHubMark> = {
  email: Mail,
  scholar: BookOpen,
  orcid: Sparkles,
  github: GitHubMark,
  cv: FileText,
};

const bioToneClass: Record<NonNullable<BioSegment['tone']>, string> = {
  plain: '',
  bold: 'font-semibold text-ts-ink',
  accent: 'font-semibold text-[var(--ts-accent)]',
  accent2: 'font-semibold text-[var(--ts-accent-2)]',
};

const dotToneClass: Record<SelectedProject['accent'], string> = {
  accent: 'bg-[var(--ts-accent)]',
  accent2: 'bg-[var(--ts-accent-2)]',
};

function MetricBadgeIcon({ icon }: { icon?: ProfileMetric['icon'] }) {
  if (icon === 'github') return <GitHubMark size={12} className="shrink-0 text-ts-ink" />;
  if (icon === 'paper') return <BookOpen size={11} aria-hidden="true" className="shrink-0 text-[var(--ts-accent)]" />;
  if (icon === 'tools') return <Wrench size={11} aria-hidden="true" className="shrink-0 text-[var(--ts-accent-2)]" />;
  return null;
}

function InterestBadgeIcon({ icon }: { icon?: ResearchInterest['icon'] }) {
  if (icon === 'database') return <Database size={12} aria-hidden="true" className="shrink-0 text-[var(--ts-accent)]" />;
  if (icon === 'cpu') return <Cpu size={12} aria-hidden="true" className="shrink-0 text-[var(--ts-accent-2)]" />;
  if (icon === 'shield') return <ShieldCheck size={12} aria-hidden="true" className="shrink-0 text-[var(--ts-accent)]" />;
  if (icon === 'terminal') return <Terminal size={12} aria-hidden="true" className="shrink-0 text-[var(--ts-accent-2)]" />;
  return null;
}

function ProjectTileIcon({ id }: { id: string }) {
  if (id === 'lexora') return <BookOpen size={14} aria-hidden="true" className="text-[var(--ts-accent-2)]" />;
  if (id === 'md2red') return <LayoutGrid size={14} aria-hidden="true" className="text-[var(--ts-accent)]" />;
  if (id === 'shiyun-wechat-md') return <FileText size={14} aria-hidden="true" className="text-[var(--ts-accent)]" />;
  if (id === 'timesync-agent') return <Rss size={14} aria-hidden="true" className="text-[var(--ts-accent-2)]" />;
  return <FolderGit2 size={14} aria-hidden="true" className="text-ts-muted" />;
}

function PaperSchematic({ index }: { index: number }) {
  if (index % 3 === 0) {
    return (
      <svg viewBox="0 0 240 135" aria-hidden="true" className="h-full w-full text-ts-muted">
        <g fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.35">
          <ellipse cx="120" cy="68" rx="68" ry="42" />
          <line x1="65" y1="64" x2="112" y2="45" />
          <line x1="112" y1="45" x2="164" y2="58" />
          <line x1="65" y1="64" x2="104" y2="88" />
          <line x1="104" y1="88" x2="164" y2="58" />
          <line x1="112" y1="45" x2="104" y2="88" />
        </g>
        {[[65, 64], [112, 45], [164, 58], [104, 88], [136, 78]].map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="3.5" fill="currentColor" opacity="0.65" />
        ))}
      </svg>
    );
  }
  if (index % 3 === 1) {
    return (
      <svg viewBox="0 0 240 135" aria-hidden="true" className="h-full w-full text-ts-muted">
        <g fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.48">
          <path d="M24 84 C52 44, 78 102, 108 60 C134 26, 162 96, 216 52" />
          <path d="M24 96 C58 70, 92 108, 128 74 C158 46, 186 84, 216 68" opacity="0.45" />
        </g>
        <line x1="24" y1="108" x2="216" y2="108" stroke="currentColor" strokeWidth="1" opacity="0.22" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 240 135" aria-hidden="true" className="h-full w-full text-ts-muted">
      <g fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.32">
        {[0, 1, 2, 3].map((row) =>
          [0, 1, 2, 3].map((col) => (
            <rect
              key={`${row}-${col}`}
              x={64 + col * 28}
              y={22 + row * 23}
              width="22"
              height="17"
              rx="4"
              fill={row === col ? 'currentColor' : 'none'}
              fillOpacity={row === col ? 0.25 : 0}
            />
          )),
        )}
      </g>
    </svg>
  );
}

const filterLabels: Record<PubFilter, string> = {
  all: 'All',
  journal: 'Journal',
  conference: 'Conference',
  preprint: 'Preprint',
};

export const AcademicHome = () => {
  const reduceMotion = useReducedMotion();

  const [pubFilter, setPubFilter] = useState<PubFilter>('all');
  const [expandedAbstracts, setExpandedAbstracts] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [emailCopied, setEmailCopied] = useState(false);
  const [showAllNews, setShowAllNews] = useState(false);
  const [isPlayingIntro, setIsPlayingIntro] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);

  const copyTimer = useRef<number | null>(null);
  const emailTimer = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speechRef = useRef<SpeechSynthesisUtterance | null>(null);

  const stopIntro = useCallback(() => {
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
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    }
    setIsPlayingIntro(false);
  }, []);

  useEffect(() => () => {
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    if (emailTimer.current !== null) window.clearTimeout(emailTimer.current);
    stopIntro();
  }, [stopIntro]);

  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > 320);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const speakText = (text: string, trackAsIntro = false) => {
    if (!('speechSynthesis' in window)) return;
    try {
      stopIntro();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = 0.95;
      if (trackAsIntro) {
        utterance.onend = () => {
          speechRef.current = null;
          setIsPlayingIntro(false);
        };
        utterance.onerror = () => {
          speechRef.current = null;
          setIsPlayingIntro(false);
        };
        speechRef.current = utterance;
        setIsPlayingIntro(true);
      }
      window.speechSynthesis.speak(utterance);
    } catch {
      if (trackAsIntro) setIsPlayingIntro(false);
    }
  };

  const handleToggleMeetMe = () => {
    const meetMe = academicProfile.meetMe;
    if (!meetMe?.audioUrl) return;
    if (isPlayingIntro) {
      stopIntro();
      return;
    }
    stopIntro();
    const audio = new Audio(meetMe.audioUrl);
    audioRef.current = audio;
    setIsPlayingIntro(true);
    let fellBackToSpeech = false;
    const fallbackToSpeech = () => {
      if (audioRef.current !== audio || fellBackToSpeech) return;
      fellBackToSpeech = true;
      speakText(meetMe.transcript, true);
    };
    audio.onended = () => {
      if (audioRef.current !== audio) return;
      stopIntro();
    };
    audio.onerror = fallbackToSpeech;
    void audio.play().catch(fallbackToSpeech);
  };

  const copyBibtex = async (id: string, bibtex: string) => {
    try {
      if (!navigator.clipboard) return;
      await navigator.clipboard.writeText(bibtex);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      setCopiedId(id);
      copyTimer.current = window.setTimeout(() => {
        setCopiedId(null);
        copyTimer.current = null;
      }, 2000);
    } catch {
      // Clipboard access can be denied in restricted contexts.
    }
  };

  const toggleAbstract = (id: string) => {
    setExpandedAbstracts((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const copyEmail = async () => {
    try {
      if (!navigator.clipboard) return;
      await navigator.clipboard.writeText(academicProfile.email);
      if (emailTimer.current !== null) window.clearTimeout(emailTimer.current);
      setEmailCopied(true);
      emailTimer.current = window.setTimeout(() => {
        setEmailCopied(false);
        emailTimer.current = null;
      }, 2000);
    } catch {
      // Clipboard access can be denied in restricted contexts.
    }
  };

  const categoryCounts = useMemo(() => {
    const counts: Record<PubFilter, number> = {
      all: academicProfile.publications.length,
      journal: 0,
      conference: 0,
      preprint: 0,
    };
    for (const pub of academicProfile.publications) {
      counts[pub.category] += 1;
    }
    return counts;
  }, []);

  const availableCategories = useMemo(
    () => (['all', 'journal', 'conference', 'preprint'] as const).filter((cat) => categoryCounts[cat] > 0),
    [categoryCounts],
  );

  const legendText = useMemo(() => {
    const marks = academicProfile.publications.flatMap((pub) => Object.values(pub.authorMarks ?? {}));
    const parts: string[] = [];
    if (marks.some((mark) => mark.includes('†'))) parts.push('† Equal contribution');
    if (marks.some((mark) => mark.includes('*'))) parts.push('* Corresponding author');
    if (academicProfile.publications.some((pub) => pub.isLead)) parts.push('★ Lead paper');
    return parts.join(' · ');
  }, []);

  const filteredPublications = useMemo(
    () => (pubFilter === 'all'
      ? academicProfile.publications
      : academicProfile.publications.filter((item) => item.category === pubFilter)),
    [pubFilter],
  );

  const visibleNews = showAllNews ? academicProfile.news : academicProfile.news.slice(0, 3);
  const scholarUrl = academicProfile.links.find((l) => l.id === 'scholar')?.href;
  const hasEducation = academicProfile.education.length > 0;
  const hasExperience = academicProfile.experience.length > 0;
  const hasService = academicProfile.service.length > 0;
  const hasHonors = academicProfile.honors.length > 0;
  const hasLeftBioCol = hasEducation || hasExperience;
  const hasRightBioCol = hasService || hasHonors;
  const leftBioHeading =
    hasEducation && hasExperience ? 'Education & Experience' : hasEducation ? 'Education' : 'Experience';
  const rightBioHeading =
    hasService && hasHonors ? 'Service & Honors' : hasService ? 'Service' : 'Honors';

  return (
    <div className="relative flex min-h-screen w-full flex-col bg-transparent pb-8">
      <AsciiWhales />

      <div className="relative z-10 mx-auto w-full max-w-[920px] px-5 pb-8 pt-8 text-left sm:px-6 sm:pt-11">
        {/* 1. Hero Profile Split */}
        <m.header
          {...cardRiseProps(reduceMotion, 0, { distance: 18 })}
          className="grid grid-cols-1 items-start gap-5 border-b border-ts-hairline pb-5 md:grid-cols-[224px_1fr] md:gap-7"
        >
          {/* Left Portrait + Glass Icon Dock + Email */}
          <div className="w-full max-w-[224px] md:max-w-none">
            <div className="liquid-glass-thick relative aspect-square w-full overflow-hidden rounded-[20px] ring-1 ring-inset ring-black/5 dark:ring-white/10">
              {academicProfile.avatarUrl ? (
                <img
                  src={academicProfile.avatarUrl}
                  alt={academicProfile.name}
                  width={224}
                  height={224}
                  decoding="async"
                  fetchPriority="high"
                  className="h-full w-full object-cover transition-all duration-300 dark:brightness-[0.9] dark:contrast-[1.03]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(circle_at_30%_20%,var(--liquid-sky),transparent_65%),radial-gradient(circle_at_75%_80%,var(--liquid-peach),transparent_65%)] p-8">
                  <img
                    src="/logo-mark.png"
                    alt=""
                    width={84}
                    height={84}
                    className="size-20 object-contain drop-shadow-sm"
                  />
                </div>
              )}

              {/* Overlaid Frosted Glass Social Dock */}
              {academicProfile.links.length > 0 && (
                <nav
                  aria-label="Academic and developer links"
                  className={
                    academicProfile.links.length <= 3
                      ? 'absolute bottom-2.5 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/20 bg-black/55 px-2 py-1 text-white shadow-lg backdrop-blur-xl'
                      : 'absolute inset-x-2.5 bottom-2.5 flex items-center justify-around rounded-full border border-white/20 bg-black/55 px-1.5 py-1 text-white shadow-lg backdrop-blur-xl'
                  }
                >
                  {academicProfile.links.map((item) => {
                    const Icon = dockIcons[item.id];
                    return (
                      <a
                        key={item.id}
                        href={item.href}
                        target={item.external ? '_blank' : undefined}
                        rel={item.external ? 'noopener noreferrer' : undefined}
                        aria-label={item.label}
                        title={item.label}
                        className="grid size-8 place-items-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
                      >
                        <Icon size={14} aria-hidden="true" />
                      </a>
                    );
                  })}
                </nav>
              )}
            </div>

            <button
              type="button"
              onClick={() => void copyEmail()}
              aria-label={`Copy email ${academicProfile.email}`}
              title="Click to copy email"
              className="group mt-2.5 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full py-0.5 font-mono text-[11.5px] text-ts-muted transition-colors hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            >
              {emailCopied ? (
                <>
                  <Check size={11} aria-hidden="true" className="shrink-0 text-[var(--ts-accent-2)]" />
                  <span className="font-medium text-[var(--ts-accent-2)]">Copied!</span>
                </>
              ) : (
                <>
                  <span className="truncate">{academicProfile.email}</span>
                  <Copy size={11} aria-hidden="true" className="shrink-0 opacity-45 transition-opacity group-hover:opacity-100" />
                </>
              )}
            </button>

            {academicProfile.meetMe?.audioUrl && (
              <button
                type="button"
                onClick={handleToggleMeetMe}
                aria-pressed={isPlayingIntro}
                className="liquid-btn mt-2.5 flex min-h-10 w-full items-center justify-between gap-2 rounded-full px-3.5 text-xs font-medium text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  {isPlayingIntro ? (
                    <Pause size={13} className="shrink-0" aria-hidden="true" />
                  ) : (
                    <Play size={13} className="shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{academicProfile.meetMe.label}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1.5">
                  <span aria-hidden="true" className="inline-flex h-3 items-center gap-0.5">
                    {[0, 1, 2, 3].map((bar) => (
                      <span
                        key={bar}
                        className={`h-3 w-0.5 rounded-full bg-current ${isPlayingIntro ? 'animate-meet-bar opacity-90' : 'scale-y-50 opacity-40'}`}
                        style={isPlayingIntro ? { animationDelay: `${bar * 0.14}s` } : undefined}
                      />
                    ))}
                  </span>
                  <span className="font-mono text-[11px] text-ts-muted">
                    {academicProfile.meetMe.durationLabel}
                  </span>
                </span>
              </button>
            )}
          </div>

          {/* Right Identity + Highlighted Bio + Badges */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="font-editorial text-[2rem] font-medium leading-none tracking-[-0.02em] text-ts-ink sm:text-[2.25rem]">
                {academicProfile.name}
              </h1>
              <button
                type="button"
                onClick={() => speakText(academicProfile.pronunciationText)}
                aria-label="Pronounce name"
                title="Pronounce name"
                className="inline-grid size-7 place-items-center rounded-full text-ts-muted transition-colors hover:bg-[var(--liquid-hover-bg)] hover:text-ts-ink focus-visible:outline-2 focus-visible:outline-ts-primary-ink"
              >
                <Volume2 size={14} aria-hidden="true" />
              </button>
              <span className="rounded-full border border-[var(--ts-accent-border)] bg-[var(--ts-accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ts-accent)]">
                {academicProfile.statusBadge}
              </span>
            </div>

            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-ts-muted">
              <span className="inline-flex items-center gap-1.5 font-semibold text-ts-ink">
                <GraduationCap size={14} aria-hidden="true" className="shrink-0 text-[var(--ts-accent)]" />
                {academicProfile.role}
              </span>
              <span className="font-medium text-[var(--ts-accent)]">{academicProfile.affiliation}</span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <MapPin size={12} aria-hidden="true" />
                {academicProfile.location}
              </span>
            </p>

            <div className="mt-2 space-y-1 text-[13px] leading-[1.58] text-ts-body sm:text-[13.5px]">
              {academicProfile.bioParagraphs.map((paragraph, pIdx) => (
                <p key={pIdx}>
                  {paragraph.map((seg, sIdx) => {
                    const cls = bioToneClass[seg.tone ?? 'plain'];
                    if (seg.href) {
                      return (
                        <Link
                          key={`${pIdx}-${sIdx}`}
                          to={seg.href}
                          className={`${cls} underline decoration-current/35 underline-offset-4 transition-opacity hover:opacity-80`}
                        >
                          {seg.text}
                        </Link>
                      );
                    }
                    return cls ? (
                      <span key={`${pIdx}-${sIdx}`} className={cls}>
                        {seg.text}
                      </span>
                    ) : (
                      <span key={`${pIdx}-${sIdx}`}>{seg.text}</span>
                    );
                  })}
                </p>
              ))}
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Research interests">
              {academicProfile.researchInterests.map((interest) => (
                <span
                  key={interest.label}
                  className="liquid-glass-thin inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-ts-ink/85"
                >
                  <InterestBadgeIcon icon={interest.icon} />
                  <span>{interest.label}</span>
                </span>
              ))}
            </div>

            {academicProfile.metrics.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {academicProfile.metrics.map((metric) => {
                  const badgeBody = (
                    <>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-ts-muted">
                        <MetricBadgeIcon icon={metric.icon} />
                        <span>{metric.label}</span>
                      </span>
                      <span className="bg-ts-surface-elevated/80 px-2.5 py-1 font-mono font-semibold text-ts-ink">
                        {metric.value}
                      </span>
                    </>
                  );
                  const badgeClass =
                    'liquid-glass-thin inline-flex items-center overflow-hidden rounded-full text-[11px] leading-none transition-colors hover:border-ts-primary/40';
                  return metric.href ? (
                    <a
                      key={metric.id}
                      href={metric.href}
                      target={metric.external ? '_blank' : undefined}
                      rel={metric.external ? 'noopener noreferrer' : undefined}
                      className={badgeClass}
                    >
                      {badgeBody}
                    </a>
                  ) : (
                    <span key={metric.id} className={badgeClass}>
                      {badgeBody}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </m.header>

        {/* 2. News */}
        {academicProfile.news.length > 0 && (
          <m.section
            {...cardRiseProps(reduceMotion, 0, { inView: true, distance: 16 })}
            id="news"
            aria-labelledby="heading-news"
            className="border-b border-ts-hairline py-5"
          >
            <div className="flex items-center justify-between gap-4">
              <h2 id="heading-news" className="font-editorial text-xl font-medium tracking-[-0.015em] text-ts-ink sm:text-[1.375rem]">
                News
              </h2>
              {academicProfile.news.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllNews((prev) => !prev)}
                  className="text-xs font-medium text-ts-muted transition-colors hover:text-ts-ink"
                >
                  {showAllNews ? 'Collapse' : 'All news'}
                </button>
              )}
            </div>
            <ul className="mt-3 divide-y divide-ts-hairline/70">
              {visibleNews.map((item) => (
                <li key={item.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:gap-5">
                  <span className="w-20 shrink-0 font-mono text-xs tabular-nums text-ts-muted">
                    {item.date}
                  </span>
                  <span className="min-w-0 text-sm leading-6 text-ts-body">{item.text}</span>
                </li>
              ))}
            </ul>
          </m.section>
        )}

        {/* 3. Publications */}
        {academicProfile.publications.length > 0 && (
          <section id="publications" aria-labelledby="heading-publications" className="border-b border-ts-hairline py-5">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="heading-publications" className="inline-flex items-center gap-2 font-editorial text-xl font-medium tracking-[-0.015em] text-ts-ink sm:text-[1.375rem]">
                <BookOpen size={17} aria-hidden="true" className="text-[var(--ts-accent)]" />
                <span>Publications</span>
              </h2>
              <div className="flex flex-wrap items-center gap-4">
                {legendText && <span className="text-xs text-ts-muted">{legendText}</span>}
                {scholarUrl && scholarUrl.startsWith('http') && (
                  <a
                    href={scholarUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-ts-muted transition-colors hover:text-ts-ink"
                  >
                    <span>Google Scholar</span>
                    <ArrowUpRight size={13} aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>

            {availableCategories.length > 2 && (
              <div
                role="group"
                aria-label="Filter publications"
                className="liquid-segment mt-3 inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl p-1 sm:rounded-full"
              >
                {availableCategories.map((category) => {
                  const active = pubFilter === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPubFilter(category)}
                      className={`liquid-pill ${active ? 'liquid-pill-active text-ts-ink' : ''} inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary`}
                    >
                      <span>{filterLabels[category]}</span>
                      <span className="font-mono text-[11px] opacity-65">{categoryCounts[category]}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mt-3.5 divide-y divide-ts-hairline/70">
              {filteredPublications.map((pub, index) => {
                const isCopied = copiedId === pub.id;
                const isExpanded = Boolean(expandedAbstracts[pub.id]);
                return (
                  <m.article
                    key={pub.id}
                    {...cardRiseProps(reduceMotion, index, { inView: true, distance: 16, duration: 0.4, step: 0.045 })}
                    className="grid grid-cols-1 items-start gap-5 py-4 first:pt-0 last:pb-0 md:grid-cols-[224px_1fr] md:gap-7"
                  >
                    <div
                      className="liquid-glass-thin aspect-[16/10] w-full max-w-[260px] shrink-0 overflow-hidden rounded-xl ring-1 ring-inset ring-white/15 md:aspect-[4/3] md:max-w-none"
                      style={pub.thumbnailBg ? { backgroundColor: pub.thumbnailBg } : undefined}
                    >
                      {pub.thumbnail ? (
                        pub.links?.paper || pub.links?.doi ? (
                          <a
                            href={pub.links.paper ?? pub.links.doi}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`${pub.venue} (${pub.year}) journal cover`}
                            className={`group flex h-full w-full flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary ${pub.thumbnailBg ? '' : 'bg-white'}`}
                          >
                            <div className={`flex min-h-0 flex-1 items-center justify-center ${pub.thumbnailBg ? 'p-3' : 'px-5 py-4'}`}>
                              <img
                                src={pub.thumbnail}
                                alt={`${pub.venue} (${pub.year}) journal cover`}
                                width={300}
                                height={120}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-contain transition-transform duration-300 motion-safe:group-hover:scale-[1.03]"
                              />
                            </div>
                            {pub.coverMeta && (
                              <div className="flex items-center justify-between border-t border-white/15 bg-black/15 px-3 py-1.5 font-mono text-[10px] tracking-tight text-white/90">
                                <span>{pub.coverMeta.left}</span>
                                <span>{pub.coverMeta.right}</span>
                              </div>
                            )}
                          </a>
                        ) : (
                          <div className={`flex h-full w-full flex-col ${pub.thumbnailBg ? '' : 'bg-white'}`}>
                            <div className={`flex min-h-0 flex-1 items-center justify-center ${pub.thumbnailBg ? 'p-3' : 'px-5 py-4'}`}>
                              <img
                                src={pub.thumbnail}
                                alt={`${pub.venue} (${pub.year}) journal cover`}
                                width={300}
                                height={120}
                                loading="lazy"
                                decoding="async"
                                className="h-full w-full object-contain"
                              />
                            </div>
                            {pub.coverMeta && (
                              <div className="flex items-center justify-between border-t border-white/15 bg-black/15 px-3 py-1.5 font-mono text-[10px] tracking-tight text-white/90">
                                <span>{pub.coverMeta.left}</span>
                                <span>{pub.coverMeta.right}</span>
                              </div>
                            )}
                          </div>
                        )
                      ) : (
                        <PaperSchematic index={index} />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full border border-[var(--ts-accent-border)] bg-[var(--ts-accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ts-accent)]">
                          {pub.isLead && <span aria-hidden="true">★</span>}
                          {pub.venue} · {pub.year}
                        </span>
                        {pub.status && (
                          <span className="rounded-full border border-[var(--ts-accent-2-border)] bg-[var(--ts-accent-2-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ts-accent-2)]">
                            {pub.status}
                          </span>
                        )}
                        {pub.highlights?.map((item) => (
                          <span
                            key={item}
                            className="liquid-glass-thin rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium text-ts-ink"
                          >
                            {item}
                          </span>
                        ))}
                      </div>

                      <h3 className="mt-1.5 text-[15px] font-semibold leading-snug text-ts-ink sm:text-base">
                        {pub.title}
                      </h3>

                      <p className="mt-1 text-xs leading-6 text-ts-muted sm:text-[13px]">
                        {pub.authors.map((author, authorIdx) => {
                          const mark = pub.authorMarks?.[author];
                          const isSelf = author === pub.selfAuthor;
                          return (
                            <span key={`${pub.id}-${author}`}>
                              {authorIdx > 0 && ', '}
                              <span
                                className={
                                  isSelf
                                    ? 'font-semibold text-ts-ink underline decoration-[var(--ts-accent)]/65 underline-offset-4'
                                    : undefined
                                }
                              >
                                {author}
                              </span>
                              {mark && <sup className="ml-0.5 text-[10px]">{mark}</sup>}
                            </span>
                          );
                        })}
                      </p>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        {pub.links?.paper && (
                          <a
                            href={pub.links.paper}
                            target={pub.links.paper.startsWith('http') ? '_blank' : undefined}
                            rel={pub.links.paper.startsWith('http') ? 'noopener noreferrer' : undefined}
                            className="liquid-btn inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
                          >
                            <FileText size={12} aria-hidden="true" />
                            Paper
                          </a>
                        )}
                        {pub.links?.code && (
                          <a
                            href={pub.links.code}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="liquid-btn inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
                          >
                            <Code2 size={12} aria-hidden="true" />
                            Code
                          </a>
                        )}
                        {pub.links?.doi && (
                          <a
                            href={pub.links.doi}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="liquid-btn inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
                          >
                            <ExternalLink size={12} aria-hidden="true" />
                            DOI
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void copyBibtex(pub.id, pub.bibtex)}
                          className="liquid-btn inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium"
                        >
                          {isCopied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                          <span>{isCopied ? 'Copied' : 'BibTeX'}</span>
                        </button>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleAbstract(pub.id)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-ts-muted transition-colors hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                        >
                          {isExpanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                          <span>Abstract</span>
                        </button>
                      </div>

                      {isExpanded && (
                        <p className="mt-2.5 rounded-xl bg-ts-surface-elevated/45 px-3.5 py-2.5 text-xs leading-6 text-ts-body sm:text-[13px]">
                          {pub.summary}
                        </p>
                      )}
                    </div>
                  </m.article>
                );
              })}
            </div>
          </section>
        )}

        {/* 4. Pinned Tools & Projects (2x2 GitHub Repo Grid) */}
        {academicProfile.projects.length > 0 && (
          <section id="projects" aria-labelledby="heading-projects" className="border-b border-ts-hairline py-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="heading-projects" className="inline-flex items-center gap-2 font-editorial text-xl font-medium tracking-[-0.015em] text-ts-ink sm:text-[1.375rem]">
                <FolderGit2 size={17} aria-hidden="true" className="text-[var(--ts-accent)]" />
                <span>Pinned Tools &amp; Projects</span>
              </h2>
              <div className="flex items-center gap-4 text-xs font-medium text-ts-muted">
                <a
                  href="https://github.com/Zsl-w"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 transition-colors hover:text-ts-ink"
                >
                  <GitHubMark size={13} />
                  <span>GitHub</span>
                </a>
                <Link
                  to="/work"
                  className="inline-flex items-center gap-1 transition-colors hover:text-ts-ink"
                >
                  <span>All tools</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {academicProfile.projects.map((project, index) => {
                const cardClass =
                  'liquid-glass-thin group flex h-full flex-col justify-between gap-2.5 rounded-2xl p-3.5 transition-all duration-200 motion-safe:hover:-translate-y-0.5 hover:border-[var(--ts-accent-border)] hover:shadow-[var(--liquid-shadow)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary';
                const cardBody = (
                  <>
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="liquid-glass-thin grid size-7 shrink-0 place-items-center rounded-lg">
                            <ProjectTileIcon id={project.id} />
                          </span>
                          <span className="truncate text-sm font-semibold text-ts-ink">{project.title}</span>
                          <span className="liquid-glass-thin shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium text-ts-muted">
                            {project.tag}
                          </span>
                        </div>
                        {project.external ? (
                          <ArrowUpRight size={14} className="shrink-0 text-ts-muted transition-colors group-hover:text-ts-ink" aria-hidden="true" />
                        ) : (
                          <ArrowRight size={14} className="shrink-0 text-ts-muted transition-transform motion-safe:group-hover:translate-x-0.5 group-hover:text-ts-ink" aria-hidden="true" />
                        )}
                      </div>
                      <p className="mt-1.5 line-clamp-1 text-xs leading-5 text-ts-muted">
                        {project.description}
                      </p>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-ts-hairline/50 pt-2 text-[11px] text-ts-muted">
                      <span className="inline-flex items-center gap-1.5 font-medium text-ts-body">
                        <span className={`size-2 rounded-full ${dotToneClass[project.accent]}`} aria-hidden="true" />
                        {project.metaLabel}
                      </span>
                      <span className="font-mono text-[10px] opacity-80">{project.href}</span>
                    </div>
                  </>
                );

                return (
                  <m.div key={project.id} {...cardRiseProps(reduceMotion, index, { inView: true })}>
                    {project.external ? (
                      <a
                        href={project.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cardClass}
                      >
                        {cardBody}
                      </a>
                    ) : (
                      <Link to={project.href} className={cardClass}>
                        {cardBody}
                      </Link>
                    )}
                  </m.div>
                );
              })}
            </div>
          </section>
        )}

        {/* 5. Education & Optional Experience / Service / Honors */}
        {(hasLeftBioCol || hasRightBioCol) && (
          <section
            id="education"
            aria-labelledby="heading-education"
            className="border-b border-ts-hairline py-5"
          >
            {!hasExperience && !hasRightBioCol && hasEducation ? (
              <div>
                <h2 id="heading-education" className="inline-flex items-center gap-2 font-editorial text-xl font-medium tracking-[-0.015em] text-ts-ink sm:text-[1.375rem]">
                  <GraduationCap size={18} aria-hidden="true" className="text-[var(--ts-accent)]" />
                  <span>Education</span>
                </h2>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {academicProfile.education.map((entry, index) => {
                    const isUndergrad = entry.accent === 'accent2' || entry.id === 'edu-bs';
                    return (
                      <m.div
                        key={entry.id}
                        {...cardRiseProps(reduceMotion, index, { inView: true })}
                        className="liquid-glass-thin flex items-start justify-between gap-3 rounded-2xl p-3.5 transition-all duration-200 motion-safe:hover:-translate-y-0.5 hover:border-[var(--ts-accent-border)] hover:shadow-[var(--liquid-shadow)]"
                      >
                        <div className="flex min-w-0 items-start gap-2.5">
                          <div className="liquid-glass-thin mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg">
                            {isUndergrad ? (
                              <ShieldCheck size={15} aria-hidden="true" className="text-[var(--ts-accent-2)]" />
                            ) : (
                              <GraduationCap size={15} aria-hidden="true" className="text-[var(--ts-accent)]" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <h3
                              className={`text-sm font-semibold leading-snug ${
                                isUndergrad ? 'text-[var(--ts-accent-2)]' : 'text-[var(--ts-accent)]'
                              }`}
                            >
                              {entry.title}
                            </h3>
                            <p className="mt-0.5 text-xs leading-relaxed text-ts-muted">{entry.organization}</p>
                          </div>
                        </div>
                        <span className="liquid-glass-thin shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums text-ts-body">
                          {entry.period}
                        </span>
                      </m.div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={`grid grid-cols-1 gap-6 ${hasLeftBioCol && hasRightBioCol ? 'md:grid-cols-2' : ''}`}>
                {hasLeftBioCol && (
                  <div>
                    <h2 id="heading-education" className="inline-flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-ts-ink sm:text-xl">
                      <GraduationCap size={18} aria-hidden="true" className="text-[var(--ts-accent)]" />
                      <span>{leftBioHeading}</span>
                    </h2>
                    <div className="mt-3 space-y-3">
                      {academicProfile.education.map((entry) => (
                        <div key={entry.id} className="flex items-start justify-between gap-4">
                          <div className="flex min-w-0 items-start gap-2.5">
                            <div className="liquid-glass-thin mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg">
                              {entry.accent === 'accent2' || entry.id === 'edu-bs' ? (
                                <ShieldCheck size={15} aria-hidden="true" className="text-[var(--ts-accent-2)]" />
                              ) : (
                                <GraduationCap size={15} aria-hidden="true" className="text-[var(--ts-accent)]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-semibold text-ts-ink">{entry.title}</h3>
                              <p className="text-xs text-ts-muted">{entry.organization}</p>
                              {entry.detail && <p className="mt-0.5 text-xs text-ts-body">{entry.detail}</p>}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-xs tabular-nums text-ts-muted">{entry.period}</span>
                        </div>
                      ))}
                      {academicProfile.experience.map((entry, idx) => (
                        <div
                          key={entry.id}
                          className={`flex items-baseline justify-between gap-4 ${hasEducation || idx > 0 ? 'border-t border-ts-hairline/60 pt-3' : ''}`}
                        >
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-ts-ink">{entry.title}</h3>
                            <p className="text-xs text-ts-muted">{entry.organization}</p>
                          </div>
                          <span className="shrink-0 font-mono text-xs tabular-nums text-ts-muted">{entry.period}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {hasRightBioCol && (
                  <div>
                    <h2
                      id={!hasLeftBioCol ? 'heading-education' : undefined}
                      className="font-display text-lg font-semibold tracking-tight text-ts-ink sm:text-xl"
                    >
                      {rightBioHeading}
                    </h2>
                    <div className="mt-3 space-y-3">
                      {hasService &&
                        academicProfile.service.map((srv) => (
                          <div key={srv.id}>
                            <p className="text-sm font-semibold text-ts-ink">{srv.role}</p>
                            <p className="mt-1 text-xs leading-6 text-ts-muted">{srv.venues.join(' · ')}</p>
                          </div>
                        ))}
                      {hasHonors && (
                        <ul className={`space-y-2 ${hasService ? 'border-t border-ts-hairline/60 pt-3' : ''}`}>
                          {academicProfile.honors.map((honor) => (
                            <li key={honor.id} className="flex items-baseline gap-4 text-sm">
                              <span className="w-12 shrink-0 font-mono text-xs tabular-nums text-ts-muted">{honor.year}</span>
                              <span className="min-w-0 text-ts-body">{honor.title}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* 6. Compact Closing Strip */}
        <section className="pb-1 pt-5">
          <div className="liquid-glass-thin flex flex-col items-start justify-between gap-3 rounded-2xl px-5 py-4 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <h2 className="font-editorial text-lg font-medium tracking-[-0.015em] text-ts-ink sm:text-xl">
                Keep Exploring
              </h2>
              <p className="mt-0.5 text-xs text-ts-muted sm:text-sm">
                In sync with intelligence. Building what endures.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`mailto:${academicProfile.email}`}
                className="liquid-btn-primary inline-flex min-h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              >
                <Mail size={13} aria-hidden="true" />
                Get in Touch
              </a>
              <a
                href="https://github.com/Zsl-w"
                target="_blank"
                rel="noopener noreferrer"
                className="liquid-btn inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              >
                <GitHubMark size={13} />
                GitHub
              </a>
              <Link
                to="/work"
                className="liquid-btn inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
              >
                Explore Tools
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </div>

      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })}
          aria-label="Back to top"
          title="Back to top"
          className="liquid-btn fixed bottom-6 right-6 z-40 grid size-10 place-items-center rounded-full text-ts-ink shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
        >
          <ArrowUp size={16} aria-hidden="true" />
        </button>
      )}

      <SiteFooter compact />
    </div>
  );
};
