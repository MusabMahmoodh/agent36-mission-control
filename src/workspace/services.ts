import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';
import { promises as dns } from 'dns';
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

/** Custom checks get the project's .env values, so `psql "$DATABASE_URL" -c "select 1"` just works. */
export function runCheck(command: string, cwd: string): Promise<HealthResult> {
  const t = Date.now();
  const env = { ...process.env };
  for (const [k, v] of readEnv(cwd)) if (env[k] === undefined) env[k] = v.value;
  return new Promise((resolve) =>
    exec(command, { cwd, env, timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const last = (s: string) => s.trim().split(/\r?\n/).filter(Boolean).pop()?.slice(0, 160);
      resolve(err ? { state: 'down', ms: Date.now() - t, note: last(String(stderr)) || last(String(stdout)) || err.message.slice(0, 160) } : { state: 'up', ms: Date.now() - t, note: last(String(stdout)) });
    }),
  );
}

export const serviceId = (c: ServiceConfig, i: number) => `${i}:${c.name}`;

// ───────────────────────── databases: the config names an env variable; its value (with credentials) never leaves this file
const ENV_FILES = ['.env.local', '.env', '.env.development.local', '.env.development', '.env.production.local', '.env.production'];
let envCache: { root: string; at: number; map: Map<string, { value: string; file: string }> } | undefined;

