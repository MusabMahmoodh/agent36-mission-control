import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AgentEvent, AgentSession, AgentTodo } from '../shared/types';
import { relTo } from '../util';

/**
 * Watches Claude Code session transcripts (~/.claude/projects/<encoded-cwd>/*.jsonl).
 * Works for both the Claude Code VS Code extension and the CLI, with zero setup.
 * Optional hook events (see hooks.ts) add real-time "needs you" status.
 */

const MAX_EVENTS = 40;
const BOOTSTRAP_BYTES = 400_000;
const LOOKBACK_MS = 3 * 24 * 3600_000;

interface Internal extends AgentSession {
  lastStopReason?: string;
  lastRecordAt: number;
  waitingAt?: number;
  hookAt?: number;
  files: Set<string>;
  times: number[];
}

const SPARK_MIN = 20;

/** Read the agent's plan from TodoWrite / TaskCreate / TaskUpdate tool calls. */
function applyPlan(s: Internal, tool: string, input: any) {
  if (!input || typeof input !== 'object') return;
  const st = (v: unknown): AgentTodo['status'] => (v === 'completed' || v === 'in_progress' ? v : 'pending');
  if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    s.todos = input.todos
      .filter((t: any) => t && (t.content || t.subject))
      .slice(0, 30)
      .map((t: any) => ({ content: String(t.content ?? t.subject).slice(0, 140), status: st(t.status), activeForm: t.activeForm ? String(t.activeForm).slice(0, 140) : undefined }));
  } else if (tool === 'TaskCreate' && (input.subject || input.description)) {
    s.todos = [...(s.todos ?? []), { content: String(input.subject ?? input.description).slice(0, 140), status: 'pending' as const, activeForm: input.activeForm ? String(input.activeForm).slice(0, 140) : undefined }].slice(-30);
  } else if (tool === 'TaskUpdate' && s.todos && input.taskId !== undefined && input.status) {
    const t = s.todos[Number(input.taskId) - 1];
    if (t) t.status = input.status === 'deleted' ? 'completed' : st(input.status);
  }
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'str_replace_based_edit_tool', 'apply_patch']);

function kindOf(tool: string): AgentEvent['kind'] {
  if (EDIT_TOOLS.has(tool)) return 'edit';
  if (/^(Read|NotebookRead)$/.test(tool)) return 'read';
  if (/^(Glob|Grep|LS|ToolSearch)$/.test(tool)) return 'search';
  if (/^(Bash|PowerShell|BashOutput|KillShell|Monitor)$/.test(tool)) return 'run';
  if (/^Web/.test(tool)) return 'web';
  if (/^(Task|Agent|TodoWrite|TaskCreate|TaskUpdate)$/.test(tool)) return 'task';
  return 'other';
}

function targetOf(input: any): string {
  if (!input || typeof input !== 'object') return '';
  const v =
    input.file_path ?? input.notebook_path ?? input.path ?? input.description ?? input.command ?? input.pattern ??
    input.url ?? input.query ?? input.prompt ?? input.subject ?? '';
  return String(v).replace(/\s+/g, ' ').slice(0, 160);
}

export function encodeProjectDir(p: string): string {
  return p.replace(/[^a-zA-Z0-9]/g, '-');
}

export class ClaudeWatcher {
  private sessions = new Map<string, Internal>();
  private offsets = new Map<string, number>();
  private partial = new Map<string, string>();
  private base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  private polling = false;

  constructor(private root: string | undefined, private onChange: () => void) {}

