import React from 'react';
import { LiquidBackground } from './LiquidBackground';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('Application render failed:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    const isChinese = typeof document !== 'undefined' && document.documentElement.lang.toLowerCase().startsWith('zh');

    return (
      <main className="min-h-screen relative isolate bg-transparent px-6 py-12 flex items-center justify-center text-center">
        <LiquidBackground />
        <div className="liquid-glass-thick w-full max-w-md rounded-3xl p-8 sm:p-10">
          <div role="alert">
            <div className="liquid-glass-thin mx-auto grid size-14 place-items-center rounded-2xl text-ts-primary-ink">
              <AlertTriangle aria-hidden="true" size={26} />
            </div>
            <h1 className="mt-4 text-2xl font-bold text-ts-ink">{isChinese ? '请刷新 TemporalSync' : 'TemporalSync needs a refresh'}</h1>
            <p className="mt-2 text-sm leading-relaxed text-ts-body">
              {isChinese ? '页面加载失败，请刷新后重试。你的本地设置会保留。' : 'The page could not load. Please reload to try again. Your local settings are preserved.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="liquid-btn-primary mt-6 inline-flex items-center gap-2 px-5 text-sm font-semibold"
          >
            <RefreshCw size={16} />
            {isChinese ? '刷新页面' : 'Reload page'}
          </button>
        </div>
      </main>
    );
  }
}
