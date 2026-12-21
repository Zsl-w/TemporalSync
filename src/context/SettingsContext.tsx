import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';

type Theme = 'light' | 'dark' | 'system';
type Language = 'zh' | 'en';
type ResolvedTheme = Exclude<Theme, 'system'>;

interface SettingsContextType {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme, event?: React.MouseEvent | MouseEvent) => void;
  accentColor: string;
  setAccentColor: (color: string) => void;
  fontSize: number;
  setFontSize: (size: number) => void;
  language: Language;
  resetSettings: () => void;
}

const readStorage = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const writeStorage = (key: string, value: string): void => {
  try { localStorage.setItem(key, value); } catch { /* Settings still work in memory. */ }
};
const clampFontSize = (size: number): number => Number.isNaN(size) ? 100 : Math.min(110, Math.max(90, size));
const lightAccentInk: Record<string, string> = {
  '#6fa4ff': '#2558D4',
  '#8b85ff': '#4F46E5',
  '#3fd0b2': '#0D7A66',
  '#e5a952': '#9A6300',
  '#e87b95': '#B52B49',
};
const hexToRgba = (hex: string, alpha: number): string => {
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};
const sanitizeAccentColor = (value: string | null | undefined): string => {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) && Object.hasOwn(lightAccentInk, value.toLowerCase())) {
    return value;
  }
  return '#6FA4FF';
};
const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, updateTheme] = useState<Theme>(() => {
    const stored = readStorage('ts-theme');
    return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'light';
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const resolvedTheme: ResolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
  const [accentColor, updateAccentColor] = useState(() => sanitizeAccentColor(readStorage('ts-accent')));
  const [fontSize, updateFontSize] = useState(() => clampFontSize(Number(readStorage('ts-font-size') ?? '100')));
  const language: Language = 'en';
  const transitionTimeout = useRef<number | null>(null);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    writeStorage('ts-theme', theme);
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedTheme === 'dark');
    root.classList.toggle('light', resolvedTheme === 'light');
    const background = resolvedTheme === 'dark' ? '#0B0D12' : '#F7F8FA';
    root.style.backgroundColor = background;
    document.getElementById('theme-color-meta')?.setAttribute('content', background);
  }, [theme, resolvedTheme]);

  const setTheme = useCallback((newTheme: Theme) => {
    if (newTheme === theme) return;
    const nextResolved: ResolvedTheme = newTheme === 'system' ? (systemDark ? 'dark' : 'light') : newTheme;
    if (nextResolved === resolvedTheme) {
      updateTheme(newTheme);
      return;
    }
    if (transitionTimeout.current !== null) window.clearTimeout(transitionTimeout.current);
    document.documentElement.classList.add('theme-swapping');
    updateTheme(newTheme);
    transitionTimeout.current = window.setTimeout(() => {
      document.documentElement.classList.remove('theme-swapping');
      transitionTimeout.current = null;
    }, 700);
  }, [theme, systemDark, resolvedTheme]);

  useEffect(() => () => {
    if (transitionTimeout.current !== null) window.clearTimeout(transitionTimeout.current);
    document.documentElement.classList.remove('theme-swapping');
  }, []);

  useEffect(() => {
    writeStorage('ts-accent', accentColor);
    const root = document.documentElement;
    const isDark = resolvedTheme === 'dark';
    const ink = isDark ? accentColor : lightAccentInk[accentColor.toLowerCase()] ?? '#2558D4';
    root.style.setProperty('--color-ts-primary', accentColor);
    root.style.setProperty('--ts-primary-ink', ink);
    root.style.setProperty('--ts-primary-surface', ink);
    root.style.setProperty('--ts-primary-on-surface', isDark ? '#0B0D12' : '#FFFFFF');
    root.style.setProperty('--ts-accent', ink);
    root.style.setProperty('--ts-accent-soft', hexToRgba(ink, isDark ? 0.12 : 0.08));
    root.style.setProperty('--ts-accent-border', hexToRgba(ink, isDark ? 0.24 : 0.20));
  }, [accentColor, resolvedTheme]);

  useEffect(() => {
    writeStorage('ts-font-size', fontSize.toString());
    document.documentElement.style.fontSize = `${fontSize}%`;
  }, [fontSize]);
  useEffect(() => {
    document.documentElement.lang = 'en';
  }, []);

  const setAccentColor = useCallback((color: string) => updateAccentColor(sanitizeAccentColor(color)), []);
  const setFontSize = useCallback((size: number) => updateFontSize(clampFontSize(size)), []);
  const resetSettings = useCallback(() => {
    setTheme('light');
    updateAccentColor('#6FA4FF');
    updateFontSize(100);
  }, [setTheme]);
  const value = useMemo(() => ({
    theme, resolvedTheme, setTheme, accentColor, setAccentColor, fontSize, setFontSize,
    language, resetSettings,
  }), [theme, resolvedTheme, setTheme, accentColor, setAccentColor, fontSize, setFontSize, language, resetSettings]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
};

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (context === undefined) throw new Error('useSettings must be used within a SettingsProvider');
  return context;
};
