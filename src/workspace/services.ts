import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import type { Health, ServiceConfig, ServiceState } from '../shared/types';

/**
 * Services: the things a project runs, each answering three questions.
 *   ships with  → the pipeline that deploys it (a workflow, Netlify / Vercel / Render) → "did my change ship?"
 *   lives at    → a health URL, checked on an interval                                  → "is it up right now?"
 *   check       → any shell command (exit 0 = up), for what HTTP can't see             → custom checks
 * Configured in .mission-control.json "services" (proposed automatically, editable in the dashboard).
 */

const HISTORY = 30;

export interface HealthResult {
  state: 'up' | 'down';
  code?: number;
  ms?: number;
  note?: string;
}

export async function probe(url: string, expect = 200, contains?: string, headers?: Record<string, string>): Promise<HealthResult> {
  const t = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'agent36-mission-control', ...(headers ?? {}) }, signal: ctl.signal, redirect: 'follow' });
    const ms = Date.now() - t;
    const body = contains ? (await r.text()).slice(0, 200_000) : '';
    if (r.status !== expect) return { state: 'down', code: r.status, ms, note: `HTTP ${r.status} (expected ${expect})` };
    if (contains && !body.includes(contains)) return { state: 'down', code: r.status, ms, note: `response doesn't contain "${contains}"` };
    return { state: 'up', code: r.status, ms };
  } catch (e: any) {
    const msg = e?.name === 'AbortError' ? 'timed out after 10 s' : String(e?.cause?.code ?? e?.code ?? e?.message ?? e);
    return { state: 'down', ms: Date.now() - t, note: msg.includes('ENOTFOUND') ? 'host not found (DNS)' : msg.includes('ECONNREFUSED') ? 'connection refused' : msg };
  } finally {
    clearTimeout(timer);
  }
}

export function runCheck(command: string, cwd: string): Promise<HealthResult> {
  const t = Date.now();
  return new Promise((resolve) =>
    exec(command, { cwd, timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const last = (s: string) => s.trim().split(/\r?\n/).filter(Boolean).pop()?.slice(0, 160);
      resolve(err ? { state: 'down', ms: Date.now() - t, note: last(String(stderr)) || last(String(stdout)) || err.message.slice(0, 160) } : { state: 'up', ms: Date.now() - t, note: last(String(stdout)) });
    }),
  );
}

export const serviceId = (c: ServiceConfig, i: number) => `${i}:${c.name}`;

/** Health checks and custom commands on their own intervals; results are kept with a short history. */
export class ServiceMonitor {
  private states = new Map<string, Pick<ServiceState, 'health' | 'check'>>();
  private due = new Map<string, number>();
  private busy = new Set<string>();

  constructor(private root: string, private trusted: () => boolean, private onChange: (id: string, kind: 'health' | 'check', prev: string | undefined, now: HealthResult) => void) {}

  get(id: string) {
    return this.states.get(id) ?? {};
  }

  /** Run whatever is due (call every few seconds). */
  async tick(services: ServiceConfig[], force = false) {
    const now = Date.now();
    await Promise.all(
      services.map(async (c, i) => {
        const id = serviceId(c, i);
        const jobs: ['health' | 'check', number, () => Promise<HealthResult>][] = [];
        if (c.health?.url) jobs.push(['health', Math.max(15, c.health.every ?? 60), () => probe(c.health!.url, c.health!.expect ?? 200, c.health!.contains, c.health!.headers)]);
        if (c.check?.command && this.trusted()) jobs.push(['check', Math.max(30, c.check.every ?? 300), () => runCheck(c.check!.command, this.root)]);
        for (const [kind, every, run] of jobs) {
          const key = `${id}#${kind}`;
          if (this.busy.has(key) || (!force && (this.due.get(key) ?? 0) > now)) continue;
          this.busy.add(key);
          this.due.set(key, now + every * 1000);
          try {
            const r = await run();
            const st = this.states.get(id) ?? {};
            const prev = st[kind];
            const changed = prev?.state !== r.state;
            const hist = [...(prev?.history ?? []), r.state === 'up' ? (r.ms ?? 0) : -1].slice(-HISTORY);
            st[kind] = { state: r.state, code: r.code, ms: r.ms, note: r.note, checkedAt: Date.now(), since: changed ? Date.now() : (prev?.since ?? Date.now()), history: hist, uptime: Math.round((hist.filter((x) => x >= 0).length / hist.length) * 100) };
            this.states.set(id, st);
            if (changed) this.onChange(id, kind, prev?.state, r);
          } finally {
            this.busy.delete(key);
          }
        }
      }),
    );
  }

