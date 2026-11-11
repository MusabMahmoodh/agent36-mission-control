import * as esbuild from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

mkdirSync('dist', { recursive: true });
const copyCss = {
  name: 'copy-css',
  setup(build) {
    build.onEnd(() => writeFileSync('dist/webview.css', ['webview/style.css', 'webview/deck.css'].map((f) => readFileSync(f, 'utf8')).join('\n')));
  },
};

const common = { bundle: true, minify: production, sourcemap: !production, logLevel: 'info' };

const ctxs = await Promise.all([
  esbuild.context({
    ...common,
    entryPoints: ['src/extension.ts'],
    outfile: 'dist/extension.js',
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    external: ['vscode'],
  }),
  esbuild.context({
    ...common,
    entryPoints: ['webview/main.ts'],
    outfile: 'dist/webview.js',
    platform: 'browser',
    format: 'iife',
    target: 'es2020',
    plugins: [copyCss],
  }),
]);

if (watch) {
  await Promise.all(ctxs.map((c) => c.watch()));
} else {
  await Promise.all(ctxs.map((c) => c.rebuild()));
  await Promise.all(ctxs.map((c) => c.dispose()));
}
