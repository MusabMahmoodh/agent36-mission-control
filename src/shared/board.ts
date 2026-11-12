// The Sessions board (the view the dashboard turns into when the panel is narrow, e.g. beside a Claude tab)
// answers one question per session: how is it doing? This is the pure part: ranking, stall detection,
// pace and diff size. The webview draws it (webview/board.ts).
import type { AgentSession, FileActivity } from './types';

/** What a session needs from you right now, most urgent first. */
export type Attention = 'needs-you' | 'stalled' | 'quiet' | 'working' | 'background' | 'idle' | 'done';

export interface Assessment {
  attention: Attention;
  /** Sort key: lower comes first. */
  rank: number;
  /** ms since the last sign of life. */
  quietMs: number;
  /** Tool calls per minute over the last 5 minutes, and how that compares with the 5 before. */
  pace: number;
  trend: 'up' | 'down' | 'flat' | 'none';
  /** The agent's own plan, when it wrote one. */
  steps: { done: number; total: number; pct: number; current?: string; next?: string } | null;
}

/** A working agent with no tool call for this long is "quiet"; for this long it is probably stuck. */
export const QUIET_MS = 3 * 60_000;
export const STALL_MS = 10 * 60_000;

const RANK: Record<Attention, number> = { 'needs-you': 0, stalled: 1, quiet: 2, working: 3, background: 4, idle: 5, done: 6 };

export function assess(a: AgentSession, now = Date.now()): Assessment {
  const last = Date.parse(a.lastActivity) || Date.parse(a.events[0]?.ts ?? '') || Date.parse(a.startedAt) || now;
  const quietMs = Math.max(0, now - last);
  let attention: Attention;
  if (a.status === 'done') attention = 'done';
  else if (a.status === 'waiting') attention = 'needs-you';
  else if (a.status === 'idle') attention = 'idle';
  // Claude ended its turn on purpose and a background task will wake it: silence is expected
  else if (a.bgTasks && a.statusNote) attention = 'background';
  else if (quietMs >= STALL_MS) attention = 'stalled';
  else if (quietMs >= QUIET_MS) attention = 'quiet';
  else attention = 'working';

  const spark = a.spark ?? [];
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const recent = spark.slice(-5);
  const before = spark.slice(-10, -5);
  const pace = avg(recent);
  let trend: Assessment['trend'] = 'none';
  if (before.length === 5) {
    const prev = avg(before);
    if (pace === 0 && prev === 0) trend = 'none';
    else if (pace > prev * 1.25) trend = 'up';
    else if (pace < prev * 0.75) trend = 'down';
    else trend = 'flat';
  }

  const todos = a.todos ?? [];
  let steps: Assessment['steps'] = null;
  if (todos.length) {
    const done = todos.filter((t) => t.status === 'completed').length;
    const cur = todos.find((t) => t.status === 'in_progress');
    const next = todos.find((t) => t.status === 'pending' && t !== cur);
    steps = { done, total: todos.length, pct: Math.round((done / todos.length) * 100), current: cur ? cur.activeForm || cur.content : undefined, next: next?.content };
  }
  return { attention, rank: RANK[attention], quietMs, pace, trend, steps };
}

/** Most urgent first; within a group the most recently active first. */
export function rankSessions<T extends AgentSession>(list: T[], now = Date.now()): T[] {
  return list
    .map((a) => ({ a, x: assess(a, now) }))
    .sort((p, q) => p.x.rank - q.x.rank || q.a.lastActivity.localeCompare(p.a.lastActivity))
    .map((p) => p.a);
}

/** Lines added / removed across the files this session touched (only the ones git knows about). */
export function diffFor(a: AgentSession, files: FileActivity[]) {
  const mine = new Set(a.filesTouched);
  let added = 0;
  let removed = 0;
  let known = 0;
  for (const f of files) {
    if (!mine.has(f.path)) continue;
    known++;
    added += f.added;
    removed += f.removed;
  }
  return { added, removed, known };
}

export function fmtPace(n: number) {
  if (n <= 0) return '0/min';
  if (n < 1) return '<1/min';
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)}/min`;
}

export function fmtDur(ms: number) {
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.round(h / 24)}d`;
}