  /** Forget results for services that no longer exist. */
  prune(ids: string[]) {
    for (const k of this.states.keys()) if (!ids.includes(k)) this.states.delete(k);
  }
}

// ───────────────────────── detection: propose services from what the repo already contains
export interface Proposal extends ServiceConfig {
  why: string[];
}

const readSafe = (f: string) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

export function detectServices(root: string): Proposal[] {
  const out: Proposal[] = [];
  // deploy workflows (GitHub Actions)
  const wfDir = path.join(root, '.github', 'workflows');
  let wfs: string[] = [];
  try {
    wfs = fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f));
  } catch {
    /* none */
  }
  for (const f of wfs) {
    const t = readSafe(path.join(wfDir, f));
    const active = t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const name = active.match(/^name:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? f;
    if (!/deploy|release|publish|ship/i.test(`${name} ${f}`) && !/^\s+environment:/m.test(active)) continue;
    if (!/^on:|^"on":|^'on':/m.test(active)) continue; // commented-out workflow
    const branch = active.match(/branches:\s*\n\s*-\s*["']?([\w./-]+)/)?.[1] ?? active.match(/branches:\s*\[\s*["']?([\w./-]+)/)?.[1];
    // 'Deploy via PM2' -> 'Server (PM2)'; 'Deploy web app' -> 'web app'
    const rest = name.replace(/^(deploy|release|publish|ship)(\s+(via|to|with))?\s*/i, '').trim();
    const label = !rest ? name : /^(pm2|docker|ssh|vm|k8s|kubernetes|helm|ec2|server|aws|gcp|azure)$/i.test(rest) ? `Server (${rest})` : rest;
    out.push({ name: label, deploy: { type: 'github-workflow', workflow: name, branch }, why: [`.github/workflows/${f}`] });
  }
  // hosting platforms
  for (const [file, type, label] of [
    ['netlify.toml', 'netlify', 'Netlify site'],
    ['vercel.json', 'vercel', 'Vercel project'],
    ['render.yaml', 'render', 'Render service'],
  ] as const)
    if (fs.existsSync(path.join(root, file))) out.push({ name: label, deploy: { type }, why: [file] });
  // live URLs: *_URL values in env files that look like a public API, plus a /health route if the server has one
  const envFiles = ['.env', '.env.production', '.env.example', '.env.local'];
  const dirs = ['', ...safeDirs(root)];
  const urls = new Map<string, string>();
  for (const d of dirs)
    for (const e of envFiles) {
      const t = readSafe(path.join(root, d, e));
      for (const m of t.matchAll(/^\s*([A-Z0-9_]*(?:API|SERVER|BACKEND|BASE)[A-Z0-9_]*URL)\s*=\s*["']?(https:\/\/[^\s"'#]+)/gm)) {
        const u = m[2].replace(/\/+$/, '');
        if (/example|localhost|127\.0\.0\.1|your-|xxx/i.test(u)) continue;
        if (!urls.has(u)) urls.set(u, `${path.join(d, e).replace(/\\/g, '/')}: ${m[1]}`);
      }
    }
  const hasHealthRoute = dirs.some((d) => /\.(get|route)\(\s*["'`]\/health["'`]/.test(readSafe(path.join(root, d, 'src', 'index.ts')) + readSafe(path.join(root, d, 'src', 'app.ts')) + readSafe(path.join(root, d, 'src', 'server.ts'))));
  for (const [u, why] of urls) {
    const origin = u.replace(/^(https:\/\/[^/]+).*$/, '$1');
    const health = hasHealthRoute ? `${origin}/health` : u;
    const target = out.find((p) => p.deploy?.type === 'github-workflow' && !p.health);
    if (target) {
      target.health = { url: health, expect: 200, contains: hasHealthRoute ? 'healthy' : undefined };
      target.why.push(why);
    } else out.push({ name: new URL(origin).hostname, health: { url: health, expect: 200 }, why: [why] });
  }
  return out;
}

function safeDirs(root: string): string[] {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !/^(node_modules|dist|build|out|vendor|docs?)$/.test(d.name))
      .map((d) => d.name)
      .slice(0, 40);
  } catch {
    return [];
  }
}

export const toHealthState = (s?: string): Health => (s === 'up' ? 'ok' : s === 'down' ? 'fail' : 'unknown');
