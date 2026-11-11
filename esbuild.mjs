import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'fs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

mkdirSync('dist', { recursive: true });
// VS Code's own icon font, so the dashboard uses the same icons as the rest of the editor
for (const f of ['codicon.css', 'codicon.ttf']) copyFileSync(`node_modules/@vscode/codicons/dist/${f}`, `dist/${f}`);
// The three stylesheets become one file; in production it is minified like the scripts.
const copyCss = {
  name: 'copy-css',
  setup(build) {
    build.onEnd(async () => {
      const css = ['webview/style.css', 'webview/deck.css', 'webview/native.css'].map((f) => readFileSync(f, 'utf8')).join('\n');
      const out = production ? (await esbuild.transform(css, { loader: 'css', minify: true })).code : css;
      writeFileSync('dist/webview.css', out);
    });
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
  // the custom-widget validator agents run from a terminal (node dist/widget-validate.js <file>)
  esbuild.context({
    ...common,
    entryPoints: ['src/widgets/cli.ts'],
    outfile: 'dist/widget-validate.js',
    platform: 'node',
    format: 'cjs',
    target: 'node18',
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
