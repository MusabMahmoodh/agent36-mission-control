import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import type { PlanLimit, UsageState } from '../shared/types';
import type { McpCall } from './mcp';

/**
 * Claude usage.
 *  - Plan limits (session / weekly / per-model %): Claude Code caches the /usage response in
 *    ~/.claude.json (cachedUsageUtilization). We read only that entry: percentages and reset times.
 *  - Token counts: read from every project's transcripts (*.jsonl under ~/.claude/projects), locally.
 *    Counted tokens = input + output + cache writes (cache reads excluded).
 */

const WEEK = 7 * 24 * 3600_000;
const WINDOW = 5 * 3600_000;

interface Entry {
  t: number;
  tok: number;
}

function configFile() {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  const candidates = [dir && path.join(dir, '.claude.json'), path.join(os.homedir(), '.claude.json')].filter(Boolean) as string[];
  return candidates.find((f) => fs.existsSync(f));
}

function limitLabel(l: any): string {
  if (l.kind === 'session') return 'Session (5hr)';
  if (l.kind === 'weekly_all') return 'Weekly (7 day)';
  const model = l.scope?.model?.display_name;
  if (model) return `Weekly ${model}`;
  const surface = l.scope?.surface?.display_name ?? l.scope?.surface;
  if (typeof surface === 'string') return `Weekly ${surface}`;
  return String(l.kind ?? 'Limit').replace(/_/g, ' ');
}

let cfgCache: { file: string; mtime: number; json: any } | undefined;
/** ~/.claude.json, parsed (re-read only when it changes). */
let cfgReadAt = 0;
export function readClaudeJson(): any {
  const f = configFile();
  if (!f) return undefined;
  try {
    const st = fs.statSync(f);
    // Claude Code rewrites this file often: re-read at most once a minute, and never a huge one
    if (st.size > 40 * 1024 * 1024) return cfgCache?.json;
    if (cfgCache?.file === f && (cfgCache.mtime === st.mtimeMs || Date.now() - cfgReadAt < 60_000)) return cfgCache.json;
    cfgReadAt = Date.now();
    cfgCache = { file: f, mtime: st.mtimeMs, json: JSON.parse(fs.readFileSync(f, 'utf8')) };
    return cfgCache.json;
  } catch {
    return cfgCache?.json;
  }
}

/** The plan limits Claude Code last fetched for /usage, or undefined. */
export function readPlan(): UsageState['plan'] {
  try {
    const c = readClaudeJson()?.cachedUsageUtilization;
    const u = c?.utilization;
    if (!u) return undefined;
    let limits: PlanLimit[] = [];
    if (Array.isArray(u.limits)) {
      limits = u.limits
        .filter((l: any) => typeof l?.percent === 'number')
        .map((l: any) => ({ label: limitLabel(l), percent: l.percent, resetsAt: l.resets_at ? Date.parse(l.resets_at) || undefined : undefined, severity: l.severity }));
    } else {
      // older shape: five_hour / seven_day / seven_day_<model>
      for (const [k, v] of Object.entries<any>(u)) {
        if (!v || typeof v.utilization !== 'number' || !/^(five_hour|seven_day)/.test(k)) continue;
        const label = k === 'five_hour' ? 'Session (5hr)' : k === 'seven_day' ? 'Weekly (7 day)' : `Weekly ${k.replace('seven_day_', '').replace(/^\w/, (x) => x.toUpperCase())}`;
        limits.push({ label, percent: v.utilization, resetsAt: v.resets_at ? Date.parse(v.resets_at) || undefined : undefined });
      }
    }
    return limits.length ? { limits, fetchedAt: Number(c.fetchedAtMs) || 0 } : undefined;
  } catch {
    return undefined;
  }
}

export class UsageScanner {
  private base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  private offsets = new Map<string, number>();
  private seen = new Set<string>();
  private entries: Entry[] = [];
  private busy = false;
  private toolSeen = new Set<string>();
  /** MCP tool calls per server (last 7 days of transcripts). */
  readonly mcp = new Map<string, McpCall>();

