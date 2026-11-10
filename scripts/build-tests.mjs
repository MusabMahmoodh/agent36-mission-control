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

// `--run`: execute the bundled tests (explicit file list: globbing in `node --test` needs Node 21+).
if (process.argv.includes('--run')) {
  const { spawnSync } = await import('child_process');
  const files = readdirSync('out-test').filter((f) => f.endsWith('.test.js')).map((f) => `out-test/${f}`);
  const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
