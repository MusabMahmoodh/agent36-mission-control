// Renders the real webview bundle with mock data and screenshots it with a headless Chromium.
//   npm run preview            → preview/*.png, preview/*.gif and preview/index.html (gitignored)
// Env: PREVIEW_BROWSER=/path/to/chrome-or-edge, PREVIEW_NO_GIF=1 to skip the animated captures, PREVIEW_ONLY=<prefix> for a subset.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { vscodeVars } from './vscode-vars.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'preview');
const PAGES = path.join(OUT, 'pages');
fs.mkdirSync(PAGES, { recursive: true });
const js = fs.readFileSync(path.join(ROOT, 'dist/webview.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'dist/webview.css'), 'utf8');
const MOCK_HOT = [
  ['src/billing/plan.ts', 1240, 38, 2210, 3, 0.62], ['src/api/index.ts', 860, 31, 1420, 4, 0.2], ['src/billing/meter.ts', 410, 27, 980, 2, 0.81], ['src/ui/Pricing.tsx', 690, 22, 760, 3, 0.1],
  ['src/auth/session.ts', 320, 19, 540, 1, 0.0], ['src/shared/money.ts', 140, 18, 300, 2, 0.4], ['packages/sdk/src/client.ts', 1580, 9, 410, 2, 0.0], ['test/billing.test.ts', 520, 14, 690, 3, 0.7],
].map(([path, lines, commits, churn, authors, agentShare], i) => ({ path, lines, commits, churn, authors, agentShare, last: Date.now() - (i + 1) * 5 * 3600_000, score: Math.round(100 - i * 11) }));
const MOCK_INS = { files: 1284, lines: 186420, languages: [['TypeScript', 412, 121300], ['JavaScript', 64, 18200], ['Markdown', 88, 14900], ['CSS', 41, 9100], ['JSON', 120, 8800], ['Shell', 12, 900]].map(([name, files, lines]) => ({ name, files, lines })),
  health: { ok: 431, warn: 58, bad: 17 }, thresholds: { warn: 400, bad: 1000 }, largest: [['packages/sdk/src/client.ts', 1580], ['src/billing/plan.ts', 1240], ['src/api/index.ts', 860], ['src/ui/Pricing.tsx', 690], ['test/billing.test.ts', 520]].map(([path, lines]) => ({ path, lines })),
  todo: 63, todoFiles: [['src/billing/plan.ts', 9], ['src/api/index.ts', 6], ['src/ui/Pricing.tsx', 4]].map(([path, count]) => ({ path, count })), tests: { files: 96, lines: 30400, ratio: 0.163 },
  commits90: 412, agentShare: 0.38, agentFiles: [['src/billing/meter.ts', 22], ['src/billing/plan.ts', 19], ['test/billing.test.ts', 10]].map(([path, commits]) => ({ path, commits })), activeFiles: 233 };
const MOCK_DISK = { total: 2.93e9, trackedFiles: 1284, took: 3400, capped: false,
  groups: [
    { name: 'Dependencies', bytes: 1.62e9, count: 3, items: [{ path: 'node_modules', bytes: 1.21e9, dir: true }, { path: '.venv', bytes: 3.8e8, dir: true }, { path: 'packages/sdk/node_modules', bytes: 3.1e7, dir: true }] },
    { name: 'Build output', bytes: 9.1e8, count: 3, items: [{ path: '.next', bytes: 6.4e8, dir: true }, { path: 'dist', bytes: 2.2e8, dir: true }, { path: 'coverage', bytes: 5e7, dir: true }] },
    { name: 'Caches', bytes: 3.7e8, count: 4, items: [{ path: '.turbo', bytes: 2.9e8, dir: true }, { path: '.pytest_cache', bytes: 4e7, dir: true }, { path: 'src/__pycache__', bytes: 3e7, dir: true }, { path: '.eslintcache', bytes: 1e7, dir: false }] },
    { name: 'Logs & data', bytes: 3.2e7, count: 2, items: [{ path: 'logs', bytes: 3e7, dir: true }, { path: 'dev.sqlite3', bytes: 2e6, dir: false }] },
    { name: 'Secrets & env', bytes: 4e3, count: 1, items: [{ path: '.env.local', bytes: 4e3, dir: false }] },
  ],
  inside: [{ parent: 'node_modules', count: 1184, items: [['next', 1.4e8], ['@swc/core-linux-x64-gnu', 1.2e8], ['typescript', 6.6e7], ['@img/sharp-linux-x64', 3.3e7], ['esbuild', 1e7], ['stripe', 9e6]].map(([name, bytes]) => ({ name, path: 'node_modules/' + name, bytes })) }],
  declared: [{ file: 'package.json', ecosystem: 'npm', deps: 34, dev: 41 }, { file: 'packages/sdk/package.json', ecosystem: 'npm', deps: 3, dev: 6 }, { file: 'services/ml/pyproject.toml', ecosystem: 'Python', deps: 18, dev: 7 }] };
const codicons = fs.readFileSync(path.join(ROOT, 'dist/codicon.css'), 'utf8').replace(/url\("\.\/codicon\.ttf[^"]*"\)/, `url("${pathToFileURL(path.join(ROOT, 'dist/codicon.ttf')).href}")`);

const browser = [
  process.env.PREVIEW_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((p) => p && fs.existsSync(p));
if (!browser) {
  console.error('No Chrome/Edge found — set PREVIEW_BROWSER.');
  process.exit(1);
}
const ffmpeg = ['ffmpeg', 'C:/ffmpeg/bin/ffmpeg.exe'].find((b) => spawnSync(b, ['-version']).status === 0);

// ───────────────────────────────────────────── mock workspace
const now = Date.now();
const iso = (m) => new Date(now - m * 60000).toISOString();
const FILES = [
  'README.md', 'package.json', 'tsconfig.json', '.github/workflows/ci.yml', 'infra/main.tf', 'infra/vercel.json',
  'src/index.ts', 'src/app.tsx', 'src/routes.ts',
  'src/api/usage.ts', 'src/api/checkout.ts', 'src/api/auth.ts', 'src/api/webhooks.ts', 'src/api/index.ts',
  'src/billing/meter.ts', 'src/billing/plan.ts', 'src/billing/invoice.ts', 'src/billing/index.ts', 'src/billing/stripe/client.ts', 'src/billing/stripe/webhook.ts', 'src/billing/stripe/prices.ts',
  'src/auth/session.ts', 'src/auth/oauth.ts', 'src/auth/guard.ts',
  'src/ui/Button.tsx', 'src/ui/Card.tsx', 'src/ui/Pricing.tsx', 'src/ui/Usage.tsx', 'src/ui/theme.css', 'src/ui/icons/logo.svg',
  'src/shared/types.ts', 'src/shared/money.ts', 'src/shared/log.ts',
  'packages/sdk/src/client.ts', 'packages/sdk/src/index.ts', 'packages/sdk/package.json', 'packages/sdk/README.md',
  'test/billing.test.ts', 'test/api.test.ts', 'test/auth.test.ts',
];
const dirsOf = new Map();
for (const f of FILES) {
  const parts = f.split('/');
  parts.pop();
  for (let i = 1; i <= parts.length; i++) {
    const d = parts.slice(0, i).join('/');
    dirsOf.set(d, (dirsOf.get(d) ?? 0) + 1);
  }
}
const dirs = [...dirsOf].map(([p, files]) => ({ path: p, files, lines: files * 140, module: p.split('/').slice(0, 2).join('/') }));
const nodes = ['src/billing', 'src/api', 'src/ui', 'src/auth', 'src/shared', 'packages/sdk', 'test', 'infra'].map((id) => ({ id, label: id, files: dirsOf.get(id) ?? 3, lines: 900, hot: id === 'src/billing' ? 4 : 0, agent: id === 'src/billing', lang: 'ts' }));
const edges = 'src/api>src/billing src/api>src/auth src/billing>src/shared src/ui>src/api src/ui>src/shared src/auth>src/shared packages/sdk>src/api test>src/api test>src/billing'
  .split(' ')
  .map((x) => ({ from: x.split('>')[0], to: x.split('>')[1], weight: 2 }));

const state = {
  workspace: 'acme-web', hasWorkspace: true, theme: 'vscode', snoozedUntil: 0, updatedAt: iso(0), agentMode: false, triedAgentMode: true, claudeInstalled: true, nextBreakIn: 23, breakEvery: 50, breakMinutes: 5,
  todos: [{ id: 't1', text: 'Review PR #142 after CI is green', done: false }, { id: 't2', text: 'Test the agent workflow on staging', done: false }, { id: 't3', text: 'Update Netlify config', done: true }],
  system: { host: 'devbox', platform: 'WSL · x64', cores: 16, cpu: 37, cpuHist: [12, 18, 25, 22, 40, 55, 48, 33, 29, 41, 62, 58, 44, 37, 30, 35, 42, 39, 37, 37], memUsed: 13.4e9, memTotal: 31.2e9, memPct: 43, memHist: [38, 39, 40, 40, 41, 41, 42, 42, 43, 43, 43, 44, 43, 43, 43, 43, 42, 43, 43, 43], load: [2.1, 1.8, 1.5], uptime: 3 * 86400 + 4 * 3600, disk: { free: 412e9, total: 1007e9 }, hostDisk: { drive: 'D', free: 1.2e9, total: 296.9e9, vhdxBytes: 289.6e9, vhdxPath: 'D:\WSL\Ubuntu\ext4.vhdx' }, extMB: 142,
    procs: [{ pid: 1595307, name: 'claude', memMB: 262, cpu: 8, upSecs: 5400, session: 'Usage-based billing' }, { pid: 1594731, name: 'claude', memMB: 257, cpu: 2, upSecs: 3100, session: 'Flaky auth tests' }, { pid: 1601200, name: 'claude', memMB: 198, cpu: 0, upSecs: 1200, session: 'Docs refresh' }] },
  mcp: { configured: 3, active: 2, servers: [
    { name: 'github', scope: 'user', transport: 'http', target: 'https://api.githubcopilot.com/mcp/', envKeys: [], headerKeys: ['Authorization'], calls: 48, lastUsed: Date.now() - 2 * 60000, active: true, tools: ['get_pull_request ×18', 'list_workflow_runs ×12', 'create_issue ×4'] },
    { name: 'plugin_figma_figma', scope: 'plugin', transport: '—', target: '', envKeys: [], headerKeys: [], calls: 9, lastUsed: Date.now() - 5 * 60000, active: true, tools: ['get_design_context ×6', 'get_screenshot ×3'] },
    { name: 'postgres', scope: 'project', transport: 'stdio', target: 'npx -y @modelcontextprotocol/server-postgres postgresql://localhost/acme', envKeys: ['PGPASSWORD'], headerKeys: [], calls: 3, lastUsed: Date.now() - 26 * 3600000, active: false, tools: ['query ×3'] },
    { name: 'sentry', scope: 'local', transport: 'sse', target: 'https://mcp.sentry.dev/sse', envKeys: [], headerKeys: [], calls: 0, active: false, tools: [] },
  ] },
  usage: { plan: { fetchedAt: Date.now() - 4 * 60000, limits: [{ label: 'Session (5hr)', percent: 14, resetsAt: Date.now() + 81 * 60000 }, { label: 'Weekly (7 day)', percent: 4, resetsAt: Date.now() + 6.3 * 86400000 }, { label: 'Weekly Fable', percent: 0, resetsAt: Date.now() + 6.3 * 86400000 }] }, available: true, session: 789_000, week: 23_600_000, daily: [2.1e6, 4.4e6, 1.2e6, 0.3e6, 5.8e6, 6.1e6, 3.7e6], messages: 3407 },
  layout: ['inbox', 'agents', 'prs', 'deploys', 'code'],
  inbox: [
    { id: 'ci:1', ts: iso(1), severity: 'error', source: 'ci', title: 'CI failing on #142 feat: usage-based billing', detail: 'test (ubuntu) failed · ⎇ claude/billing · @claude[bot]', read: false, actions: [{ label: 'Fix with agent', kind: 'fix', primary: true }, { label: 'Open PR', kind: 'url' }] },
    { id: 'agent:s2', ts: iso(3), severity: 'warn', source: 'agent', title: 'Docs refresh needs you', detail: 'Claude needs your permission to use Bash', read: false, actions: [{ label: 'Open session', kind: 'command', primary: true }] },
    { id: 'deploy:v:d1', ts: iso(42), severity: 'success', source: 'deploy', title: 'Live in production — Vercel · web', detail: 'a1b2c3d · merge #140 — faster checkout', read: true, actions: [{ label: 'Open site', kind: 'url', primary: true }] },
    { id: 'review:2', ts: iso(80), severity: 'success', source: 'review', title: '#141 approved — ready to merge', detail: 'fix: login redirect loop', read: true, actions: [{ label: 'Open PR', kind: 'url' }] },
  ],
  git: { provider: 'github', connected: true, needsAuth: false, repo: 'acme/web', repoUrl: 'https://github.com/acme/web', branch: 'main', loading: false, upstream: 'origin/main', ahead: 2, behind: 1, stashes: 1,
    commits: [{ hash: 'a1b2c3d', subject: 'merge #140 — faster checkout', author: 'maya', ts: iso(42) }, { hash: '9f8e7d6', subject: 'billing: meter events behind a flag', author: 'claude', ts: iso(95) }, { hash: '5c4b3a2', subject: 'fix: login redirect loop', author: 'maya', ts: iso(200) }, { hash: '1a2b3c4', subject: 'chore: bump vitest', author: 'copilot', ts: iso(600) }], prs: [
    { id: '1', number: 142, title: 'feat: usage-based billing', author: 'claude[bot]', isBot: true, url: 'https://x', branch: 'claude/billing', draft: false, ci: 'fail', ciSummary: '1 failing / 5', reviews: 'no reviews', reviewState: 'none', updatedAt: iso(2) },
    { id: '2', number: 141, title: 'fix: login redirect loop', author: 'maya', isBot: false, url: 'https://x', branch: 'fix/login', draft: false, ci: 'ok', ciSummary: '5 passed', reviews: '1 approved', reviewState: 'approved', updatedAt: iso(80) },
    { id: '3', number: 139, title: 'chore: upgrade to Node 22', author: 'copilot-swe-agent', isBot: true, url: 'https://x', branch: 'copilot/node22', draft: true, ci: 'ok', ciSummary: '5 passed', reviews: '2 requested', reviewState: 'pending', updatedAt: iso(190) },
  ] },
  deploys: [{ key: 'v', provider: 'vercel', label: 'Vercel · web', connected: true, consoleUrl: 'https://vercel.com', deployments: [
    { id: 'd1', project: 'web', env: 'production', isProduction: true, status: 'ok', statusText: 'ready', createdAt: iso(42), commit: 'a1b2c3d', message: 'merge #140 — faster checkout', url: 'https://x' },
    { id: 'd0', project: 'web', env: 'preview', isProduction: false, status: 'ok', statusText: 'ready', createdAt: iso(90), message: 'fix/login' }] }],
  agents: {
    sessions: [
      { id: 's1', source: 'claude-code', title: 'Usage-based billing', status: 'working', lastActivity: iso(0), startedAt: iso(30), turnAt: iso(4.5),
        spark: [0, 1, 2, 1, 3, 4, 2, 5, 6, 4, 3, 5, 7, 6, 4, 6, 8, 7, 5, 6],
        todos: [{ content: 'Load project context', status: 'completed' }, { content: 'Analyse the billing module', status: 'completed' }, { content: 'Add Stripe meter events', status: 'in_progress', activeForm: 'Adding Stripe meter events' }, { content: 'Run the billing tests', status: 'pending' }, { content: 'Open a pull request', status: 'pending' }], lastPrompt: 'Move billing to usage-based pricing with Stripe meters, keep the old plans working', model: 'claude-opus-5-5', branch: 'claude/billing', filesTouched: ['src/billing/meter.ts', 'src/billing/plan.ts', 'src/billing/stripe/webhook.ts'], toolCount: 31, live: true,
        events: [{ ts: iso(0), tool: 'Edit', target: 'src/billing/meter.ts', kind: 'edit' }, { ts: iso(0.5), tool: 'Bash', target: 'npm test -- billing', kind: 'run' }, { ts: iso(1), tool: 'Read', target: 'src/api/usage.ts', kind: 'read' }, { ts: iso(2), tool: 'TodoWrite', target: '', kind: 'task' }] },
      { id: 's3', source: 'claude-code', title: 'Flaky auth tests', status: 'working', alive: true, pid: 1594731, bgTasks: 1, statusNote: 'Waiting on Monitor: kit A rig build · STEP vendor-wasm-libc rc=0', lastActivity: iso(0), startedAt: iso(12), turnAt: iso(2), lastPrompt: 'Find out why test/auth.test.ts fails 1 in 5 runs on CI and fix it', model: 'claude-sonnet-5-5', branch: 'claude/auth-flake', filesTouched: ['test/auth.test.ts'], toolCount: 14, live: true,
        spark: [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 2, 4, 3, 2, 5, 4, 3, 6, 4],
        events: [{ ts: iso(0.2), tool: 'Bash', target: 'npx vitest run test/auth.test.ts --repeat 20', kind: 'run' }, { ts: iso(1), tool: 'Grep', target: 'setTimeout|Date.now', kind: 'search' }, { ts: iso(1.5), tool: 'Read', target: 'src/auth/session.ts', kind: 'read' }] },
      { id: 's2', source: 'claude-code', title: 'Docs refresh', status: 'waiting', statusNote: 'Claude needs your permission to use Bash', lastActivity: iso(3), startedAt: iso(20), spark: [0, 0, 1, 0, 2, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], lastPrompt: 'Update the README for the new billing flow', filesTouched: ['README.md'], toolCount: 4, live: true, events: [{ ts: iso(3), tool: 'Read', target: 'README.md', kind: 'read' }] },
    ],
    tools: [{ id: 'anthropic.claude-code', name: 'Claude Code', installed: true, actions: [{ label: 'New session', command: 'x' }, { label: 'Terminal', command: 'x' }, { label: 'Worktree', command: 'x' }] }, { id: 'github.copilot-chat', name: 'GitHub Copilot', installed: true, actions: [{ label: 'Chat', command: 'x' }] }],
    terminals: [], worktrees: [{ path: 'a', name: 'acme-web', branch: 'main', isMain: true, added: 0, removed: 0, files: 0 }, { path: 'b', name: 'acme-web-billing', branch: 'claude/billing', isMain: false, added: 240, removed: 61, files: 6 }], worktreeTotal: 2, hooksInstalled: true, hooksLive: true,
  },
  files: [
    { path: 'src/billing/meter.ts', status: 'M', added: 42, removed: 8, events: 2, lastTouched: iso(0), byAgent: 'Usage-based billing' },
    { path: 'src/billing/plan.ts', status: 'M', added: 60, removed: 22, events: 2, lastTouched: iso(1), byAgent: 'Usage-based billing' },
    { path: 'src/billing/stripe/webhook.ts', status: '?', added: 0, removed: 0, events: 1, lastTouched: iso(0), byAgent: 'Usage-based billing' },
    { path: 'src/api/usage.ts', status: 'M', added: 18, removed: 4, events: 1, lastTouched: iso(4) },
    { path: 'README.md', status: 'M', added: 9, removed: 2, events: 1, lastTouched: iso(3), byAgent: 'Docs refresh' },
  ],
  arch: { building: false, builtAt: iso(1), fileCount: FILES.length, nodes, edges, dirs },
};

// ───────────────────────────────────────────── pages
const stub = (ui) => `
window.__APP=${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/preview-app.html')).href)};window.__INS=${JSON.stringify(MOCK_INS)};window.__HOT=${JSON.stringify(MOCK_HOT)};window.__DISK=${JSON.stringify(MOCK_DISK)};
window.__FILES=${JSON.stringify(FILES)};
window.__KEY=${JSON.stringify(`${state.arch.builtAt ?? ""}#${state.arch.linesAt ?? 0}`)};
function __list(m){
  if(m.q!==undefined){const q=m.q.toLowerCase();const mt=__FILES.filter(f=>f.toLowerCase().includes(q));return {type:'dir',key:__KEY,q:m.q,matches:mt,total:mt.length};}
  const d=m.path||'';const dirs=new Map();const files=[];
  for(const f of __FILES){if(d&&!f.startsWith(d+'/'))continue;const rest=d?f.slice(d.length+1):f;const i=rest.indexOf('/');if(i<0)files.push(rest);else{const n=rest.slice(0,i);dirs.set(n,(dirs.get(n)||0)+1);}}
  const L=(n)=>{let h=7;for(const c of n)h=(h*31+c.charCodeAt(0))|0;return 40+Math.abs(h)%1500;};const ds=[...dirs].sort((a,b)=>a[0].localeCompare(b[0]));const fs2=files.sort();
  return {type:'dir',key:__KEY,path:d,dirs:ds,dirLines:ds.map(([n,c])=>c*380+L(n)),files:fs2,fileLines:fs2.map((n)=>/\.(json|md)$/.test(n)?60:L(n)),more:0};
}
window.acquireVsCodeApi=()=>({postMessage(m){if(m&&m.type==='listDir')setTimeout(()=>window.postMessage(__list(m),'*'),0);if(m&&m.type==='previewScan')setTimeout(()=>window.postMessage({type:'previewScan',found:[{url:'http://localhost:5173',title:'Acme · Pricing'},{url:'http://localhost:6006',title:'Storybook'}]},'*'),60);if(m&&m.type==='previewUrl')setTimeout(()=>window.postMessage({type:'previewUrl',url:m.url,external:__APP},'*'),60);if(m&&m.type==='deployConnect')setTimeout(()=>window.postMessage(m.op==='save'?{type:'deployConnect',op:'save',provider:m.provider,ok:true,label:'Netlify · '+(m.projectLabel||'all sites')}:{type:'deployConnect',op:m.op,provider:m.provider,ok:true,scopes:[],repo:'acme-web',remote:'acme/web',projects:[{id:'s1',label:'acme-web',detail:'https://acme-web.netlify.app',repo:'acme/web'},{id:'s2',label:'acme-docs',detail:'https://docs.acme.dev',repo:'acme/docs'},{id:'s3',label:'old-landing',detail:'https://old-landing.netlify.app'}]},'*'),300);if(m&&m.type==='insights')setTimeout(()=>window.postMessage({type:'insights',report:__INS,hotspots:__HOT},'*'),80);if(m&&m.type==='templateContext')setTimeout(()=>window.postMessage({type:'templateContext',key:m.key,ctx:{branch:'claude/billing',repo:'acme/web',changedFiles:'M src/billing/meter.ts (+42 −8)\\nM src/billing/plan.ts (+60 −22)\\nU src/billing/stripe/webhook.ts',activeFile:'src/billing/meter.ts',selection:'export function meter(ev: UsageEvent) {\\n  return stripe.billing.meterEvents.create({ event_name: ev.name, payload: ev.payload });\\n}',failingPR:'#142 feat: usage-based billing (https://github.com/acme/web/pull/142)',failingCI:'1 failing / 5',date:new Date().toISOString().slice(0,10)}},'*'),120);if(m&&m.type==='widgets'&&m.op==='probe')setTimeout(()=>window.postMessage({type:'widgetProbe',key:m.key,results:m.urls.map(u=>({url:u,embed:u.includes('youtube')?u.replace('watch?v=','embed/'):u,ok:u.includes('youtube')||u.includes('staging'),reason:u.includes('discord')?'the site sends X-Frame-Options: DENY':undefined,app:u.includes('discord')?{id:'discord',name:'Discord',icon:'comment-discussion',advice:'Discord does not allow being shown inside other apps; a launcher opens it beside VS Code. Live data (tool-backed app): messages of a channel through a bot token.'}:u.includes('youtube')?{id:'youtube',name:'YouTube',icon:'play',advice:''}:undefined}))},'*'),500);if(m&&m.type==='disk')setTimeout(()=>window.postMessage({type:'disk',report:__DISK},'*'),120);},getState(){return ${JSON.stringify(ui)}},setState(){}});`;

function page(name, { mode = 'full', s = state, ui = { v4: true, view: 'files' }, after = '', width, look = 'dark' } = {}) {
  const html = `<!doctype html><html><head><meta charset=utf-8><style>${vscodeVars(look)}${codicons}${css}${width ? `html,body{width:${width}px;overflow:hidden}` : ''}</style></head>
<body data-mode="${mode}" class="vscode-${look}"><div id=app></div><script>${stub(ui)}</script><script>${js}</script>
<script>const __S=${JSON.stringify(s)};${after.includes('__BREAK') ? '' : "window.postMessage({type:'state',state:__S},'*');"}${after}</script></body></html>`;
  const file = path.join(PAGES, `${name}.html`);
  fs.writeFileSync(file, html);
  return file;
}

// Drive a headless browser over the DevTools protocol so animations run in real time
// (headless --virtual-time-budget fast-forwards JS but not compositor animations).
const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'a36-preview-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9300 + Math.floor(Math.random() * 500);
const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--remote-debugging-port=${PORT}`, `--user-data-dir=${tmpProfile}`, 'about:blank'], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 80 && !wsUrl; i++) {
  await sleep(250);
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
  } catch {}
}
if (!wsUrl) throw new Error('browser did not start');
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const waiting = new Map();
let onFrame = null;
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Page.screencastFrame') {
    ws.send(JSON.stringify({ id: ++seq, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
    onFrame?.(m.params);
  } else if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)(m.result);
    waiting.delete(m.id);
  }
};
const send = (method, params = {}) =>
  new Promise((r) => {
    const id = ++seq;
    waiting.set(id, r);
    ws.send(JSON.stringify({ id, method, params }));
  });