  async scan(): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    let changed = false;
    try {
      const cutoff = Date.now() - WEEK;
      let dirs: string[] = [];
      try {
        dirs = fs.readdirSync(this.base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(this.base, d.name));
      } catch {
        return false;
      }
      for (const dir of dirs) {
        let files: string[] = [];
        try {
          files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
        } catch {
          continue;
        }
        for (const f of files) {
          const file = path.join(dir, f);
          let st: fs.Stats;
          try {
            st = fs.statSync(file);
          } catch {
            continue;
          }
          if (st.mtimeMs < cutoff) continue;
          const prev = this.offsets.get(file) ?? 0;
          if (prev === st.size) continue;
          const start = prev > st.size ? 0 : prev;
          const end = await this.read(file, start, st.size);
          this.offsets.set(file, end);
          changed = true;
        }
      }
      const keep = Date.now() - WEEK;
      if (this.entries.length && this.entries[0].t < keep) this.entries = this.entries.filter((e) => e.t >= keep);
    } finally {
      this.busy = false;
    }
    return changed;
  }

  /** Reads complete lines in [start, size); returns the offset after the last complete line. */
  private read(file: string, start: number, size: number): Promise<number> {
    return new Promise((resolve) => {
      let pos = start;
      const stream = fs.createReadStream(file, { start, end: size - 1, encoding: 'utf8' });
      const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
      let lastComplete = start;
      rl.on('line', (line) => {
        pos += Buffer.byteLength(line, 'utf8') + 1;
        if (pos <= size) lastComplete = pos;
        // only assistant records with token usage or MCP calls; never parse giant lines
        if (line.length > 1_500_000 || !line.includes('"assistant"') || !(line.includes('"usage"') || line.includes('"mcp__'))) return;
        try {
          this.ingest(JSON.parse(line));
        } catch {
          /* partial or malformed line */
        }
      });
      rl.on('close', () => resolve(Math.min(lastComplete, size)));
      stream.on('error', () => resolve(start));
    });
  }

  private ingest(r: any) {
    const m = r?.message;
    const u = m?.usage;
    if (r.type !== 'assistant' || !r.timestamp) return;
    this.mcpCalls(r);
    if (!u) return;
    const key = `${m.id ?? ''}:${r.requestId ?? r.uuid ?? ''}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const t = Date.parse(r.timestamp);
    if (Number.isNaN(t) || t < Date.now() - WEEK) return;
    const tok = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0);
    if (!tok) return;
    this.entries.push({ t, tok });
  }

  /** Count mcp__<server>__<tool> calls (deduplicated by tool_use id). */
  private mcpCalls(r: any) {
    const t = Date.parse(r.timestamp);
    if (Number.isNaN(t) || t < Date.now() - WEEK) return;
    for (const p of r.message?.content ?? []) {
      if (p?.type !== 'tool_use' || typeof p.name !== 'string' || !p.name.startsWith('mcp__')) continue;
      if (p.id) {
        if (this.toolSeen.has(p.id)) continue;
        this.toolSeen.add(p.id);
      }
      const rest = p.name.slice(5);
      const i = rest.indexOf('__');
      const server = i > 0 ? rest.slice(0, i) : rest;
      const tool = i > 0 ? rest.slice(i + 2) : '';
      let c = this.mcp.get(server);
      if (!c) this.mcp.set(server, (c = { calls: 0, last: 0, tools: new Map() }));
      c.calls++;
      c.last = Math.max(c.last, t);
      if (tool) c.tools.set(tool, (c.tools.get(tool) ?? 0) + 1);
    }
  }

  snapshot(): UsageState {
    const now = Date.now();
    const list = this.entries.filter((e) => e.t >= now - WEEK).sort((a, b) => a.t - b.t);
    // current 5-hour window
    let winStart = 0;
    for (const e of list) if (!winStart || e.t >= winStart + WINDOW) winStart = e.t;
    const inWindow = winStart && now < winStart + WINDOW;
    const session = inWindow ? list.filter((e) => e.t >= winStart).reduce((a, e) => a + e.tok, 0) : 0;
    const daily = new Array(7).fill(0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (const e of list) {
      const d = 6 - Math.floor((today.getTime() + 86400_000 - 1 - e.t) / 86400_000);
      if (d >= 0 && d < 7) daily[d] += e.tok;
    }
    return {
      plan: readPlan(),
      available: list.length > 0,
      session,
      sessionResetsAt: inWindow ? winStart + WINDOW : undefined,
      week: list.reduce((a, e) => a + e.tok, 0),
      daily,
      messages: list.length,
    };
  }
}
