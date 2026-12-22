import { ArrowLeft, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';

export const NotFound = () => {
  return (
    <section className="flex flex-1 items-center justify-center bg-transparent px-6 py-12 text-center">
      <div className="liquid-glass-thick w-full max-w-xl rounded-3xl p-8 sm:p-12">
        <p className="liquid-glass-thin inline-flex rounded-full px-3 py-1.5 text-xs font-semibold text-ts-body">404</p>
        <h1 className="mt-5 text-3xl sm:text-4xl font-semibold tracking-tight text-ts-ink">
          Page not found
        </h1>
        <div className="mt-8 flex flex-col sm:flex-row justify-center gap-3">
          <Link to="/" className="liquid-btn-primary inline-flex items-center justify-center gap-2 px-5 text-sm font-semibold">
            <ArrowLeft size={16} />
            Back home
          </Link>
          <Link to="/work" className="liquid-btn inline-flex items-center justify-center gap-2 px-5 text-sm font-semibold">
            <Wrench size={16} />
            Open tools
          </Link>
        </div>
      </div>
    </section>
  );
};