await send('Page.enable');

async function open(file, w, h) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'file:///' + file.replace(/\\/g, '/') });
}
async function grab(png) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  if (!r?.data) return false;
  fs.writeFileSync(png, Buffer.from(r.data, 'base64'));
  return true;
}

const made = [];
// PREVIEW_ONLY=22 renders only the captures whose name starts with that prefix (quick iteration on one feature)
const ONLY = process.env.PREVIEW_ONLY;
async function capture(name, title, desc, w, h, opts, ms = 900) {
  if (ONLY && !name.startsWith(ONLY)) return;
  await open(page(name, opts), w, h);
  await sleep(ms + (opts.after?.includes("__BREAK") ? BREAK_DELAY : 0));
  await grab(path.join(OUT, `${name}.png`));
  made.push({ file: `${name}.png`, title, desc });
  console.log('✓', name);
}

// break state is created at page load so the intro animation runs
// (the dashboard renders first; the break starts BREAK_DELAY ms later, like in real use)
const BREAK_DELAY = 700;
const startBreak = (fx, minutes = 5, agoMs = 0) =>
  `window.postMessage({type:'state',state:__S},'*');setTimeout(()=>{const __b={startedAt:Date.now()-${agoMs},until:Date.now()-${agoMs}+${minutes}*60000,minutes:${minutes},fx:'${fx}'};window.postMessage({type:'state',state:Object.assign({},__S,{breakTime:__b})},'*');},${BREAK_DELAY});/*__BREAK*/`;

