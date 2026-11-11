import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import type { DiskReport, Hotspot, InsightsReport } from '../shared/types';
import { git } from '../util';

/**
 * File metrics for the Codebase card:
 *  - line counts for every tracked file (cached by mtime/size) → "line health" in the Files tree
 *  - churn from the last 90 days of git history → Hotspots (change frequency × size)
 *  - Insights: languages, health distribution, largest files, TODO/FIXME, tests, agent share
 *  - Disk: ignored folders (dependencies, build output, caches) grouped, with sizes
 */

export const HEALTH = { warn: 400, bad: 1000 };
const BINARY = /\.(png|jpe?g|gif|webp|ico|icns|bmp|tiff?|svg|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|so|dylib|dll|exe|bin|o|a|lib|wasm|woff2?|ttf|otf|eot|mp[34]|mov|avi|webm|ogg|wav|flac|pyc|pyo|db|sqlite|lock|map|min\.js)$/i;
const MAX_BYTES = 3_000_000;

const LANG: Record<string, string> = {
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', py: 'Python', pyi: 'Python', jac: 'Jac',
  go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', swift: 'Swift', c: 'C', h: 'C', cc: 'C++', cpp: 'C++', hpp: 'C++', cs: 'C#', rb: 'Ruby', php: 'PHP',
  css: 'CSS', scss: 'CSS', less: 'CSS', html: 'HTML', vue: 'Vue', svelte: 'Svelte', md: 'Markdown', mdx: 'Markdown', json: 'JSON', yml: 'YAML', yaml: 'YAML',
  toml: 'TOML', sh: 'Shell', bash: 'Shell', sql: 'SQL', dart: 'Dart', ex: 'Elixir', exs: 'Elixir', lua: 'Lua', scala: 'Scala', r: 'R', ipynb: 'Notebook',
};
export const langOf = (p: string) => LANG[p.split('.').pop()?.toLowerCase() ?? ''] ?? 'Other';
const isTest = (p: string) => /(^|\/)(tests?|__tests__|spec)(\/|$)|[._-](test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/i.test(p);
// commits written by coding agents (author or Co-Authored-By trailer)
const AGENT_RE = /claude|anthropic|copilot|codex|openai|gemini|devin|cursor|aider|\[bot\]/i;

interface LineEntry {
  mtime: number;
  size: number;
  lines: number;
}

interface Churn {
  commits: number;
  agentCommits: number;
  churn: number;
  authors: Set<string>;
  last: number;
}

export class FileMetrics {
  private lines = new Map<string, LineEntry>();
  private churn = new Map<string, Churn>();
  private agentCommitShare = 0;
  private totalCommits = 0;
  private busy = false;
  /** Bumped whenever line counts change (part of the Files tree cache key). */
  version = 0;
  private insights?: { at: number; report: InsightsReport };
  private disk?: { at: number; report: DiskReport };
  private diskRunning?: Promise<DiskReport>;
  private churnRunning?: Promise<void>;
  private churnAt = 0;
  private linesAt = 0;

  constructor(private root: string) {}

  linesOf(rel: string): number | undefined {
    return this.lines.get(rel)?.lines;
  }

  /** Line counts for all tracked files (only files whose mtime/size changed are re-read). */
  async countLines(files: string[], force = false): Promise<boolean> {
    if (this.busy) return false;
    if (!force && this.linesAt && Date.now() - this.linesAt < 10 * 60_000) return false;
    this.linesAt = Date.now();
    this.busy = true;
    let changed = false;
    try {
      const wanted = new Set(files);
      for (const k of this.lines.keys()) if (!wanted.has(k)) (this.lines.delete(k), (changed = true));
      const queue = files.filter((f) => !BINARY.test(f));
      let i = 0;
      const worker = async () => {
        while (i < queue.length) {
          const rel = queue[i++];
          const abs = path.join(this.root, rel);
          try {
            const st = await fs.promises.stat(abs);
            const prev = this.lines.get(rel);
            if (prev && prev.mtime === st.mtimeMs && prev.size === st.size) continue;
            let n = 0;
            if (st.size <= MAX_BYTES) {
              const buf = await fs.promises.readFile(abs);
              if (buf.subarray(0, 4000).includes(0)) continue; // binary
              for (let j = 0; j < buf.length; j++) if (buf[j] === 10) n++;
              if (buf.length && buf[buf.length - 1] !== 10) n++;
            } else n = Math.round(st.size / 40); // estimate for huge files
            this.lines.set(rel, { mtime: st.mtimeMs, size: st.size, lines: n });
            changed = true;
          } catch {
            /* deleted meanwhile */
          }
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      if (changed) {
        this.version++;
        this.insights = undefined;
      }
    } finally {
      this.busy = false;
    }
    return changed;
  }

  /** Git history for Hotspots / Insights: computed when asked, one run at a time, cached 10 minutes. */
  ensureChurn(): Promise<void> {
    if (this.churnRunning) return this.churnRunning;
    if (this.churnAt && Date.now() - this.churnAt < 10 * 60_000) return Promise.resolve();
    this.churnRunning = this.loadChurn().finally(() => {
      this.churnAt = Date.now();
      this.churnRunning = undefined;
    });
    return this.churnRunning;
  }

  /** Commits, churn, authors and agent share per file over the last 90 days. */
  private async loadChurn(): Promise<void> {
    let out = '';
    try {
      out = await git(this.root, 'log', '--since=90.days', '--max-count=1500', '--no-merges', '--numstat', '--format=%x1e%an%x1f%ae%x1f%at%x1f%(trailers:key=Co-authored-by,valueonly,separator=%x2c)%x1d');
    } catch {
      return;
    }
    const map = new Map<string, Churn>();
    let total = 0;
    let agent = 0;
    const recs = out.split('\x1e');
    out = '';
    for (let r = 1; r < recs.length; r++) {
      // yield every few commits so a big history never blocks the extension host
      if (r % 40 === 0) await new Promise((res) => setImmediate(res));
      const rec = recs[r];
      const [head, stats = ''] = rec.split('\x1d');
      const [an = '', ae = '', at = '0', body = ''] = head.split('\x1f');
      const byAgent = AGENT_RE.test(an) || AGENT_RE.test(ae) || AGENT_RE.test(body); // body = Co-authored-by trailers
      total++;
      if (byAgent) agent++;
      const t = Number(at) * 1000;
      for (const line of stats.split('\n')) {
        const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
        if (!m) continue;
        let p = m[3];
        const ren = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/); // a/{x => y}/b
        if (ren) p = `${ren[1]}${ren[3]}${ren[4]}`.replace(/\/\//g, '/');
        else if (p.includes(' => ')) p = p.split(' => ')[1];
        let c = map.get(p);
        if (!c) map.set(p, (c = { commits: 0, agentCommits: 0, churn: 0, authors: new Set(), last: 0 }));
        c.commits++;
        if (byAgent) c.agentCommits++;
        c.churn += (m[1] === '-' ? 0 : Number(m[1])) + (m[2] === '-' ? 0 : Number(m[2]));
        c.authors.add(an);
        c.last = Math.max(c.last, t);
      }
    }
    this.churn = map;
    this.totalCommits = total;
    this.agentCommitShare = total ? agent / total : 0;
    this.insights = undefined;
  }

  hotspots(limit = 30): Hotspot[] {
    const out: Hotspot[] = [];
    for (const [p, c] of this.churn) {
      const lines = this.lines.get(p)?.lines;
      if (lines === undefined) continue; // deleted or binary
      out.push({
        path: p,
        lines,
        commits: c.commits,
        churn: c.churn,
        authors: c.authors.size,
        agentShare: c.commits ? c.agentCommits / c.commits : 0,
        last: c.last,
        score: c.commits * Math.log2(2 + lines),
      });
    }
    out.sort((a, b) => b.score - a.score);
    const max = out[0]?.score || 1;
    return out.slice(0, limit).map((h) => ({ ...h, score: Math.round((h.score / max) * 100) }));
  }

  async insightsReport(): Promise<InsightsReport> {
    if (this.insights && Date.now() - this.insights.at < 5 * 60_000) return this.insights.report;
    const langs = new Map<string, { files: number; lines: number }>();
    const health = { ok: 0, warn: 0, bad: 0 };
    let files = 0;
    let lines = 0;
    let tests = 0;
    let testLines = 0;
    const all: [string, number][] = [];
    for (const [p, e] of this.lines) {
      files++;
      lines += e.lines;
      const l = langOf(p);
      const x = langs.get(l) ?? { files: 0, lines: 0 };
      x.files++;
      x.lines += e.lines;
      langs.set(l, x);
      const code = !['Markdown', 'JSON', 'YAML', 'TOML', 'Other'].includes(l);
      if (code) {
        if (e.lines >= HEALTH.bad) health.bad++;
        else if (e.lines >= HEALTH.warn) health.warn++;
        else health.ok++;
        all.push([p, e.lines]);
      }
      if (isTest(p)) {
        tests++;
        testLines += e.lines;
      }
    }
    // TODO / FIXME / HACK markers (tracked text files only)
    let todo = 0;
    const todoFiles: { path: string; count: number }[] = [];
    try {
      const out = await git(this.root, 'grep', '-c', '-I', '-E', '\\b(TODO|FIXME|HACK|XXX)\\b');
      for (const line of out.split('\n')) {
        const i = line.lastIndexOf(':');
        if (i < 0) continue;
        const n = Number(line.slice(i + 1));
        todo += n;
        todoFiles.push({ path: line.slice(0, i), count: n });
      }
    } catch {
      /* no matches → git grep exits 1 */
    }
    todoFiles.sort((a, b) => b.count - a.count);
    const agentFiles = [...this.churn].filter(([, c]) => c.agentCommits).sort((a, b) => b[1].agentCommits - a[1].agentCommits);
    const report: InsightsReport = {
      files,
      lines,
      languages: [...langs].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.lines - a.lines).slice(0, 8),
      health,
      thresholds: HEALTH,
      largest: all.sort((a, b) => b[1] - a[1]).slice(0, 10).map(([p, n]) => ({ path: p, lines: n })),
      todo,
      todoFiles: todoFiles.slice(0, 6),
      tests: { files: tests, lines: testLines, ratio: lines ? testLines / lines : 0 },
      commits90: this.totalCommits,
      agentShare: this.agentCommitShare,
      agentFiles: agentFiles.slice(0, 6).map(([p, c]) => ({ path: p, commits: c.agentCommits })),
      activeFiles: this.churn.size,
    };
    this.insights = { at: Date.now(), report };
    return report;
  }

  async diskReport(force = false): Promise<DiskReport> {
    if (!force && this.disk && Date.now() - this.disk.at < 10 * 60_000) return this.disk.report;
    this.diskRunning ??= buildDisk(this.root).finally(() => (this.diskRunning = undefined));
    const report = await this.diskRunning;
    this.disk = { at: Date.now(), report };
    return report;
  }
}

// ───────────────────────────────────────── disk usage of ignored folders
const GROUPS: [string, RegExp][] = [
  ['Dependencies', /(^|\/)(node_modules|\.venv|venv|env|\.env\.d|vendor|bower_components|\.pnpm-store|site-packages|\.yarn|Pods|\.gradle|\.m2|\.cargo|packages\/\.cache)(\/|$)/],
  ['Build output', /(^|\/)(dist|build|out|target|\.next|\.nuxt|\.svelte-kit|\.output|coverage|\.turbo|bin|obj|lib-cov|htmlcov|\.docusaurus|storybook-static|\.vercel|\.netlify|\.serverless|\.expo|\.parcel-cache|\.angular|\.vite)(\/|$)/],
  ['Caches', /(^|\/)(__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.cache|\.tox|\.nox|\.eslintcache|\.sass-cache|\.jac_cache|\.ipynb_checkpoints|\.hypothesis|tmp|temp)(\/|$)|\.pyc$/],
  ['Logs & data', /(\.log|\.sqlite3?|\.db|\.dump|\.csv)$|(^|\/)(logs?|data)(\/|$)/i],
  ['Secrets & env', /(^|\/)\.env(\.|$)|\.(pem|key)$/],
];
const groupOf = (p: string) => {
  const hit = GROUPS.find(([, re]) => re.test(p))?.[0];
  if (hit) return hit;
  const name = p.split('/').pop() ?? p;
  // conventions: foo-cache / .zig-cache / ccache → caches; foo-build / zig-out / _build → build output
  if (/(^|[._-])c?cache$|^.?zig-cache$/i.test(name)) return 'Caches';
  if (/(^|[._-])(build|out|dist|artifacts?)$|^zig-out$|^_build$/i.test(name)) return 'Build output';
  if (/(^|[._-])(venv|env|deps|packages|modules)$/i.test(name)) return 'Dependencies';
  return 'Other';
};

function du(cwd: string, paths: string[]): Promise<Map<string, number>> {
  // `du -sk` is native and fast on Linux / macOS / WSL; Windows falls back to a bounded walk
  if (process.platform === 'win32') return walkSizes(cwd, paths);
  return new Promise((resolve) => {
    const out = new Map<string, number>();
    const batches: string[][] = [];
    for (let i = 0; i < paths.length; i += 200) batches.push(paths.slice(i, i + 200));
    let left = batches.length;
    if (!left) return resolve(out);
    for (const b of batches)
      execFile('du', ['-sk', '--', ...b], { cwd, maxBuffer: 16 * 1024 * 1024, timeout: 60_000 }, (_e, stdout) => {
        for (const line of String(stdout ?? '').split('\n')) {
          const m = line.match(/^(\d+)\t(.+)$/);
          if (m) out.set(m[2].replace(/\/$/, ''), Number(m[1]) * 1024);
        }
        if (--left === 0) resolve(out);
      });
  });
}

async function walkSizes(cwd: string, paths: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const deadline = Date.now() + 20_000;
  for (const p of paths) {
    let total = 0;
    const stack = [path.join(cwd, p)];
    while (stack.length && Date.now() < deadline) {
      const cur = stack.pop()!;
      try {
        const st = await fs.promises.lstat(cur);
        if (st.isDirectory()) for (const c of await fs.promises.readdir(cur)) stack.push(path.join(cur, c));
        else total += st.size;
      } catch {
        /* vanished */
      }
    }
    out.set(p.replace(/\/$/, ''), total);
  }
  return out;
}

async function manifests(root: string): Promise<DiskReport['declared']> {
  let tracked: string[] = [];
  try {
    tracked = (await git(root, 'ls-files', '--', '*package.json', '*pyproject.toml', '*requirements*.txt', '*go.mod', '*Cargo.toml')).split('\n').filter(Boolean);
  } catch {
    return [];
  }
  // shallowest first; skip vendored / fixture / example manifests
  tracked = tracked
    .filter((f) => !/(^|\/)(node_modules|vendor|fixtures?|examples?|tests?)\//.test(f))
    .sort((x, y) => x.split('/').length - y.split('/').length)
    .slice(0, 24);
  const quoted = (s: string) => (s.match(/"[^"]+"/g) ?? []).length;
  const keys = (s: string) => (s.match(/^\s*[A-Za-z0-9_.-]+\s*=/gm) ?? []).length;
  const out: DiskReport['declared'] = [];
  for (const f of tracked) {
    const t = await fs.promises.readFile(path.join(root, f), 'utf8').catch(() => undefined);
    if (!t) continue;
    const base = f.split('/').pop()!;
    if (base === 'package.json') {
      try {
        const j = JSON.parse(t);
        out.push({ file: f, ecosystem: 'npm', deps: Object.keys(j.dependencies ?? {}).length, dev: Object.keys(j.devDependencies ?? {}).length });
      } catch {
        /* invalid json */
      }
    } else if (base === 'pyproject.toml') {
      const project = t.match(/\[project\][\s\S]*?\ndependencies\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? '';
      const poetry = t.match(/\[tool\.poetry\.dependencies\]([\s\S]*?)(\n\[|$)/)?.[1] ?? '';
      const optional = t.match(/\[project\.optional-dependencies\]([\s\S]*?)(\n\[[^\]\n]*\]\s*\n|$)/)?.[1] ?? '';
      out.push({ file: f, ecosystem: 'Python', deps: quoted(project) + keys(poetry), dev: quoted(optional) });
    } else if (base.startsWith('requirements')) {
      out.push({ file: f, ecosystem: 'Python', deps: t.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#') && !l.startsWith('-')).length, dev: 0 });
    } else if (base === 'go.mod') {
      out.push({ file: f, ecosystem: 'Go', deps: (t.match(/^\s+[^\s/]+\.[^\s]+\s+v/gm) ?? []).length, dev: 0 });
    } else if (base === 'Cargo.toml') {
      out.push({ file: f, ecosystem: 'Rust', deps: keys(t.match(/\[dependencies\]([\s\S]*?)(\n\[|$)/)?.[1] ?? ''), dev: keys(t.match(/\[dev-dependencies\]([\s\S]*?)(\n\[|$)/)?.[1] ?? '') });
    }
  }
  return out;
}

async function buildDisk(root: string): Promise<DiskReport> {
  const t0 = Date.now();
  let listed: string[] = [];
  try {
    const out = await git(root, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '--no-empty-directory');
    listed = out.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch {
    /* not a repo */
  }
  // keep folders and sizeable single files; very long lists are capped
  const entries = listed.slice(0, 3000).map((p) => p.replace(/\/$/, ''));
  const sizes = await du(root, entries);
  const items = entries.map((p) => ({ path: p, bytes: sizes.get(p) ?? 0, dir: listed.includes(p + '/'), group: groupOf(p) })).filter((x) => x.bytes > 0);
  const groups = new Map<string, { name: string; bytes: number; items: typeof items }>();
  for (const it of items) {
    const g = groups.get(it.group) ?? { name: it.group, bytes: 0, items: [] };
    g.bytes += it.bytes;
    g.items.push(it);
    groups.set(it.group, g);
  }
  // biggest packages inside the largest dependency folders
  const depDirs = items.filter((x) => x.group === 'Dependencies' && x.dir).sort((a, b) => b.bytes - a.bytes).slice(0, 3);
  const inside: DiskReport['inside'] = [];
  for (const d of depDirs) {
    let kids: string[] = [];
    try {
      const base = path.join(root, d.path);
      let names = await fs.promises.readdir(base);
      // python venvs keep packages under lib/pythonX/site-packages
      if (names.includes('lib') && !names.includes('package.json')) {
        const lib = path.join(base, 'lib');
        const py = (await fs.promises.readdir(lib).catch(() => [] as string[])).find((n) => n.startsWith('python'));
        if (py) {
          const sp = path.join(d.path, 'lib', py, 'site-packages');
          names = (await fs.promises.readdir(path.join(root, sp)).catch(() => [] as string[])).filter((n) => !n.endsWith('.dist-info') && !n.startsWith('_'));
          kids = names.map((n) => path.join(sp, n).replace(/\\/g, '/'));
        }
      }
      if (!kids.length) {
        const scoped: string[] = [];
        for (const n of names) {
          if (n.startsWith('@')) for (const m of await fs.promises.readdir(path.join(base, n)).catch(() => [] as string[])) scoped.push(`${n}/${m}`);
          else if (!n.startsWith('.')) scoped.push(n);
        }
        kids = scoped.map((n) => `${d.path}/${n}`);
      }
    } catch {
      continue;
    }
    const ks = await du(root, kids.slice(0, 1500));
    const top = [...ks].sort((a, b) => b[1] - a[1]).slice(0, 8);
    inside.push({ parent: d.path, items: top.map(([p, bytes]) => ({ name: p.slice(p.lastIndexOf('/') + 1), path: p, bytes })), count: kids.length });
  }
  let tracked = 0;
  try {
    tracked = (await git(root, 'ls-files', '-z')).split('\0').filter(Boolean).length;
  } catch {
    /* not a repo */
  }
  const order = ['Dependencies', 'Build output', 'Caches', 'Logs & data', 'Secrets & env', 'Other'];
  return {
    groups: [...groups.values()]
      .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
      .map((g) => ({ name: g.name, bytes: g.bytes, items: g.items.sort((a, b) => b.bytes - a.bytes).slice(0, 12).map(({ path: p, bytes, dir }) => ({ path: p, bytes, dir })), count: g.items.length })),
    total: items.reduce((a, x) => a + x.bytes, 0),
    inside,
    declared: await manifests(root),
    trackedFiles: tracked,
    took: Date.now() - t0,
    capped: listed.length > 3000,
  };
}
