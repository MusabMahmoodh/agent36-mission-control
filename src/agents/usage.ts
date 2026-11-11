import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as readline from 'readline';
import type { UsageState } from '../shared/types';

/**
 * Token usage across every Claude Code project on this machine, read from the local transcripts
 * (~/.claude/projects/**\/*.jsonl). Nothing leaves the machine and no credentials are touched.
 *
 * Counted tokens = input + output + cache writes (cache reads are excluded: they are cheap and would
 * dwarf everything else). The "session" is Claude's 5-hour window: it starts with the first message
 * after the previous window ended.
 */

const WEEK = 7 * 24 * 3600_000;
const WINDOW = 5 * 3600_000;

interface Entry {
  t: number;
  tok: number;
  premium: boolean;
}

export interface UsageLimits {
  session: number;
  week: number;
  premium: number;
}

export class UsageScanner {
  private base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  private offsets = new Map<string, number>();
  private seen = new Set<string>();
  private entries: Entry[] = [];
  private busy = false;
  private premiumSeen = new Set<string>();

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
        if (!line.includes('"usage"') || !line.includes('"assistant"')) return;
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
    if (r.type !== 'assistant' || !u || !r.timestamp) return;
    const key = `${m.id ?? ''}:${r.requestId ?? r.uuid ?? ''}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const t = Date.parse(r.timestamp);
    if (Number.isNaN(t) || t < Date.now() - WEEK) return;
    const tok = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0);
    if (!tok) return;
    const model = String(m.model || '').toLowerCase();
    const premium = /opus|fable/.test(model);
    if (premium) this.premiumSeen.add(model.includes('fable') ? 'Fable' : 'Opus');
    this.entries.push({ t, tok, premium });
  }

  snapshot(limits: UsageLimits): UsageState {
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
      available: list.length > 0,
      session,
      sessionResetsAt: inWindow ? winStart + WINDOW : undefined,
      week: list.reduce((a, e) => a + e.tok, 0),
      premiumWeek: list.filter((e) => e.premium).reduce((a, e) => a + e.tok, 0),
      premiumLabel: [...this.premiumSeen].sort().reverse().join('/') || 'Opus',
      limits,
      daily,
      messages: list.length,
    };
  }
}