await capture('01-dashboard', 'Dashboard · three columns', 'Left: sessions, PRs, deployments, notifications, todo. Center: the agents at work, KPIs, activity and the file tree. Right: the selected agent live, its plan and progress, and usage.', 1680, 1500, {}, 1400);
await capture('01b-dashboard-1440', 'Dashboard · 1440px', 'A typical laptop width.', 1440, 1500, {}, 1400);
await capture('02b-sessions-board', 'Sessions board (beside a Claude tab)', 'At 980px and under the dashboard becomes a board of sessions: who needs you first, who went quiet, this turn, plan progress, pace, files and diff size. No command bar, no other widgets; the HUD button brings it up at any width.', 900, 1000, {}, 1400);
await capture('02-agent-mode-width', 'Narrow / Agent Mode width', 'Below 1320px (e.g. Agent Mode): workflow on the left, agents and their work on the right.', 1000, 1900, {}, 1400);
await capture('02b-agent-run', 'Agent detail · running a command', 'Select another agent: its terminal animates the command it is running.', 1680, 1100, { ui: { v4: true, view: 'files', sel: 's3' } }, 2600);
await capture('02c-agent-waiting', 'Agent detail · needs you', 'An agent waiting for permission.', 1680, 1100, { ui: { v4: true, view: 'files', sel: 's2' } }, 1200);
await capture('02e-notifications', 'Notifications dropdown', 'The bell opens a dropdown with every notification, filters and one-click actions.', 1680, 900, { after: "setTimeout(()=>document.querySelector('[data-notif-pop]').click(),400);" }, 1200);
for (const [k, label] of [['usage', 'Claude usage'], ['sessions', 'Running sessions'], ['mcp', 'MCP servers']])
  await capture(`02f-pop-${k}`, `Popover · ${label}`, 'Click a tile in the Agents card for details.', 1680, 1000, { after: `setTimeout(()=>document.getElementById('t-${k}').click(),500);` }, 1200);
