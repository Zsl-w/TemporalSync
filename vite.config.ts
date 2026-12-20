import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

// npm run dev starts Express, which owns the local /api routes.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        experimentalMinChunkSize: 10_000,
        assetFileNames(assetInfo) {
          const rawName = assetInfo.names?.[0] ?? assetInfo.name ?? '';
          if (rawName.endsWith('.mjs')) {
            const baseName = path.basename(rawName, '.mjs');
            return `assets/${baseName}-[hash].js`;
          }
          return 'assets/[name]-[hash][extname]';
        },
        manualChunks(id: string) {
          if (/\/node_modules\/(?:react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) {
            return 'vendor-react';
          }
          if (/\/node_modules\/(?:motion|motion-dom|motion-utils|framer-motion)\//.test(id)) {
            return 'vendor-motion';
          }
          if (/\/node_modules\/lucide-react\//.test(id)) {
            return 'vendor-icons';
          }
          if (/\/node_modules\/(?:marked|dompurify)\//.test(id) || /\/src\/lib\/markdown\.ts$/.test(id)) {
            return 'vendor-markdown';
          }
          if (/\/node_modules\/pdfjs-dist\//.test(id)) {
            return 'vendor-pdf';
          }
        },
      },
    },
  },
  resolve: { alias: { '@': path.resolve(import.meta.dirname, '.') } },
  server: {
    hmr: process.env.DISABLE_HMR !== 'true',
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
});
