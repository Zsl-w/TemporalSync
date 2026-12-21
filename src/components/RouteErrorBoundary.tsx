import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface RouteErrorBoundaryProps {
  children: ReactNode;
}

interface RouteErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

function isChunkLoadError(error: Error): boolean {
  return error.name === 'ChunkLoadError'
    || /loading chunk|dynamically imported module|failed to fetch dynamically imported module|importing a module script failed/i.test(error.message);
}

export class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  state: RouteErrorBoundaryState = { hasError: false, isChunkError: false };

  static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
    return { hasError: true, isChunkError: isChunkLoadError(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Route render failed:', error, info);
  }

  private handleRetry = (): void => {
    if (this.state.isChunkError) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, isChunkError: false });
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="flex flex-1 items-center justify-center px-6 py-16 text-center">
        <div className="liquid-glass-thick w-full max-w-md rounded-3xl p-8 sm:p-10">
          <div role="alert">
            <div className="liquid-glass-thin mx-auto grid size-14 place-items-center rounded-2xl text-ts-primary-ink">
              <AlertTriangle aria-hidden="true" size={26} />
            </div>
            <h1 className="mt-4 text-2xl font-bold text-ts-ink">
              This page could not load
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ts-body">
              Try again or reload the page.
            </p>
          </div>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="liquid-btn-primary px-5 text-sm font-semibold"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="liquid-btn px-5 text-sm font-semibold"
            >
              Reload page
            </button>
          </div>
        </div>
      </div>
    );
  }
}