await capture('02g-git-prs', 'Git · pull requests view', 'The Git card switches between changes, commits and pull requests every 30 s, or pick one from the dropdown.', 1680, 900, { after: "setTimeout(()=>{const s=document.getElementById('git-view');s.value='prs';s.dispatchEvent(new Event('change',{bubbles:true}));},500);" }, 1200);
for (const [v, label, desc] of [['hot', 'Hotspots', 'Files that change most × are biggest (90 days): where review and refactoring pay off.'], ['insights', 'Insights', 'Languages, line health, largest files, TODO/FIXME, tests and how much agents change.'], ['disk', 'Disk', 'Ignored folders grouped by size: dependencies, build output, caches; the biggest packages; declared dependencies.']])
  await capture(`03c-${v}`, `Codebase · ${label}`, desc, 1680, 1000, { after: `setTimeout(()=>document.querySelector('[data-view="${v}"]')?.click(),700);` }, 1500);
await capture('15-daylight-agentmode', 'Daylight · Agent Mode width', 'Your setup: Daylight look, Agent Mode width.', 1100, 1000, { s: { ...state, theme: 'daylight', agentMode: true } }, 1400);
await capture('15b-daylight-usage', 'Daylight · usage popover', '', 1100, 1000, { s: { ...state, theme: 'daylight', agentMode: true }, after: "setTimeout(()=>document.getElementById('t-usage').click(),600);" }, 1400);
await capture('15c-daylight-sessions', 'Daylight · running sessions', '', 1100, 1000, { s: { ...state, theme: 'daylight', agentMode: true }, after: "setTimeout(()=>document.getElementById('t-sessions').click(),600);" }, 1400);
await capture('16-preview-mode', 'Preview mode', 'The app (your dev server, detected automatically) takes the screen; agents shrink to a rail of small robots, icons and numbers. It reloads after agents edit files.', 1680, 1000, { ui: { v4: true, view: 'files', pv: true } }, 1600);
await capture('16b-preview-mobile', 'Preview mode · mobile width', '', 1680, 1000, { ui: { v4: true, view: 'files', pv: true, pvDev: 'mobile' } }, 1600);
await capture('17-layout-edit', 'Customize layout', 'Drag widgets by their bar between columns, hide or show them; the layout is saved.', 1680, 1100, { after: "setTimeout(()=>document.querySelector('[data-layout-edit=\"1\"]').click(),600);setTimeout(()=>document.querySelector('[data-w-toggle=\"d-todo\"]').click(),900);" }, 1500);
await capture('18-theme-switch', 'Theme switch (vscode → ember)', '', 1400, 900, { after: "setTimeout(()=>window.postMessage({type:'patch',patch:{theme:'ember'}},'*'),700);setTimeout(()=>window.postMessage({type:'patch',patch:{theme:'vscode'}},'*'),1100);setTimeout(()=>{document.title='alive:'+Date.now()},1500);" }, 2200);
await capture('02h-session-search', 'Sessions · search', 'Typing filters the list; the caret stays where you type.', 1680, 900, { after: "setTimeout(()=>document.getElementById('t-sessions').click(),500);setTimeout(()=>{const q=document.getElementById('sess-q');q.focus();let i=0;const iv=setInterval(()=>{const c='fla'[i++];if(!c){clearInterval(iv);document.title=q.value+'|'+q.selectionStart;return;}const el=document.getElementById('sess-q');el.setRangeText(c,el.selectionStart,el.selectionEnd,'end');el.dispatchEvent(new Event('input',{bubbles:true}));},120);},900);" }, 1800);
await capture('02i-agents-menu', 'Agents menu', 'Open Claude Code, Copilot, Codex… beside the dashboard (the Claude side panel opens on the right).', 1680, 900, { after: "setTimeout(()=>document.getElementById('t-tools').click(),600);" }, 1200);
await capture('02j-agents-menu-narrow', 'Agents menu · Agent Mode width', '', 1000, 700, { after: "setTimeout(()=>document.getElementById('t-tools').click(),600);" }, 1200);
await capture('18-agent-done', 'Agent finished', 'A chime plays and the robot waves with the result.', 1680, 900, { after: "setTimeout(()=>{const s=JSON.parse(JSON.stringify(__S));s.agents.sessions=s.agents.sessions.map(x=>x.id==='s1'?Object.assign(x,{status:'idle',lastMessage:'Usage-based billing is live behind a flag: meter events, plan mapping and the Stripe webhook, with 42 new tests passing.'}):x);window.postMessage({type:'state',state:s},'*');},800);" }, 2200);
await capture('19-deploys-empty', 'Deployments · nothing yet', 'A repo with no CI runs and a netlify.toml: the card says why it is empty and offers Netlify.', 1680, 900, { s: { ...state, deploysLoaded: true, deploySuggest: { id: 'netlify', name: 'Netlify', file: 'netlify.toml' }, deploys: [{ key: 'gh', provider: 'github-actions', label: 'GitHub Actions', connected: true, consoleUrl: 'https://github.com/acme/web/actions', deployments: [] }] } }, 1200);
await capture('20a-connect-how', 'Connect Netlify · step 1', 'Reuse the CLI login or a saved token, or make a token.', 1680, 1000, { s: { ...state, deploysLoaded: true, deploySuggest: { id: 'netlify', name: 'Netlify', file: 'netlify.toml' }, deployAuth: { netlify: { saved: false, cli: true }, vercel: { saved: false, cli: false }, render: { saved: false, cli: false } }, deploys: [{ key: 'gh', provider: 'github-actions', label: 'GitHub Actions', connected: true, consoleUrl: 'https://github.com/acme/web/actions', deployments: [] }] }, after: "setTimeout(()=>document.querySelector('[data-connect=\"netlify\"]').click(),600);" }, 1300);
await capture('20b-connect-token', 'Connect Netlify · step 2', 'Exactly what to click on the token page, with a sketch; paste and verify.', 1680, 1000, { s: { ...state, deploysLoaded: true, deploySuggest: { id: 'netlify', name: 'Netlify', file: 'netlify.toml' }, deployAuth: { netlify: { saved: false, cli: true }, vercel: { saved: false, cli: false }, render: { saved: false, cli: false } }, deploys: [{ key: 'gh', provider: 'github-actions', label: 'GitHub Actions', connected: true, consoleUrl: 'https://github.com/acme/web/actions', deployments: [] }] }, after: "setTimeout(()=>document.querySelector('[data-connect=\"netlify\"]').click(),600);setTimeout(()=>document.querySelector('[data-cn=step][data-v=token]').click(),1000);" }, 1500);
await capture('20c-connect-site', 'Connect Netlify · step 3', 'Pick the site; the one built from this repo is suggested.', 1680, 1000, { s: { ...state, deploysLoaded: true, deploySuggest: { id: 'netlify', name: 'Netlify', file: 'netlify.toml' }, deployAuth: { netlify: { saved: false, cli: true }, vercel: { saved: false, cli: false }, render: { saved: false, cli: false } }, deploys: [{ key: 'gh', provider: 'github-actions', label: 'GitHub Actions', connected: true, consoleUrl: 'https://github.com/acme/web/actions', deployments: [] }] }, after: "setTimeout(()=>document.querySelector('[data-connect=\"netlify\"]').click(),600);setTimeout(()=>document.querySelector('[data-cn=use][data-v=cli]').click(),1000);" }, 1900);
const svcHist = (n, bad = -1) => Array.from({ length: n }, (_, i) => (i === bad ? -1 : 300 + ((i * 37) % 200)));
const svcState = { ...state, deploysLoaded: true, trusted: true, dbEnvs: [{ name: 'NEXT_PUBLIC_SUPABASE_URL', kind: 'Supabase', target: 'abcd1234.supabase.co', file: '.env.local' }, { name: 'EXPO_PUBLIC_SUPABASE_URL', kind: 'Supabase', target: 'wxyz5678.supabase.co', file: 'mobile/.env.local' }], services: [
  { id: '0:API server', index: 0, name: 'API server', config: { name: 'API server', deploy: { type: 'github-workflow', workflow: 'Deploy via PM2', branch: 'main' }, health: { url: 'https://api.acme.dev/health', expect: 200, contains: 'healthy' }, links: [{ label: 'Logs', url: 'https://logs.acme.dev' }] },
    health: { state: 'up', code: 200, ms: 412, checkedAt: Date.now() - 20000, since: Date.now() - 86400000, history: svcHist(30, 12), uptime: 97 },
    deploy: { state: 'ok', label: 'Deploy via PM2 #212', at: new Date(Date.now() - 3600000).toISOString(), url: 'https://github.com', sha: 'a0feb3d', branch: 'main', behind: 2 } },
  { id: '1:Web app', index: 1, name: 'Web app', config: { name: 'Web app', deploy: { type: 'netlify' }, health: { url: 'https://acme.dev' } },
    health: { state: 'down', code: 502, ms: 1210, note: 'HTTP 502 (expected 200)', checkedAt: Date.now() - 30000, since: Date.now() - 300000, history: svcHist(30, 29), uptime: 96 },
    deploy: { state: 'running', label: 'Building', at: new Date(Date.now() - 60000).toISOString() } },
  { id: '2:Database', index: 2, name: 'Database', config: { name: 'Database', db: { env: 'NEXT_PUBLIC_SUPABASE_URL' } }, dbInfo: { kind: 'Supabase', target: 'abcd1234.supabase.co' },
    db: { state: 'up', code: 200, ms: 272, checkedAt: Date.now() - 40000, since: Date.now() - 7200000, history: svcHist(20), uptime: 100 } },
  { id: '3:Queue', index: 3, name: 'Queue', config: { name: 'Queue', check: { command: 'redis-cli ping' } },
    check: { state: 'up', ms: 40, note: 'PONG', checkedAt: Date.now() - 50000, history: svcHist(10), uptime: 100 } },
] };
await capture('21a-services', 'Services', 'Each service: did my change ship (deploy), is it up (health URL), plus custom checks.', 1680, 1000, { s: svcState }, 1300);
await capture('21b-services-proposed', 'Services · detected', 'Found in the repo: a deploy workflow and a live /health endpoint.', 1680, 1000, { s: { ...state, deploysLoaded: true, trusted: true, servicesProposed: [{ name: 'Server (PM2)', deploy: { type: 'github-workflow', workflow: 'Deploy via PM2', branch: 'main' }, health: { url: 'https://api.acme.dev/health', expect: 200, contains: 'healthy' }, why: ['.github/workflows/deploy.yml', 'backend/.env: API_URL'] }] } }, 1300);
await capture('21c-services-setup', 'Services · set up', 'Review what was found and save.', 1680, 1000, { s: { ...state, deploysLoaded: true, trusted: true, servicesProposed: [{ name: 'Server (PM2)', deploy: { type: 'github-workflow', workflow: 'Deploy via PM2', branch: 'main' }, health: { url: 'https://api.acme.dev/health', expect: 200, contains: 'healthy' }, why: ['.github/workflows/deploy.yml', 'backend/.env: API_URL'] }] }, after: "setTimeout(()=>document.querySelector('[data-svc-edit=setup]')?.click(),600);" }, 1400);
await capture('21e-services-db', 'Services · database', 'Pick the .env variable; only its name is saved.', 1680, 1100, { s: svcState, after: "setTimeout(()=>document.querySelector('[data-svc-edit=\"2\"]')?.click(),600);setTimeout(()=>document.getElementById('sv-db')?.scrollIntoView({block:'center'}),1000);" }, 1500);
await capture('21d-services-edit', 'Services · edit', 'Any URL, pipeline, command or links.', 1680, 1000, { s: svcState, after: "setTimeout(()=>document.querySelector('[data-svc-edit=\"0\"]')?.click(),600);" }, 1400);
const tplState = { ...state, templates: [
  { id: 'release-notes', name: 'Release notes', description: 'Draft notes for the next release from the merged PRs.', icon: 'book', body: 'Write release notes for {{version}} on {{branch}}.', scope: 'project' },
  { id: 'my-standup', name: 'Standup summary', description: 'What I did yesterday from git and sessions.', icon: 'comment-discussion', body: 'Summarise {{changedFiles}} for standup on {{date}}.', scope: 'user' },
] };
await capture('22a-templates', 'Templates', 'Prompt templates above the Codebase card: built-ins plus your own and the project\'s. Click one to fill it.', 1680, 1000, { s: tplState }, 1200);
await capture('22b-template-fill', 'Template · fill it in', 'One field per blank, workspace values pre-filled, a live preview; put it in the task bar or launch now.', 1680, 1100, { s: tplState, after: "setTimeout(()=>document.querySelector('[data-tpl-use=\"fix-bug\"]')?.click(),500);setTimeout(()=>{const i=document.getElementById('tv-summary');i.value='checkout total is wrong with a 100% coupon';i.dispatchEvent(new Event('input',{bubbles:true}));},900);" }, 1600);
await capture('22c-template-picker', 'Command bar · template picker', 'The snippet button in the command bar (or typing /t ) opens the picker; what you typed can be saved as a template.', 1680, 1000, { s: tplState, after: "setTimeout(()=>{document.getElementById('cb-input').value='Check why the nightly job is slow';document.querySelector('[data-tpl-pick]').click();},500);" }, 1300);
await capture('22d-template-edit', 'Template · editor', 'Name, icon, description, the prompt with its blanks, and who sees it (just me, or the project).', 1680, 1100, { s: tplState, after: "setTimeout(()=>document.querySelector('[data-tpl-dup=\"build-feature\"]')?.click(),500);" }, 1400);
await capture('22e-templates-light', 'Templates · Light Modern', '', 1680, 1000, { s: tplState, look: 'light', after: "setTimeout(()=>document.querySelector('[data-tpl-use=\"review-changes\"]')?.click(),500);" }, 1400);
await capture('22f-templates-agentmode', 'Templates · Agent Mode width', '', 1000, 1300, { s: { ...tplState, agentMode: true }, after: "setTimeout(()=>document.querySelector('[data-tpl-use=\"failing-ci\"]')?.click(),500);" }, 1400);
await capture('22g-templates-old-layout', 'Templates · older saved layout', 'A layout saved before this widget existed still gets it in its default place: above Codebase.', 1680, 1000, { s: { ...tplState, deckLayout: { cols: { L: ['d-sys', 'd-git', 'd-deploys', 'rail', 'd-todo'], C: ['hero', 'cmdbar', 'd-agent', 'd-sessions'], R: ['w-code'] }, hidden: ['d-todo', 'd-sessions'] } } }, 1200);
// custom widgets: JSON specs an agent wrote, drawn by the generic renderer
const cwIso = (m) => new Date(now + m * 60000).toISOString();
const cwState = { ...state, widgets: [
  { id: 'upcoming-meetings', scope: 'user', title: 'Upcoming meetings', icon: 'calendar', column: 'L', view: 'list', source: 'agent', every: 900, sourceLabel: 'Read-only: list my next 5 events…', file: '~/.agent36/widgets/upcoming-meetings.widget.json', fetchedAt: now - 4 * 60000, ms: 14200, empty: 'No upcoming events', actions: [{ label: 'Open calendar', url: 'https://calendar.google.com', icon: 'calendar' }],
    data: { kind: 'list', items: [
      { title: 'Design review · billing', subtitle: 'Meet · 4 guests', time: cwIso(25), badge: { text: 'soon', tone: 'warn' } },
      { title: '1:1 with Maya', subtitle: 'Room 2B', time: cwIso(95) },
      { title: 'Sprint planning', subtitle: 'Meet · 9 guests', time: cwIso(60 * 24 + 30) },
      { title: 'Dentist', subtitle: 'Personal', time: cwIso(60 * 26), badge: { text: 'personal', tone: 'muted' } },
    ] } },
  { id: 'open-todos', scope: 'project', title: 'Open TODOs', icon: 'checklist', column: 'L', view: 'stats', source: 'command', every: 300, sourceLabel: 'node .mission-control/widgets/scripts/todos.js', file: '.mission-control/widgets/open-todos.widget.json', fetchedAt: now - 60000, ms: 310,
    data: { kind: 'stats', stats: [{ label: 'TODO', value: 14, tone: 'warn' }, { label: 'FIXME', value: 3, tone: 'bad' }, { label: 'Files', value: 9 }, { label: 'Oldest', value: '41 d', delta: 'src/api/auth.ts', tone: 'muted' }] } },
  { id: 'unread-email', scope: 'user', title: 'Unread email', icon: 'mail', column: 'R', view: 'list', source: 'agent', every: 900, sourceLabel: 'Read-only task, do not send, change, archive or delete anything. Using the Gmail connector, list my 8 most recent unread messages…', file: '~/.agent36/widgets/unread-email.widget.json', needsApproval: true, actions: [{ label: 'Open Gmail', url: 'https://mail.google.com' }] },
  { id: 'release-health', scope: 'project', title: 'Release health', icon: 'rocket', column: 'R', view: 'list', source: 'static', every: 86400, sourceLabel: '', file: '.mission-control/widgets/release-health.widget.json', invalid: 'source.data: items[2].badge.tone must be one of: ok, warn, bad, info, muted' },
] };
await capture('23a-custom-widgets', 'Custom widgets', 'Widgets an agent wrote as JSON: a list from Google Calendar (agent source), stats from a repo script (command source), one waiting for approval and one with a broken file.', 1680, 1300, { s: cwState }, 1400);
await capture('23b-custom-error', 'Custom widget · error card', 'A file that breaks a rule never breaks the dashboard: the reason, Fix with agent and Open file. (A saved layout can put custom widgets anywhere, here at the top.)', 1680, 1000, { s: { ...cwState, deckLayout: { cols: { L: ['cw-release-health', 'cw-open-todos', 'd-sys', 'd-git', 'd-deploys', 'rail'], C: ['hero', 'cmdbar', 'd-agent'], R: ['cw-unread-email', 'd-templates', 'w-code'] }, hidden: ['d-todo', 'd-sessions', 'cw-upcoming-meetings'] } } }, 1200);
const openAdd = "setTimeout(()=>document.getElementById('t-tools').click(),500);setTimeout(()=>document.querySelector('#dpop [data-pop=\"addw\"]').click(),900);";
await capture('23c-add-widget', 'Add a widget · step 1', 'From Customize layout or the Agents menu: launchers, or apps with live data (tool-backed or custom).', 1680, 1000, { s: cwState, after: openAdd }, 1500);
await capture('23c2-add-launchers', 'Add a widget · launchers', 'App names or URLs, one per line. Check & add probes each page: YouTube shows inside, Discord blocks frames and gets a launcher plus a hint about live data.', 1680, 1150, { s: cwState, after: openAdd + "setTimeout(()=>document.querySelector('[data-aw=kind][data-v=launchers]').click(),1200);setTimeout(()=>{document.getElementById('aw-title').value='My apps';document.getElementById('aw-buttons').value='Discord\\nFocus music | https://www.youtube.com/watch?v=jfKfPfyJRdk\\nStaging | https://staging.acme.dev';document.querySelector('[data-aw=go]').click();},1500);" }, 2800);
await capture('23i-launchers', 'Launchers widget', 'Buttons that open apps beside VS Code (browser or desktop app).', 1680, 900, { s: { ...state, widgets: [
  { id: 'my-apps', scope: 'user', title: 'My apps', icon: 'rocket', column: 'L', view: 'launchers', source: 'static', every: 86400, sourceLabel: '', file: '~/.agent36/widgets/my-apps.widget.json', fetchedAt: now, data: { kind: 'launchers', links: [{ label: 'Discord', url: 'https://discord.com/app', icon: 'comment-discussion' }, { label: 'Slack', url: 'https://app.slack.com/client', icon: 'comment' }, { label: 'Jira', url: 'https://acme.atlassian.net', icon: 'issues' }, { label: 'Figma', url: 'https://www.figma.com/files', icon: 'layers' }, { label: 'Staging', url: 'https://staging.acme.dev', icon: 'link-external' }, { label: 'Sentry', url: 'https://sentry.io', icon: 'bug' }] } },
], deckLayout: { cols: { L: ['cw-my-apps', 'd-sys', 'd-git', 'd-deploys', 'rail'], C: ['hero', 'cmdbar', 'd-agent'], R: ['d-templates', 'w-code'] }, hidden: ['d-todo', 'd-sessions'] } } }, 1400);
await capture('23c3-add-tool', 'Add a widget · tool data', 'What to show, where the data comes from (API, CLI, connector), refresh and view; then the agent.', 1680, 1100, { s: cwState, after: openAdd + "setTimeout(()=>document.querySelector('[data-aw=kind][data-v=tool]').click(),1200);setTimeout(()=>{document.querySelector('[data-aw-ex=\"open GitHub issues\"]').click();document.querySelector('input[name=aw-src][value=api]').click();},1500);" }, 2000);
await capture('23c4-add-custom', 'Add a widget · custom app', 'Describe it; the agent interviews you first (one question at a time), agrees a plan, then builds.', 1680, 1100, { s: cwState, after: openAdd + "setTimeout(()=>document.querySelector('[data-aw=kind][data-v=custom]').click(),1200);setTimeout(()=>{document.querySelector('[data-aw-ex=\"my unread email\"]').click();document.querySelector('input[name=aw-need][value=connectors]').click();},1500);" }, 2000);
await capture('23c5-add-who', 'Add a widget · where and who', 'Project or personal, Claude Code or Copilot, with a summary of your answers.', 1680, 1000, { s: cwState, after: openAdd + "setTimeout(()=>document.querySelector('[data-aw=kind][data-v=custom]').click(),1200);setTimeout(()=>{document.querySelector('[data-aw-ex=\"next 5 meetings\"]').click();document.querySelector('[data-aw=next]').click();},1500);" }, 2000);
await capture('23h-browser-app', 'Browser app widget', 'A website inside the card (here a local page standing in for YouTube): tabs for pages, reload, open in browser; resizable and expandable.', 1680, 1100, { s: { ...state, widgets: [
  { id: 'focus-music', scope: 'user', title: 'Focus music', icon: 'play', column: 'R', view: 'browser', source: 'browser', every: 3600, sourceLabel: 'https://www.youtube.com/embed/videoseries?list=PL123', file: '~/.agent36/widgets/focus-music.widget.json', fetchedAt: now - 60000, data: { kind: 'browser', url: pathToFileURL(path.join(ROOT, 'scripts/preview-app.html')).href, height: 360, pages: [{ label: 'Lo-fi', url: pathToFileURL(path.join(ROOT, 'scripts/preview-app.html')).href }, { label: 'Piano', url: pathToFileURL(path.join(ROOT, 'scripts/preview-app.html')).href + '?p=2' }] }, actions: [{ label: 'Open in browser', icon: 'link-external', url: 'https://www.youtube.com' }] },
  { id: 'intranet', scope: 'project', title: 'Intranet', icon: 'browser', column: 'L', view: 'browser', source: 'browser', every: 3600, sourceLabel: 'https://intranet.acme.dev', file: '.mission-control/widgets/intranet.widget.json', fetchedAt: now - 60000, data: { kind: 'error', message: "intranet.acme.dev can't be shown inside the dashboard: the site sends X-Frame-Options: SAMEORIGIN. Open it in the browser, or use an embed URL." } },
], deckLayout: { cols: { L: ['cw-intranet', 'd-sys', 'd-git', 'd-deploys', 'rail'], C: ['hero', 'cmdbar', 'd-agent'], R: ['cw-focus-music', 'd-templates', 'w-code'] }, hidden: ['d-todo', 'd-sessions'] } } }, 1800);
await capture('23d-custom-light', 'Custom widgets · Light Modern', '', 1680, 1100, { s: cwState, look: 'light' }, 1400);
await capture('23e-custom-agentmode', 'Custom widgets · Agent Mode width', '', 1000, 1500, { s: { ...cwState, agentMode: true } }, 1400);
await capture('23f-custom-layout-edit', 'Custom widgets · Customize layout', 'Custom widgets get a handle like the built-ins: move them between columns, hide them, and + Add widget.', 1680, 1100, { s: cwState, after: "setTimeout(()=>document.querySelector('[data-layout-edit=\"1\"]').click(),600);" }, 1300);
await capture('23g-custom-views', 'Custom widgets · table, progress, links, text', '', 1680, 1100, { s: { ...state, widgets: [
  { id: 'ci-matrix', scope: 'project', title: 'CI matrix', icon: 'beaker', column: 'L', view: 'table', source: 'http', every: 300, sourceLabel: 'https://api.github.com/…', file: '.mission-control/widgets/ci-matrix.widget.json', fetchedAt: now - 120000, data: { kind: 'table', columns: ['Job', 'Node', 'Status', 'Time'], rows: [['unit', '20', 'passed', '1m 12s'], ['unit', '22', 'passed', '1m 09s'], ['e2e', '22', 'failed', '6m 40s'], ['lint', '22', 'passed', '22s']] } },
  { id: 'quarter-goals', scope: 'user', title: 'Quarter goals', icon: 'target', column: 'C', view: 'progress', source: 'file', every: 60, sourceLabel: 'goals.json', file: '~/.agent36/widgets/quarter-goals.widget.json', fetchedAt: now - 30000, data: { kind: 'progress', bars: [{ label: 'Billing migration', value: 72, max: 100 }, { label: 'Test coverage', value: 61, max: 80, tone: 'warn' }, { label: 'Docs', value: 9, max: 12, tone: 'ok' }] } },
  { id: 'bookmarks', scope: 'project', title: 'Bookmarks', icon: 'bookmark', column: 'R', view: 'links', source: 'static', every: 86400, sourceLabel: '', file: '.mission-control/widgets/bookmarks.widget.json', fetchedAt: now, data: { kind: 'links', links: [{ label: 'Sentry', url: 'https://sentry.io', icon: 'bug' }, { label: 'Grafana', url: 'https://grafana.acme.dev', icon: 'graph-line' }, { label: 'Runbook', url: 'https://notion.so/runbook', icon: 'book' }, { label: 'Stripe', url: 'https://dashboard.stripe.com', icon: 'package' }] } },
  { id: 'standup', scope: 'user', title: 'Standup notes', icon: 'note', column: 'R', view: 'text', source: 'agent', every: 1800, sourceLabel: '…', file: '~/.agent36/widgets/standup.widget.json', fetchedAt: now - 600000, data: { kind: 'text', text: 'Yesterday: shipped meter events behind a flag; fixed the login redirect loop.\nToday: Stripe webhook retries, then the billing tests.\nBlocked: waiting on the Stripe sandbox keys.' }, actions: [{ label: 'Copy', copy: 'Yesterday: …', icon: 'copy' }, { label: 'Expand with Claude', prompt: 'Turn my standup notes into a short message', icon: 'sparkle' }] },
] } }, 1400);
await capture('02d-empty', 'No agents yet', 'First run: free slots on the stage and a launch button.', 1680, 1100, { s: { ...state, agents: { ...state.agents, sessions: [] }, usage: undefined } }, 1200);
await capture('03-files-search', 'Files · search', 'The filter searches every tracked file path (extension side, so it scales to huge repos).', 1680, 1000, { ui: { v4: true, view: 'files', q: 'stripe' } });
const workState = { ...state, nextBreakIn: 23, work: { startedAt: Date.now() - 65 * 60000 - 12000, since: Date.now() - 27 * 60000 - 46000, breakMs: 5 * 60000, breaks: 1 } };
await capture('04-work-session', 'Work session · header clock', 'Start work runs a clock in the header and the status bar: time worked and a countdown to the next break, which starts by itself.', 1680, 900, { s: workState }, 1100);
await capture('04b-work-popover', 'Work session · popover', 'The ☕ popover during a session: time worked, the countdown, Stop work; the length chosen here is also the automatic break length.', 1680, 900, { s: workState, after: "setTimeout(()=>document.querySelector('[data-brk-open]').click(),300);" }, 1100);
await capture('05-break-picker', 'Take a break · picker', 'Pick a length (or type one) and an exit effect.', 1680, 900, { after: "setTimeout(()=>{document.querySelector('[data-brk-open]').click();document.querySelector('[data-brk-min=\"10\"]').click();document.querySelector('[data-brk-fx=\"blackhole\"]').click();},300);" });
for (const [fx, label, t] of [['blackhole', 'Black hole', 4200], ['shatter', 'Shatter', 3600], ['warp', 'Warp', 3000]])
  await capture(`06-break-${fx}`, `Break · ${label}`, 'The calm countdown that follows the effect, with rotating reminders and what is waiting for you.', 1680, 1000, { after: startBreak(fx) }, t);
