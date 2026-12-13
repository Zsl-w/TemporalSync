import { Mail } from 'lucide-react';

export const SiteFooter = ({ compact = false }: { compact?: boolean }) => (
  <footer
    className={`relative z-10 mx-auto mt-auto w-full px-5 sm:px-6 ${
      compact ? 'max-w-[920px]' : 'max-w-[1240px] md:px-10'
    }`}
  >
    <div className="liquid-glass-thin flex flex-wrap items-center justify-center gap-2 rounded-2xl px-6 py-3.5 sm:justify-between">
      <div className="flex flex-wrap items-center justify-center gap-x-4 text-xs text-ts-muted">
        <span>&copy; {new Date().getFullYear()} TemporalSync</span>
        <a
          href="https://beian.miit.gov.cn/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center rounded-sm hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
        >
          渝ICP备2026010591号-1
        </a>
        <a
          href="https://beian.mps.gov.cn/#/query/webSearch?code=50010602505214"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-1 rounded-sm hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
        >
          <img
            src="/assets/备案图标.png"
            alt="MPS filing badge"
            width={16}
            height={16}
            className="h-4 w-4 object-contain"
          />
          <span>渝公网安备50010602505214号</span>
        </a>
      </div>
      <div className="flex items-center gap-2">
        <a
          href="https://github.com/Zsl-w"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="GitHub"
          className="liquid-btn grid min-h-10 w-10 place-items-center rounded-full text-ts-muted hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
          </svg>
        </a>
        <a
          href="mailto:wjunli1007@qq.com"
          aria-label="Email"
          className="liquid-btn grid min-h-10 w-10 place-items-center rounded-full text-ts-muted hover:text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
        >
          <Mail size={16} />
        </a>
      </div>
    </div>
  </footer>
);
