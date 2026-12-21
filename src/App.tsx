import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, matchPath, useLocation } from 'react-router-dom';
import { LiquidBackground } from './components/LiquidBackground';
import { Navbar } from './components/Navbar';
import { SettingsProvider } from './context/SettingsContext';
import { Loader2 } from 'lucide-react';
import { LazyMotion, MotionConfig, domAnimation } from 'motion/react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { AcademicHome } from './pages/AcademicHome';

const HotTopics = lazy(() => import('./pages/HotTopics').then(m => ({ default: m.HotTopics })));
const StudyRoom = lazy(() => import('./pages/StudyRoom').then(m => ({ default: m.StudyRoom })));
const Blog = lazy(() => import('./pages/Blog').then(m => ({ default: m.Blog })));
const SettingsPage = lazy(() => import('./pages/Settings').then(m => ({ default: m.SettingsPage })));
const AdminPage = lazy(() => import('./pages/Admin').then(m => ({ default: m.AdminPage })));
const WeChatConverter = lazy(() => import('./pages/WeChatConverter').then(m => ({ default: m.WeChatConverter })));
const Md2Red = lazy(() => import('./pages/Md2Red').then(m => ({ default: m.Md2Red })));
const Lexora = lazy(() => import('./pages/Lexora').then(m => ({ default: m.Lexora })));
const LexoraExperience = lazy(() => import('./pages/Lexora/AppExperience').then(m => ({ default: m.LexoraExperience })));
const PaperReader = lazy(() => import('./pages/PaperReader').then(m => ({ default: m.PaperReader })));
const NotFound = lazy(() => import('./pages/NotFound').then(m => ({ default: m.NotFound })));

const LoadingFallback = () => (
  <div className="flex flex-1 items-center justify-center p-12">
    <div role="status" className="liquid-glass-thin inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm text-ts-body">
      <Loader2 aria-hidden="true" size={17} className="animate-spin text-ts-primary-ink" />
      Loading…
    </div>
  </div>
);

const blogMetadata = ['Blog · TemporalSync', 'Browse articles from the TemporalSync blog.'] as const;

const routeMetadata: Record<string, readonly [string, string]> = {
  '/': ['Junli Wang · TemporalSync', 'Personal academic homepage: research interests, publications, education, and open-source tools.'],
  '/blog': blogMetadata,
  '/blog/:id': ['Blog Article · TemporalSync', 'Read this article on the TemporalSync blog.'],
  '/hot': ['AI Feed · TemporalSync', 'Browse recent AI news and trending topics.'],
  '/work': ['Tools · TemporalSync', 'Find writing, reading, and publishing tools from TemporalSync.'],
  '/settings': ['Settings · TemporalSync', 'Manage your appearance and display preferences in TemporalSync.'],
  '/admin': ['Dashboard · TemporalSync', 'Open the TemporalSync blog administration dashboard.'],
  '/shiyun-wechat-md': ['WeChat Post Formatter · TemporalSync', 'Format Markdown for WeChat public account posts.'],
  '/md2red': ['Xiaohongshu Card Formatter · TemporalSync', 'Turn Markdown into cards for Xiaohongshu.'],
  '/lexora': ['Lexora · Contextual Term Explanations', 'Understand professional terms in context.'],
  '/lexora/app': ['Lexora Concept Hub · TemporalSync', 'Look up concepts, explore their relationships, and ask an AI tutor.'],
  '/reader': ['Paper Reader · TemporalSync', 'Read academic PDFs with bilingual translation, AI guide, mind map, highlights, and BibTeX export.'],
  '*': ['Page Not Found · TemporalSync', 'The requested TemporalSync page could not be found.'],
};

function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}

const AppContent = () => {
  const location = useLocation();

  useEffect(() => {
    const route = Object.keys(routeMetadata).find((pattern) => matchPath(pattern, location.pathname)) ?? '*';
    const [title, description] = routeMetadata[route];
    if (route !== '/blog/:id') {
      document.title = title;
    }

    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    meta.content = description;

    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (route === '/reader' || route === '/admin') {
      if (!robots) {
        robots = document.createElement('meta');
        robots.name = 'robots';
        document.head.appendChild(robots);
      }
      robots.content = 'noindex, nofollow';
    } else if (robots) {
      robots.remove();
    }
  }, [location.pathname]);

  return (
    <div className="min-h-screen relative flex flex-col font-sans selection:bg-ts-primary selection:text-white bg-transparent isolate">
      <LiquidBackground />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-60 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-xl focus:bg-ts-ink focus:px-4 focus:text-ts-canvas focus-visible:ring-2 focus-visible:ring-ts-primary"
      >
        Skip to main content
      </a>
      <ScrollToTop />
      <Navbar />

      <main id="main-content" tabIndex={-1} className="flex-1 w-full mx-auto relative z-10 flex flex-col">
        <RouteErrorBoundary key={location.pathname}>
          <Suspense fallback={<LoadingFallback />}>
            <Routes location={location}>
              <Route path="/" element={<AcademicHome />} />
              <Route path="/hot" element={<HotTopics />} />
              <Route path="/work" element={<StudyRoom />} />
              <Route path="/blog" element={<Blog />} />
              <Route path="/blog/:id" element={<Blog />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="/shiyun-wechat-md" element={<WeChatConverter />} />
              <Route path="/md2red" element={<Md2Red />} />
              <Route path="/lexora" element={<Lexora />} />
              <Route path="/lexora/app" element={<LexoraExperience />} />
              <Route path="/reader" element={<PaperReader />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </main>
    </div>
  );
};

export default function App() {
  return (
    <Router>
      <SettingsProvider>
        <LazyMotion features={domAnimation} strict>
          <MotionConfig reducedMotion="user">
            <AppErrorBoundary>
              <AppContent />
            </AppErrorBoundary>
          </MotionConfig>
        </LazyMotion>
      </SettingsProvider>
    </Router>
  );
}
