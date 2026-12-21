import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Mail, Settings, Menu, X, Moon, Sun, ChevronDown } from 'lucide-react';
import { cn } from '../lib/utils';
import { useSettings } from '../context/SettingsContext';

const navPill = 'nav-ghost-pill flex min-h-11 items-center justify-center whitespace-nowrap px-3.5 text-sm font-medium';
const iconPill = 'nav-ghost-pill inline-flex h-11 w-11 shrink-0 items-center justify-center';
const menuItem = 'liquid-pill flex min-h-11 items-center rounded-xl px-3 text-sm font-medium';
const contactEmail = 'wjunli1007@qq.com';

export const Navbar = () => {
  const { theme, resolvedTheme, setTheme } = useSettings();
  const { pathname } = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [workDropdownOpen, setWorkDropdownOpen] = useState(false);
  const [scrolled, setScrolled] = useState(() => (typeof window !== 'undefined' ? window.scrollY > 12 : false));
  const toolsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const toolsTriggerRef = useRef<HTMLButtonElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const mobileTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!workDropdownOpen) return;
    toolsMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !toolsRef.current?.contains(event.target)) setWorkDropdownOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (toolsRef.current?.contains(document.activeElement)) toolsTriggerRef.current?.focus();
        setWorkDropdownOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [workDropdownOpen]);

  useEffect(() => {
    setMobileMenuOpen(false);
    setWorkDropdownOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node
        && !mobileMenuRef.current?.contains(event.target)
        && !mobileTriggerRef.current?.contains(event.target)
      ) {
        setMobileMenuOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (mobileMenuRef.current?.contains(document.activeElement)) mobileTriggerRef.current?.focus();
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  const onToolsMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Home') items[0].focus();
    else if (event.key === 'End') items[items.length - 1].focus();
    else items[(current + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length].focus();
  };

  const dark = resolvedTheme === 'dark';
  const ThemeIcon = dark ? Sun : Moon;
  const themeLabel = dark ? 'Switch to light mode' : 'Switch to dark mode';
  const settingsLabel = 'Settings';
  const emailLabel = 'Email';
  const blogActive = pathname.startsWith('/blog');
  const workActive = pathname === '/shiyun-wechat-md' || pathname === '/md2red' || pathname.startsWith('/lexora');

  const primaryLinks = [
    { to: '/', label: 'Home' },
    { to: '/blog', label: 'Blog', sectionActive: blogActive },
    { to: '/hot', label: 'Feed' },
    { to: '/reader', label: 'Reader' },
  ];
  const toolLinks = [
    { to: '/lexora', label: 'Lexora Term Explanations' },
    { to: '/shiyun-wechat-md', label: 'WeChat Formatter' },
    { to: '/md2red', label: 'Red Formatter' },
  ];
  const workLink = { to: '/work', label: 'Tools', sectionActive: workActive };
  const mobileSections: { id: string; label: string; items: { to: string; label: string; sectionActive?: boolean }[] }[] = [
    { id: 'primary', label: 'Primary', items: primaryLinks },
    { id: 'tools', label: 'Tools', items: [workLink, ...toolLinks] },
    { id: 'preferences', label: 'Preferences', items: [{ to: '/settings', label: settingsLabel }] },
  ];

  return (
    <header className={cn('liquid-header sticky top-0 z-50 w-full select-none', scrolled && 'liquid-header-scrolled')}>
      <div className="relative mx-auto flex h-16 w-full max-w-[1240px] items-center justify-between gap-4 px-5 sm:px-6 md:px-10">
        <NavLink to="/" end aria-label="TemporalSync home" className="nav-ghost-pill -ml-2.5 inline-flex min-h-11 shrink-0 items-center gap-2 px-2.5">
          <img src="/logo-mark.png" alt="" width={28} height={28} className="size-7 object-contain" />
          <span className="font-display text-sm font-semibold tracking-[0.06em] text-ts-ink">TSYNC</span>
        </NavLink>

        <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
          {primaryLinks.map(({ to, label, sectionActive }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) => cn(navPill, (isActive || sectionActive) && 'nav-ghost-pill-active')}
            >
              {label}
            </NavLink>
          ))}

          <div
            ref={toolsRef}
            className="relative flex items-center"
            onBlur={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                setWorkDropdownOpen(false);
              }
            }}
          >
            <NavLink to="/work" className={({ isActive }) => cn(navPill, (isActive || workActive) && 'nav-ghost-pill-active')}>
              {workLink.label}
            </NavLink>
            <button
              ref={toolsTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={workDropdownOpen}
              aria-controls="tools-dropdown-menu"
              aria-label="Toggle tools menu"
              onClick={() => setWorkDropdownOpen(open => !open)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown') return;
                event.preventDefault();
                setWorkDropdownOpen(true);
              }}
              className="nav-ghost-pill flex min-h-11 min-w-10 items-center justify-center"
            >
              <ChevronDown size={16} className={cn('transition-transform', workDropdownOpen && 'rotate-180')} />
            </button>
            <div
              ref={toolsMenuRef}
              id="tools-dropdown-menu"
              role="menu"
              aria-label={workLink.label}
              aria-hidden={!workDropdownOpen}
              hidden={!workDropdownOpen}
              onKeyDown={onToolsMenuKeyDown}
              className="liquid-popover absolute right-0 top-[calc(100%+0.5rem)] w-60 space-y-1 rounded-2xl p-2"
            >
              {toolLinks.map(({ to, label }) => (
                <NavLink
                  key={to}
                  to={to}
                  role="menuitem"
                  tabIndex={-1}
                  onClick={() => setWorkDropdownOpen(false)}
                  className={({ isActive }) => cn(menuItem, isActive && 'liquid-pill-active')}
                >
                  {label}
                </NavLink>
              ))}
            </div>
          </div>
        </nav>

        <div className="-mr-2 hidden items-center gap-1 md:flex">
          <button
            type="button"
            onClick={(event) => setTheme(dark ? 'light' : 'dark', event)}
            className={iconPill}
            title={themeLabel}
            aria-label={themeLabel}
          >
            <ThemeIcon size={18} />
          </button>
          <NavLink
            to="/settings"
            className={({ isActive }) => cn(iconPill, isActive && 'nav-ghost-pill-active')}
            title={settingsLabel}
            aria-label={settingsLabel}
          >
            <Settings size={18} />
          </NavLink>
          <a href={`mailto:${contactEmail}`} className={iconPill} title={emailLabel} aria-label={emailLabel}>
            <Mail size={18} />
          </a>
        </div>

        <div className="-mr-2 flex items-center gap-1 md:hidden">
          <button
            ref={mobileTriggerRef}
            type="button"
            onClick={() => setMobileMenuOpen(open => !open)}
            className={iconPill}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
          >
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>

        <div
          ref={mobileMenuRef}
          id="mobile-navigation"
          hidden={!mobileMenuOpen}
          className="liquid-popover absolute inset-x-5 sm:inset-x-6 top-[calc(100%+0.5rem)] max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-2xl p-2 md:hidden"
        >
          <nav aria-label="Mobile navigation">
            {mobileSections.map(({ id, label, items }, index) => (
              <div key={id} className={cn('space-y-1', index > 0 && 'mt-2 border-t border-ts-hairline pt-2')}>
                <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-widest text-ts-muted">{label}</p>
                {items.map(item => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) => cn(
                      menuItem, (isActive || item.sectionActive) && 'liquid-pill-active'
                    )}
                  >
                    {item.label}
                  </NavLink>
                ))}
                {id === 'preferences' && (
                  <button
                    type="button"
                    onClick={(event) => setTheme(dark ? 'light' : 'dark', event)}
                    className={cn(menuItem, 'w-full justify-between gap-2')}
                    aria-label={themeLabel}
                  >
                    Appearance
                    <span className="inline-flex items-center gap-2 text-xs text-ts-muted">
                      {theme === 'system' && 'System · '}
                      {dark ? 'Dark' : 'Light'}
                      <ThemeIcon size={17} />
                    </span>
                  </button>
                )}
              </div>
            ))}
          </nav>
          <div className="mt-2 border-t border-ts-hairline pt-2">
            <a href={`mailto:${contactEmail}`} className={cn(menuItem, 'gap-2')}>
              <Mail size={17} />
              {contactEmail}
            </a>
          </div>
        </div>
      </div>
    </header>
  );
};