await capture('07-break-shatter-crack', 'Break · Shatter (impact)', 'The screen cracks from an impact point…', 1680, 1000, { after: startBreak('shatter') }, 330);
await capture('08-break-shatter-fall', 'Break · Shatter (falling)', '…then the pieces fall away.', 1680, 1000, { after: startBreak('shatter') }, 1150);
await capture('09-break-blackhole-swallow', 'Break · Black hole (swallowing)', 'The dashboard spirals into the singularity.', 1680, 1000, { after: startBreak('blackhole') }, 1200);
await capture('10-welcome-back', 'Welcome back', 'When the break ends everything returns, with a summary of what happened while you were away.', 1680, 1000, {
  s: { ...state, inbox: state.inbox.map((i, k) => (k < 2 ? { ...i, ts: new Date(Date.now() + 60000).toISOString() } : i)) },
  after: startBreak('warp', 10, 6 * 60000) + `setTimeout(()=>window.postMessage({type:'state',state:__S},'*'),${BREAK_DELAY + 300});`,
}, 2600);
await capture('11-sidebar-break', 'Sidebar during a break', 'Sidebars and the notification center follow the break too.', 380, 760, { mode: 'compact', width: 380, after: startBreak('blackhole', 15, 60000) }, 1500);
await capture('12-sidebar-files', 'Sidebar · Files', 'The compact sidebar has the Files tree as well.', 380, 1300, { mode: 'compact', width: 380 });
await capture('13-theme-vscode-light', 'Match VS Code · Light Modern', 'The default look follows your VS Code color theme, here Light Modern.', 1680, 1100, { look: 'light' }, 1200);
await capture('13-sidebar-light', 'Sidebar · Light Modern', '', 380, 1000, { mode: 'compact', width: 380, look: 'light' });
for (const t of ['neon', 'aurora', 'ember', 'matrix', 'daylight'])
  await capture(`14-theme-${t}`, `Optional look · ${t}`, '', 1680, 1100, { s: { ...state, theme: t } });