  private dirs(): string[] {
    if (!this.root) return [];
    const prefix = encodeProjectDir(this.root).toLowerCase();
    try {
      return fs
        .readdirSync(this.base, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.toLowerCase().startsWith(prefix))
        .map((d) => path.join(this.base, d.name));
    } catch {
      return [];
    }
  }

  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    let changed = false;
    try {
      const cutoff = Date.now() - LOOKBACK_MS;
      for (const dir of this.dirs()) {
        let entries: string[] = [];
        try {
          entries = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
        } catch {
          continue;
        }
        for (const f of entries) {
          const file = path.join(dir, f);
          let st: fs.Stats;
          try {
            st = fs.statSync(file);
          } catch {
            continue;
          }
          if (st.mtimeMs < cutoff) continue;
          const prev = this.offsets.get(file);
          if (prev !== undefined && prev >= st.size) {
            if (prev > st.size) this.offsets.set(file, 0); // truncated
            continue;
          }
          const start = prev ?? Math.max(0, st.size - BOOTSTRAP_BYTES);
          const text = await readRange(file, start, st.size);
          this.offsets.set(file, st.size);
          let chunk = (this.partial.get(file) ?? '') + text;
          const lines = chunk.split('\n');
          this.partial.set(file, lines.pop() ?? '');
          if (prev === undefined && start > 0) lines.shift(); // started mid-line
          const fallbackId = path.basename(f, '.jsonl');
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              this.ingest(JSON.parse(line), fallbackId);
              changed = true;
            } catch {
              /* skip malformed */
            }
          }
        }
      }
    } finally {
      this.polling = false;
    }
    if (changed) this.onChange();
  }

  private session(id: string, ts?: string): Internal {
    let s = this.sessions.get(id);
    if (!s) {
      const now = ts ?? new Date(0).toISOString();
      s = {
        id,
        source: 'claude-code',
        title: 'Claude session',
        status: 'idle',
        lastActivity: now,
        startedAt: now,
        filesTouched: [],
        events: [],
        toolCount: 0,
        live: false,
        lastRecordAt: ts ? Date.parse(ts) || 0 : 0,
        files: new Set(),
        times: [],
      };
      this.sessions.set(id, s);
    }
    return s;
  }

  private touch(s: Internal, ts?: string) {
    const t = ts ? Date.parse(ts) : Date.now();
    if (!Number.isNaN(t) && t >= s.lastRecordAt) {
      s.lastRecordAt = t;
      s.lastActivity = new Date(t).toISOString();
    }
  }

  private addEvent(s: Internal, ev: AgentEvent) {
    const last = s.events[0];
    if (last && last.tool === ev.tool && last.target === ev.target && Math.abs(Date.parse(last.ts) - Date.parse(ev.ts)) < 5000) return;
    s.events.unshift(ev);
    if (s.events.length > MAX_EVENTS) s.events.length = MAX_EVENTS;
    s.toolCount++;
    const t = Date.parse(ev.ts);
    if (!Number.isNaN(t)) {
      s.times.push(t);
      if (s.times.length > 400) s.times.splice(0, s.times.length - 400);
    }
    if (ev.kind === 'edit' && ev.target) s.files.add(ev.target);
  }

  private ingest(r: any, fallbackId: string) {
    const id: string = r.sessionId || fallbackId;
    switch (r.type) {
      case 'ai-title':
      case 'summary': {
        const s = this.session(id);
        const t = r.aiTitle || r.summary || r.title;
        if (t) s.title = String(t).slice(0, 120);
        return;
      }
      case 'last-prompt': {
        if (r.lastPrompt) this.session(id).lastPrompt = String(r.lastPrompt).slice(0, 300);
        return;
      }
      case 'user': {
        const s = this.session(id, r.timestamp);
        this.meta(s, r);
        this.touch(s, r.timestamp);
        const c = r.message?.content;
        let text: string | undefined;
        if (typeof c === 'string') text = c;
        else if (Array.isArray(c)) {
          if (c.some((x: any) => x.type === 'tool_result')) {
            s.waitingAt = undefined;
            return;
          }
          text = c.find((x: any) => x.type === 'text')?.text;
        }
        if (text && !text.startsWith('<') && !r.isMeta && !r.isSidechain) {
          s.lastPrompt = text.slice(0, 300);
          if (r.timestamp) s.turnAt = r.timestamp;
          s.lastStopReason = undefined;
          s.waitingAt = undefined;
        }
        return;
      }
      case 'assistant': {
        const s = this.session(id, r.timestamp);
        this.meta(s, r);
        this.touch(s, r.timestamp);
        const m = r.message || {};
        if (m.model && !String(m.model).startsWith('<')) s.model = m.model;
        if (!r.isSidechain && m.stop_reason) s.lastStopReason = m.stop_reason;
        for (const part of m.content || []) {
          if (part.type === 'tool_use') {
            let target = targetOf(part.input);
            if (part.input?.file_path || part.input?.notebook_path || part.input?.path) target = relTo(this.root, target);
            this.addEvent(s, { ts: r.timestamp || new Date().toISOString(), tool: part.name, target, kind: kindOf(part.name) });
            if (!r.isSidechain) applyPlan(s, part.name, part.input);
          } else if (part.type === 'text' && part.text && !r.isSidechain) {
            s.lastMessage = String(part.text).replace(/\s+/g, ' ').slice(0, 280);
          }
        }
        return;
      }
    }
  }

  private meta(s: Internal, r: any) {
    if (r.cwd) s.cwd = r.cwd;
    if (r.gitBranch) s.branch = r.gitBranch;
    if (r.timestamp && (s.startedAt.startsWith('1970') || Date.parse(r.timestamp) < Date.parse(s.startedAt))) s.startedAt = r.timestamp;
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  /** Real-time hook events (PreToolUse, PostToolUse, Notification, Stop, UserPromptSubmit, SessionStart). */
  hook(e: any) {
    const id = e.session_id;
    if (!id) return;
    const s = this.session(id);
    const ts = new Date().toISOString();
    s.live = true;
    s.hookAt = Date.now();
    if (e.cwd) s.cwd = e.cwd;
    this.touch(s, ts);
    switch (e.hook_event_name) {
      case 'PreToolUse': {
        s.waitingAt = undefined;
        s.lastStopReason = 'tool_use';
        let target = targetOf(e.tool_input);
        if (e.tool_input?.file_path) target = relTo(this.root, target);
        this.addEvent(s, { ts, tool: e.tool_name, target, kind: kindOf(e.tool_name) });
        applyPlan(s, e.tool_name, e.tool_input);
        break;
      }
      case 'PostToolUse':
        s.waitingAt = undefined;
        break;
      case 'Notification':
        s.waitingAt = Date.now();
        s.statusNote = String(e.message || 'Needs your attention').slice(0, 160);
        break;
      case 'PermissionRequest':
        s.waitingAt = Date.now();
        s.statusNote = `Permission: ${e.tool_name ?? 'tool'}`;
        break;
      case 'Stop':
        s.waitingAt = undefined;
        s.lastStopReason = 'end_turn';
        break;
      case 'UserPromptSubmit':
        s.waitingAt = undefined;
        s.lastStopReason = undefined;
        if (e.prompt) s.lastPrompt = String(e.prompt).slice(0, 300);
        s.turnAt = ts;
        break;
      case 'SessionStart':
        s.lastStopReason = 'end_turn';
        break;
    }
    this.onChange();
  }

  snapshot(): AgentSession[] {
    const now = Date.now();
    const list = [...this.sessions.values()].filter((s) => s.lastRecordAt > 0 && (s.events.length || s.lastPrompt || s.waitingAt));
    for (const s of list) {
      const age = now - s.lastRecordAt;
      if (s.waitingAt) {
        s.status = 'waiting';
      } else if (s.lastStopReason === 'end_turn' || s.lastStopReason === 'stop_sequence') {
        s.status = age < 6 * 3600_000 ? 'idle' : 'done';
        s.statusNote = age < 6 * 3600_000 ? 'Waiting for your next prompt' : undefined;
      } else if (age < 10 * 60_000) {
        s.status = 'working';
        s.statusNote = undefined;
      } else {
        s.status = 'done';
        s.statusNote = undefined;
      }
      s.live = !!s.hookAt && now - s.hookAt < 30 * 60_000;
      s.filesTouched = [...s.files].slice(-30);
      const spark = new Array(SPARK_MIN).fill(0);
      for (const t of s.times) {
        const i = SPARK_MIN - 1 - Math.floor((now - t) / 60_000);
        if (i >= 0 && i < SPARK_MIN) spark[i]++;
      }
      s.spark = spark;
    }
    const order = { waiting: 0, working: 1, idle: 2, done: 3 } as const;
    return list
      .sort((a, b) => order[a.status] - order[b.status] || b.lastActivity.localeCompare(a.lastActivity))
      .slice(0, 16)
      .map(({ files, times, lastStopReason, lastRecordAt, waitingAt, hookAt, ...pub }) => ({ ...pub, events: pub.events.slice(0, 12) }));
  }

  /** file (relative) -> session title, for edits in the last `ms`. */
  agentEdits(ms = 2 * 3600_000): Map<string, { by: string; ts: string }> {
    const out = new Map<string, { by: string; ts: string }>();
    const cutoff = Date.now() - ms;
    for (const s of this.sessions.values()) {
      for (const e of s.events) {
        if (e.kind !== 'edit' || Date.parse(e.ts) < cutoff) continue;
        const prev = out.get(e.target);
        if (!prev || prev.ts < e.ts) out.set(e.target, { by: s.title, ts: e.ts });
      }
    }
    return out;
  }
}

function readRange(file: string, start: number, end: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    fs.createReadStream(file, { start, end: end - 1 })
      .on('data', (c) => chunks.push(c as Buffer))
      .on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      .on('error', reject);
  });
}
