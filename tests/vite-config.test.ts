import assert from 'node:assert/strict';
import test from 'node:test';
import viteConfig from '../vite.config';

test('vite assetFileNames emits .mjs assets as .js for EdgeOne MIME compatibility', () => {
  const output = viteConfig.build?.rollupOptions?.output;
  assert.ok(output && !Array.isArray(output), 'expected single rollup output config');
  assert.equal(typeof output.assetFileNames, 'function');

  const assetFileNames = output.assetFileNames as (assetInfo: {
    names?: string[];
    name?: string;
    originalFileNames?: string[];
    type: 'asset';
    source: string | Uint8Array;
  }) => string;

  assert.equal(
    assetFileNames({ type: 'asset', source: '', names: ['pdf.worker.min.mjs'] }),
    'assets/pdf.worker.min-[hash].js',
  );
  assert.equal(
    assetFileNames({ type: 'asset', source: '', name: 'pdf.worker.min.mjs' }),
    'assets/pdf.worker.min-[hash].js',
  );
  assert.equal(
    assetFileNames({ type: 'asset', source: '', names: ['style.css'] }),
    'assets/[name]-[hash][extname]',
  );
  assert.equal(
    assetFileNames({ type: 'asset', source: '', names: ['avatar.png'] }),
    'assets/[name]-[hash][extname]',
  );
});
