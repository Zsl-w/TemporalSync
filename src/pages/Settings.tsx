import { m, useReducedMotion } from 'motion/react';
import { Type, Palette, Check, CheckCircle2, RotateCcw, Sun, Moon, Monitor } from 'lucide-react';
import { cardRiseProps } from '../lib/motion';
import { cn } from '../lib/utils';
import { useSettings } from '../context/SettingsContext';

const appearances = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
] as const;

const accents = [
  { color: '#6FA4FF', label: 'Cobalt' },
  { color: '#8B85FF', label: 'Indigo' },
  { color: '#3FD0B2', label: 'Teal' },
  { color: '#E5A952', label: 'Amber' },
  { color: '#E87B95', label: 'Rose' },
];

const option = 'liquid-pill flex min-h-11 items-center justify-center gap-1.5 px-2 text-sm font-medium';
const iconBadge = 'liquid-glass-thin grid size-11 shrink-0 place-items-center rounded-2xl text-ts-primary-ink';

export const SettingsPage = () => {
  const { theme, setTheme, accentColor, setAccentColor, fontSize, setFontSize, resetSettings } = useSettings();
  const reducedMotion = useReducedMotion();
  const scaleLabel = 'Text scaling';

  return (
    <div className="mx-auto w-full max-w-[740px] space-y-6 px-4 pb-14 pt-8 text-left sm:px-6 sm:pt-10">
      <m.div {...cardRiseProps(reducedMotion, 0, { distance: 14 })} className="space-y-1.5">
        <h1 className="text-3xl font-semibold tracking-tight text-ts-ink sm:text-4xl">
          Preferences
        </h1>
        <p className="text-sm text-ts-body sm:text-base">
          Customize how TemporalSync looks and reads.
        </p>
      </m.div>

      <m.div {...cardRiseProps(reducedMotion, 1)} className="liquid-glass rounded-3xl p-5 sm:p-6">
        <section aria-labelledby="settings-appearance" className="space-y-2.5">
          <h2 id="settings-appearance" className="px-1 text-sm font-semibold text-ts-ink">Appearance</h2>
          <div className="liquid-segment grid grid-cols-3 gap-1.5 p-1.5">
            {appearances.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={theme === id}
                onClick={() => setTheme(id)}
                className={cn(option, theme === id && 'liquid-pill-active')}
              >
                <Icon aria-hidden="true" size={15} className="hidden shrink-0 min-[375px]:block" />
                {label}
              </button>
            ))}
          </div>
        </section>
      </m.div>

      <m.section {...cardRiseProps(reducedMotion, 2)} className="liquid-glass-thick space-y-7 rounded-3xl p-6 sm:p-7" aria-label="Visual tuning">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <span className={iconBadge}><Palette aria-hidden="true" size={20} /></span>
            <h2 className="font-semibold text-ts-ink">Accent color</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {accents.map(({ color, label }) => {
              const active = color.toLowerCase() === accentColor.toLowerCase();
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={`${label} accent color`}
                  aria-pressed={active}
                  onClick={() => setAccentColor(color)}
                  className={cn(
                    'grid min-h-11 min-w-11 cursor-pointer place-items-center rounded-2xl border border-black/15 text-[#16171D] shadow-[inset_0_1px_1px_#ffffffa6,0_2px_5px_#141c381a] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ts-ink',
                    active && 'outline-2 outline-offset-2 outline-ts-ink'
                  )}
                  style={{ backgroundColor: color }}
                >
                  {active && <Check aria-hidden="true" size={20} strokeWidth={2.5} />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="h-px bg-ts-hairline" />

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <span className={iconBadge}><Type aria-hidden="true" size={20} /></span>
            <label htmlFor="ts-font-scale" className="font-semibold text-ts-ink">{scaleLabel}</label>
          </div>
          <div className="liquid-glass-thin flex min-w-0 items-center gap-3 rounded-2xl px-4 py-3.5 sm:w-64">
            <input
              type="range"
              id="ts-font-scale"
              aria-label={scaleLabel}
              aria-valuetext={`${fontSize}%`}
              min="90"
              max="110"
              step="5"
              value={fontSize}
              onChange={(event) => setFontSize(Number(event.target.value))}
              className="min-w-0 flex-1 cursor-pointer accent-ts-primary-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ts-primary-ink"
            />
            <span aria-hidden="true" className="min-w-[4ch] text-right text-sm tabular-nums text-ts-body">{fontSize}%</span>
          </div>
        </div>
      </m.section>

      <m.div {...cardRiseProps(reducedMotion, 3)} className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={resetSettings} className="liquid-btn inline-flex min-h-11 items-center gap-2 px-4 text-sm font-semibold">
          <RotateCcw aria-hidden="true" size={16} />
          Reset defaults
        </button>
        <p className="liquid-glass-thin inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-sm text-ts-body">
          <CheckCircle2 aria-hidden="true" size={16} className="shrink-0 text-ts-primary-ink" />
          Changes auto-save locally
        </p>
      </m.div>
    </div>
  );
};