// ───────────────────────────────────────────── animated captures
if (ffmpeg && !process.env.PREVIEW_NO_GIF) {
  for (const [fx, total] of [['live', 4200], ['blackhole', 3800], ['shatter', 3200], ['warp', 3000]]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `a36-${fx}-`));
    const frames = [];
    onFrame = (p) => frames.push({ data: p.data, ts: p.metadata.timestamp });
    await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1200, maxHeight: 760, everyNthFrame: 1 });
    if (fx === 'live') await open(page('gif-live', { width: 1680 }), 1680, 860);
    else await open(page(`gif-${fx}`, { after: startBreak(fx) }), 1200, 760);
    await sleep(BREAK_DELAY + total);
    await send('Page.stopScreencast');
    onFrame = null;
    // keep frames from just before the break starts; write a concat list with real durations
    const begin = frames.findIndex((f, k) => k > 0 && f.ts - frames[0].ts > (BREAK_DELAY - 250) / 1000);
    const use = frames.slice(Math.max(0, begin));
    const list = [];
    use.forEach((f, k) => {
      const name = `f${String(k).padStart(4, '0')}.jpg`;
      fs.writeFileSync(path.join(dir, name), Buffer.from(f.data, 'base64'));
      const dur = k + 1 < use.length ? Math.max(0.01, use[k + 1].ts - f.ts) : 1.2;
      list.push(`file '${name}'`, `duration ${dur.toFixed(3)}`);
    });
    list.push(`file 'f${String(use.length - 1).padStart(4, '0')}.jpg'`);
    fs.writeFileSync(path.join(dir, 'list.txt'), list.join('\n'));
    const i = use.length;
    const fps = (i / Math.max(0.1, use[i - 1].ts - use[0].ts)).toFixed(1);
    const gif = path.join(OUT, fx === 'live' ? 'agents-live.gif' : `break-${fx}.gif`);
    spawnSync(ffmpeg, ['-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', (fx === 'live' ? 'fps=15,scale=1100:-1:flags=lanczos,' : 'fps=20,scale=900:-1:flags=lanczos,') + 'split[a][b];[a]palettegen=max_colors=160[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', '-loop', '0', gif], { stdio: 'ignore' });
    fs.rmSync(dir, { recursive: true, force: true });
    made.unshift(fx === 'live' ? { file: 'agents-live.gif', title: 'Agents at work (live)', desc: 'The stage, activity and agent detail animate in real time.' } : { file: `break-${fx}.gif`, title: `Break effect · ${fx}`, desc: `Real-time capture (${i} frames) of the effect that hides everything when a break starts.` });
    console.log('✓ gif', fx, `${i} frames @ ${fps} fps`);
  }
}
ws.close();
proc.kill();
await sleep(600);

