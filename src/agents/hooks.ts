import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Live Claude Code hook events, delivered through an append-only file instead of a network port.
 * Every VS Code window (Windows or WSL, any number of them) tails the same file and keeps only the
 * events that belong to its workspace — no port conflicts, no firewall, works offline.
 */

const MARK = 'agent36-hook';
const EVENTS = ['PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'UserPromptSubmit', 'SessionStart'];
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse']);
const ROTATE_BYTES = 5 * 1024 * 1024;

export function eventsFile(): string {
  return process.env.AGENT36_EVENTS_FILE || path.join(os.homedir(), '.claude', 'agent36-events.jsonl');
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export class HookFeed {
  private offset = -1;
  private partial = '';
  private file = eventsFile();

  constructor(private root: string | undefined, private isKnownSession: (id: string) => boolean, private onEvent: (e: any) => void) {}

  get path() {
    return this.file;
  }

  /** Read events appended since the last poll. */
  poll(): void {
    let size: number;
    try {
      size = fs.statSync(this.file).size;
    } catch {
      this.offset = 0;
      return;
    }
    if (this.offset < 0) this.offset = size; // first poll: don't replay history
    if (size < this.offset) this.offset = 0; // rotated by another window
    if (size === this.offset) {
      this.maybeRotate(size);
      return;
    }
    const fd = fs.openSync(this.file, 'r');
    try {
      const buf = Buffer.alloc(Math.min(size - this.offset, 2 * 1024 * 1024));
      fs.readSync(fd, buf, 0, buf.length, this.offset);
      this.offset += buf.length;
      const lines = (this.partial + buf.toString('utf8')).split('\n');
      this.partial = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const e = JSON.parse(line);
          if (this.belongs(e)) this.onEvent(e);
        } catch {
          /* ignore partial / malformed */
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  private belongs(e: any): boolean {
    if (!this.root) return false;
    if (e.session_id && this.isKnownSession(e.session_id)) return true;
    if (!e.cwd) return false;
    const r = norm(this.root), c = norm(String(e.cwd));
    return c === r || c.startsWith(r + '/');
  }

  private maybeRotate(size: number) {
    if (size < ROTATE_BYTES) return;
    try {
      fs.truncateSync(this.file, 0);
      this.offset = 0;
    } catch {
      /* another window got there first */
    }
  }
}

function hookCommand() {
  // Runs in a POSIX shell (bash on Linux/WSL/macOS, Git Bash on Windows). One JSON object per line;
  // never blocks or fails the agent.
  const target = process.env.AGENT36_EVENTS_FILE ? `'${process.env.AGENT36_EVENTS_FILE}'` : '"$HOME/.claude/agent36-events.jsonl"';
  return `{ tr -d '\\r\\n'; echo; } >> ${target} 2>/dev/null || true # ${MARK}`;
}

export function settingsFile(root: string) {
  return path.join(root, '.claude', 'settings.local.json');
}

export function hooksInstalled(root: string | undefined): boolean {
  if (!root) return false;
  try {
    return fs.readFileSync(settingsFile(root), 'utf8').includes(MARK);
  } catch {
    return false;
  }
}

export function installHooks(root: string): string {
  const file = settingsFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(path.dirname(eventsFile()), { recursive: true });
  let j: any = {};
  try {
    j = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* new file */
  }
  j.hooks = j.hooks || {};
  for (const ev of EVENTS) {
    const existing: any[] = Array.isArray(j.hooks[ev]) ? j.hooks[ev] : [];
    const kept = existing.filter((m) => !JSON.stringify(m).includes(MARK));
    const entry: any = { hooks: [{ type: 'command', command: hookCommand(), timeout: 5 }] };
    if (TOOL_EVENTS.has(ev)) entry.matcher = '*';
    j.hooks[ev] = [...kept, entry];
  }
  fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n', 'utf8');
  return file;
}
