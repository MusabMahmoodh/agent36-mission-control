import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseSpec, WIDGET_FILE_RE } from '../shared/widgets';
import { findClaudeBin, runSource } from './sources';

/**
 * Command-line validator for custom widgets, so an agent can check its work without VS Code:
 *   node dist/widget-validate.js <id>.widget.json [--run] [--agent]
 * Exit 0 = valid (and, with --run, the source returned data that matches the view).
 * Secrets for --run come from the environment: AGENT36_SECRET_<NAME> (dashes become underscores).
 */

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('usage: widget-validate <id>.widget.json [--run] [--agent]');
  process.exit(2);
}
const abs = path.resolve(file);
const m = path.basename(abs).match(WIDGET_FILE_RE);
if (!m) {
  console.error(`✗ the file must be named <id>.widget.json with an id of a-z, 0-9 and "-" (got ${path.basename(abs)})`);
  process.exit(1);
}
let text = '';
try {
  text = fs.readFileSync(abs, 'utf8');
} catch (e) {
  console.error(`✗ cannot read ${abs}: ${(e as Error).message}`);
  process.exit(1);
}
const r = parseSpec(text, m[1]);
if (!r.ok) {
  console.error(`✗ ${path.basename(abs)}: ${r.error}`);
  process.exit(1);
}
const spec = r.value;
console.log(`✓ ${path.basename(abs)}: valid spec (${spec.view} view, ${spec.source.type} source)`);

if (!args.includes('--run')) process.exit(0);

const dir = path.dirname(abs);
const home = os.homedir();
const scope: 'project' | 'user' = dir.startsWith(path.join(home, '.agent36')) ? 'user' : 'project';
const root = scope === 'project' && /[\\/]\.mission-control[\\/]widgets$/.test(dir) ? path.resolve(dir, '..', '..') : scope === 'project' ? process.cwd() : undefined;
if (spec.source.type === 'agent' && !args.includes('--agent')) {
  console.log('· agent source not run (add --agent to run Claude Code once; it uses your usage)');
  process.exit(0);
}
void runSource(spec, {
  root,
  widgetDir: dir,
  scope,
  trusted: true,
  getSecret: async (name) => process.env[`AGENT36_SECRET_${name.toUpperCase().replace(/-/g, '_')}`],
  claudeBin: findClaudeBin(),
  allowAgent: true,
}).then((o) => {
  if (!o.ok) {
    console.error(`✗ source: ${o.error}${o.needsSecrets ? ` (set AGENT36_SECRET_${o.needsSecrets[0].toUpperCase().replace(/-/g, '_')} to test here; the dashboard asks the user for it)` : ''}`);
    process.exit(1);
  }
  console.log(`✓ source returned valid "${o.data.kind}" data in ${o.ms} ms:`);
  console.log(JSON.stringify(o.data, null, 2).slice(0, 4000));
  process.exit(o.data.kind === 'error' ? 1 : 0);
});