// ───────────────────────────────────────────── gallery
const gallery = `<!doctype html><html><head><meta charset=utf-8><title>Mission Control · preview</title>
<style>body{margin:0;background:#05070d;color:#c7d5f0;font:14px system-ui,sans-serif}header{padding:28px 32px 8px}h1{margin:0;font-size:22px;color:#fff}p{color:#7186a8}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(520px,1fr));gap:22px;padding:16px 32px 48px}figure{margin:0;background:#0b1222;border:1px solid #1e2a44;border-radius:14px;overflow:hidden}
figure img{width:100%;display:block;background:#000;cursor:zoom-in}figcaption{padding:12px 14px}figcaption b{color:#fff;display:block;margin-bottom:3px}</style></head>
<body><header><h1>Agent36 Mission Control — preview</h1><p>Generated ${new Date().toLocaleString()} from the current build with mock data · regenerate with <code>npm run preview</code></p></header>
<main>${made.map((m) => `<figure><a href="${m.file}" target="_blank"><img src="${m.file}" loading="lazy"/></a><figcaption><b>${m.title}</b>${m.desc}</figcaption></figure>`).join('')}</main></body></html>`;
fs.writeFileSync(path.join(OUT, 'index.html'), gallery);
try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch {}
console.log(`\n${made.length} previews → ${path.join(OUT, 'index.html')}`);
