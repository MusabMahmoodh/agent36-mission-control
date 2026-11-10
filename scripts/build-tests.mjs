// Bundles unit tests (test/unit/*.test.ts) for Node's built-in test runner, with `vscode` stubbed out.
import * as esbuild from 'esbuild';
import { readdirSync, rmSync } from 'fs';

rmSync('out-test', { recursive: true, force: true });
const entryPoints = readdirSync('test/unit')
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => `test/unit/${f}`);

await esbuild.build({
  entryPoints,
  outdir: 'out-test',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  sourcemap: 'inline',
  alias: { vscode: './test/unit/vscode-stub.ts' },
  logLevel: 'warning',
});