/** Variables from the project's .env files (root first, then one level of sub-folders). Example files are skipped: their values aren't real. */
export function readEnv(root: string): Map<string, { value: string; file: string }> {
  if (envCache && envCache.root === root && Date.now() - envCache.at < 20_000) return envCache.map;
  const map = new Map<string, { value: string; file: string }>();
  for (const d of ['', ...safeDirs(root)])
    for (const f of ENV_FILES) {
      const rel = path.join(d, f).replace(/\\/g, '/');
      for (const line of readSafe(path.join(root, d, f)).split(/\r?\n/)) {
        const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
        if (!m || map.has(m[1])) continue;
        let v = m[2].trim();
        if (/^["']/.test(v)) v = v.slice(1, v.indexOf(v[0], 1) > 0 ? v.indexOf(v[0], 1) : undefined);
        else v = v.replace(/\s+#.*$/, '');
        if (v) map.set(m[1], { value: v, file: rel });
      }
    }
  envCache = { root, at: Date.now(), map };
  return map;
}

const DB_PORTS: Record<string, [string, number]> = {
  postgres: ['PostgreSQL', 5432], postgresql: ['PostgreSQL', 5432], mysql: ['MySQL', 3306], mariadb: ['MariaDB', 3306],
  mongodb: ['MongoDB', 27017], 'mongodb+srv': ['MongoDB', 27017], redis: ['Redis', 6379], rediss: ['Redis', 6380],
  sqlserver: ['SQL Server', 1433], mssql: ['SQL Server', 1433], amqp: ['RabbitMQ', 5672], amqps: ['RabbitMQ', 5671],
  cockroachdb: ['CockroachDB', 26257], clickhouse: ['ClickHouse', 8443], libsql: ['Turso', 443], neo4j: ['Neo4j', 7687], 'neo4j+s': ['Neo4j', 7687],
};
const PORT_KIND: Record<number, string> = { 5432: 'PostgreSQL', 6543: 'PostgreSQL', 3306: 'MySQL', 27017: 'MongoDB', 6379: 'Redis', 1433: 'SQL Server', 5672: 'RabbitMQ', 26257: 'CockroachDB' };

export interface DbTarget {
  kind: string;
  /** host:port or the HTTPS origin: shown in the dashboard (no credentials) */
  target: string;
  how: 'tcp' | 'supabase' | 'file' | 'srv';
  host?: string;
  port?: number;
  url?: string;
  key?: string;
  error?: string;
}

/** Where a database variable points, without exposing credentials. */
export function resolveDb(root: string, envName: string): DbTarget {
  const env = readEnv(root);
  const e = env.get(envName) ?? (process.env[envName] ? { value: process.env[envName]!, file: 'environment' } : undefined);
  if (!e) return { kind: 'database', target: envName, how: 'tcp', error: `${envName} isn't set in this project's .env files` };
  const v = e.value;
  // Supabase: its URL + any of its keys → the auth health endpoint
  if (/supabase/i.test(envName) || /\.supabase\.(co|in)\b/.test(v)) {
    const origin = v.replace(/^(https?:\/\/[^/]+).*$/, '$1');
    // a key from the same .env file (a mobile app's Supabase has its own keys)
    const keys = [...env.entries()].filter(([, x]) => x.file === e.file).map(([k]) => k);
    const keyName = keys.find((k) => /SUPABASE.*(ANON|PUBLISHABLE)/i.test(k)) ?? keys.find((k) => /SUPABASE.*(KEY|SECRET)/i.test(k));
    return { kind: 'Supabase', target: origin.replace(/^https?:\/\//, ''), how: 'supabase', url: origin, key: keyName ? env.get(keyName)!.value : undefined };
  }
  const m = v.match(/^([a-z][a-z0-9+]*):\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^:/?#,]+)(?::(\d+))?/i);
  if (m) {
    const scheme = m[1].toLowerCase();
    const [kind, def] = DB_PORTS[scheme] ?? DB_PORTS[scheme.split('+')[0]] ?? [scheme, 0];
    const port = Number(m[3]) || def;
    if (!port) return { kind, target: m[2], how: 'tcp', error: `unknown default port for ${scheme}://, add one to the URL` };
    return { kind, target: `${m[2]}:${port}`, how: scheme.endsWith('+srv') ? 'srv' : 'tcp', host: m[2].replace(/^\[|\]$/g, ''), port };
  }
  if (/^(file:|sqlite:)/i.test(v) || /\.(db|sqlite3?)$/i.test(v)) {
    const p = v.replace(/^(file:|sqlite:)(\/\/)?/i, '');
    return { kind: 'SQLite', target: p, how: 'file', url: path.resolve(root, p) };
  }
  // DB_HOST + DB_PORT style
  const prefix = envName.replace(/(HOST|HOSTNAME|SERVER)$/i, '');
  const port = Number(env.get(`${prefix}PORT`)?.value) || 0;
  const kind = PORT_KIND[port] ?? (/PG|POSTGRES/i.test(envName) ? 'PostgreSQL' : /MYSQL/i.test(envName) ? 'MySQL' : /MONGO/i.test(envName) ? 'MongoDB' : /REDIS/i.test(envName) ? 'Redis' : 'database');
  const def = port || { PostgreSQL: 5432, MySQL: 3306, MongoDB: 27017, Redis: 6379 }[kind] || 0;
  if (!def) return { kind, target: v, how: 'tcp', error: `no port: set ${prefix}PORT` };
  return { kind, target: `${v}:${def}`, how: 'tcp', host: v, port: def };
}

function tcpConnect(host: string, port: number, timeout = 6000): Promise<number> {
  const t = Date.now();
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const done = (err?: Error) => {
      sock.destroy();
      if (err) reject(err);
      else resolve(Date.now() - t);
    };
    sock.setTimeout(timeout, () => done(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    sock.once('connect', () => done());
    sock.once('error', done);
  });
}

/** Can the app reach its database? TCP connect (no login) for servers, the health endpoint for Supabase, the file for SQLite. */
export async function dbProbe(root: string, envName: string): Promise<HealthResult & { kind?: string; target?: string }> {
  const d = resolveDb(root, envName);
  const base = { kind: d.kind, target: d.target };
  if (d.error) return { ...base, state: 'down', note: d.error };
  const t = Date.now();
  try {
    if (d.how === 'file') {
      const st = fs.statSync(d.url!);
      return { ...base, state: 'up', ms: 0, note: `${(st.size / 1048576).toFixed(1)} MB` };
    }
    if (d.how === 'supabase') {
      const r = await probe(`${d.url}/auth/v1/health`, 200, undefined, d.key ? { apikey: d.key } : undefined);
      return { ...base, ...r, note: r.state === 'up' ? undefined : r.code === 401 && !d.key ? 'reachable, but no Supabase key in .env to check with' : r.note };
    }
    let host = d.host!;
    let port = d.port!;
    if (d.how === 'srv') {
      const srv = await dns.resolveSrv(`_mongodb._tcp.${host}`);
      if (!srv.length) throw Object.assign(new Error('no SRV records'), { code: 'ENOTFOUND' });
      host = srv[0].name;
      port = srv[0].port;
    }
    const ms = await tcpConnect(host, port);
    return { ...base, state: 'up', ms, note: 'reachable (port open)' };
  } catch (e: any) {
    const c = String(e?.code ?? e?.message ?? e);
    const note = /ENOTFOUND|ENODATA/.test(c) ? 'host not found (DNS)' : c === 'ECONNREFUSED' ? 'connection refused: is it running?' : c === 'ETIMEDOUT' ? 'no answer (firewall, VPN or IP allow-list?)' : c === 'ENOENT' ? 'database file not found' : c.slice(0, 120);
    return { ...base, state: 'down', ms: Date.now() - t, note };
  }
}

/** Env variables that look like a database connection: offered in the editor and used for proposals. */
export function dbCandidates(root: string): { name: string; kind: string; target: string; file: string }[] {
  const out: { name: string; kind: string; target: string; file: string }[] = [];
  const seen = new Set<string>();
  for (const [name, e] of readEnv(root)) {
    const looks =
      /^[a-z][a-z0-9+]*:\/\//i.test(e.value) && Object.keys(DB_PORTS).includes(e.value.split(':')[0].toLowerCase())
        ? true
        : /SUPABASE_URL$/i.test(name) || /^(DB|DATABASE|PG|POSTGRES|MYSQL|MONGO|REDIS)_?(HOST|HOSTNAME|SERVER)$/i.test(name) || /^(DATABASE|DB)_(PATH|FILE)$/i.test(name);
    if (!looks) continue;
    const d = resolveDb(root, name);
    if (d.error || seen.has(d.target)) continue;
    seen.add(d.target);
    out.push({ name, kind: d.kind, target: d.target, file: e.file });
  }
  return out.slice(0, 6);
}

/** Health checks and custom commands on their own intervals; results are kept with a short history. */
export class ServiceMonitor {
  private states = new Map<string, Pick<ServiceState, 'health' | 'check' | 'db' | 'dbInfo'>>();
  private due = new Map<string, number>();
  private busy = new Set<string>();

  constructor(private root: string, private trusted: () => boolean, private onChange: (id: string, kind: 'health' | 'check' | 'db', prev: string | undefined, now: HealthResult) => void) {}

  get(id: string) {
    return this.states.get(id) ?? {};
  }

  /** Run whatever is due (call every few seconds). */
  async tick(services: ServiceConfig[], force = false) {
    const now = Date.now();
    await Promise.all(
      services.map(async (c, i) => {
        const id = serviceId(c, i);
        const jobs: ['health' | 'check' | 'db', number, () => Promise<HealthResult>][] = [];
        if (c.db?.env)
          jobs.push(['db', Math.max(30, c.db.every ?? 120), async () => {
            const r = await dbProbe(this.root, c.db!.env);
            const st = this.states.get(id) ?? {};
            st.dbInfo = { kind: r.kind ?? 'database', target: r.target ?? c.db!.env };
            this.states.set(id, st);
            return r;
          }]);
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
      // the app's own URLs (API_URL, NEXT_PUBLIC_APP_URL…), not a vendor's (NOMUPAY_BASE_URL)
      for (const m of t.matchAll(/^\s*((?:NEXT_PUBLIC_|VITE_|REACT_APP_|PUBLIC_|EXPO_PUBLIC_|NUXT_PUBLIC_)?(?:API|APP|SITE|SERVER|BACKEND|BASE|WEB|FRONTEND)(?:_BASE)?_URL)\s*=\s*["']?(https:\/\/[^\s"'#]+)/gm)) {
        const u = m[2].replace(/\/+$/, '');
        // placeholders and dev tunnels aren't where the app lives
        if (/example|localhost|127\.0\.0\.1|your-|xxx|ngrok|loca\.lt|trycloudflare|\.local\b/i.test(u)) continue;
        if (!urls.has(u)) urls.set(u, `${path.join(d, e).replace(/\\/g, '/')}: ${m[1]}`);
      }
    }
  const hasHealthRoute = dirs.some((d) => /\.(get|route)\(\s*["'`]\/health["'`]/.test(readSafe(path.join(root, d, 'src', 'index.ts')) + readSafe(path.join(root, d, 'src', 'app.ts')) + readSafe(path.join(root, d, 'src', 'server.ts'))));
  for (const [u, why] of urls) {
    const origin = u.replace(/^(https:\/\/[^/]+).*$/, '$1');
    if (/(APP|SITE|WEB|FRONTEND)_URL/.test(why)) {
      // the web app itself: attach to a platform deploy (Netlify/Vercel…) or its own service
      const target = out.find((p) => p.deploy && p.deploy.type !== 'github-workflow' && !p.health);
      if (target) {
        target.health = { url: origin, expect: 200 };
        target.why.push(why);
      } else if (!out.some((p) => p.health?.url.startsWith(origin))) out.push({ name: `Web app (${new URL(origin).hostname})`, kind: 'web', health: { url: origin, expect: 200 }, why: [why] });
      continue;
    }
    const health = hasHealthRoute ? `${origin}/health` : u;
    const target = out.find((p) => p.deploy?.type === 'github-workflow' && !p.health);
    if (target) {
      target.health = { url: health, expect: 200, contains: hasHealthRoute ? 'healthy' : undefined };
      target.why.push(why);
    } else out.push({ name: `API (${new URL(origin).hostname})`, kind: 'api', health: { url: health, expect: 200 }, why: [why] });
  }
  // databases (the config keeps only the variable name)
  for (const d of dbCandidates(root).slice(0, 3)) {
    const dir = d.file.includes('/') ? d.file.split('/')[0] : '';
    out.push({ name: `Database (${d.kind}${dir ? ` · ${dir}` : ''})`, kind: 'db', db: { env: d.name }, why: [`${d.file}: ${d.name}`] });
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
