import React, { useState } from 'react';
import { BookOpen, Eye, EyeOff, Loader2, Lock } from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { cardRiseProps } from '../../../lib/motion';
import { unlockReader } from '../../../lib/readerAuth';

interface ReaderLockScreenProps {
  configured: boolean;
  onUnlocked: () => void;
}

export const ReaderLockScreen: React.FC<ReaderLockScreenProps> = ({ configured, onUnlocked }) => {
  const reduceMotion = useReducedMotion();
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!configured || !passcode.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await unlockReader(passcode);
      setPasscode('');
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlock Paper Reader.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[460px] flex-1 items-center justify-center px-5 py-12">
      <m.div {...cardRiseProps(reduceMotion, 0)} className="liquid-glass w-full rounded-3xl p-6 sm:p-8 text-left">
        <div className="mb-5 flex items-center gap-3">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl border border-ts-hairline/70 bg-ts-surface-elevated/60 text-[var(--ts-accent)]">
            <Lock size={22} aria-hidden="true" />
          </div>
          <div>
            <h1 className="inline-flex items-center gap-2 font-editorial text-2xl font-medium tracking-tight text-ts-ink">
              <span>Private Paper Reader</span>
            </h1>
            <p className="mt-0.5 text-xs text-ts-muted">Personal workspace · Passcode required</p>
          </div>
        </div>

        {!configured ? (
          <div
            role="status"
            className="rounded-2xl border border-ts-hairline bg-ts-surface-elevated/50 p-4 text-xs leading-relaxed text-ts-body"
          >
            <p className="font-semibold text-ts-ink">Server passcode not configured</p>
            <p className="mt-1 text-ts-muted">
              Set <code className="rounded bg-ts-surface px-1.5 py-0.5 font-mono text-[11px]">READER_ACCESS_PASSCODE</code> in
              the server environment variables to enable personal access.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="reader-passcode" className="mb-1.5 block text-xs font-medium text-ts-body">
                Access Passcode
              </label>
              <div className="relative flex items-center">
                <input
                  id="reader-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoFocus
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter your personal passcode"
                  className="liquid-input w-full rounded-2xl py-2.5 pl-3.5 pr-11 text-sm text-ts-ink placeholder:text-ts-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-1.5 grid size-8 place-items-center rounded-xl text-ts-muted transition-colors hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                >
                  {showPasscode ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="text-xs font-medium text-ts-error">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={!passcode.trim() || submitting}
              className="liquid-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold disabled:opacity-60"
            >
              {submitting ? <Loader2 size={16} className="animate-spin" /> : <BookOpen size={16} aria-hidden="true" />}
              <span>{submitting ? 'Unlocking…' : 'Unlock Paper Reader'}</span>
            </button>
          </form>
        )}
      </m.div>
    </div>
  );
};
