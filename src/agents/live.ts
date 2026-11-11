import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Live Claude Code processes. Every running `claude` (CLI or VS Code extension) keeps
 * ~/.claude/sessions/<pid>.json up to date: session id, cwd, name and status (busy / idle).
 * A file whose pid is no longer alive belongs to a session that has ended.
 */

export interface LiveProc {
  pid: number;
  sessionId: string;
  cwd: string;
  name?: string;
  status?: string; // 'busy' | 'idle' | …
  statusAt?: number;
  startedAt?: number;
  entrypoint?: string;
}

const dir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'sessions');
const MAX_AGE = 14 * 24 * 3600_000;
// parsed session files by path, re-read only when they change (this runs every 2 s)
const parsed = new Map<string, { mtime: number; j: any }>();

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM'; // exists, owned by someone else
  }
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
/** True when `p` is `root` or inside it. */
export const within = (p: string, root: string) => {
  const a = norm(p);
  const b = norm(root);
  return a === b || a.startsWith(b + '/');
};

/** Live processes whose cwd is inside one of `roots` (the workspace and its worktrees). */
export function liveProcesses(roots: string[]): LiveProc[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir()).filter((f) => /^\d+\.json$/.test(f));
  } catch {
    return [];
  }
  const now = Date.now();
  const out: LiveProc[] = [];
  for (const f of files) {
    const full = path.join(dir(), f);
    try {
      const mtime = fs.statSync(full).mtimeMs;
      if (now - mtime > MAX_AGE) continue;
      let entry = parsed.get(full);
      if (!entry || entry.mtime !== mtime) parsed.set(full, (entry = { mtime, j: JSON.parse(fs.readFileSync(full, 'utf8')) }));
      const j = entry.j;
      if (!j?.sessionId || !j.cwd || !Number.isInteger(j.pid)) continue;
      if (!roots.some((r) => within(j.cwd, r))) continue;
      if (!alive(j.pid)) continue;
      out.push({ pid: j.pid, sessionId: j.sessionId, cwd: j.cwd, name: j.name, status: j.status, statusAt: j.statusUpdatedAt ?? j.updatedAt, startedAt: j.startedAt, entrypoint: j.entrypoint });
    } catch {
      /* being rewritten */
    }
  }
  return out;
}
