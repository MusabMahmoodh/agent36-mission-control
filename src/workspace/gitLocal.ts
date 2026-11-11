import * as fs from 'fs';
import * as path from 'path';
import { git } from '../util';
import type { Commit, FileActivity, Worktree } from '../shared/types';

export interface Remote {
  host: string;
  path: string; // owner/repo or group/sub/repo
  webUrl: string;
}

export function parseRemote(url: string): Remote | undefined {
  url = url.trim();
  const m =
    url.match(/^(?:ssh:\/\/)?[\w.-]+@([^:/]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/) ||
    url.match(/^https?:\/\/(?:[^@/]+@)?([^/]+)\/(.+?)(?:\.git)?\/?$/);
  if (!m) return undefined;
  const host = m[1].replace(/:\d+$/, '');
  return { host, path: m[2], webUrl: `https://${host}/${m[2]}` };
}

export async function isRepo(cwd: string): Promise<boolean> {
  try {
    return (await git(cwd, 'rev-parse', '--is-inside-work-tree')).trim() === 'true';
  } catch {
    return false;
  }
}

export async function getRemote(cwd: string): Promise<Remote | undefined> {
  try {
    const remotes = (await git(cwd, 'remote')).split(/\r?\n/).filter(Boolean);
    // in a fork workflow `origin` is your fork and `upstream` the real project: PRs and CI live upstream
    const name = remotes.includes('upstream') ? 'upstream' : remotes.includes('origin') ? 'origin' : remotes[0];
    if (!name) return undefined;
    return parseRemote(await git(cwd, 'remote', 'get-url', name));
  } catch {
    return undefined;
  }
}

export async function getBranch(cwd: string): Promise<string | undefined> {
  try {
    return (await git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD')).trim();
  } catch {
    return undefined;
  }
}

export async function getTopLevel(cwd: string): Promise<string | undefined> {
  try {
    return path.normalize((await git(cwd, 'rev-parse', '--show-toplevel')).trim());
  } catch {
    return undefined;
  }
}

function parseNumstat(out: string): Map<string, { a: number; r: number }> {
  const m = new Map<string, { a: number; r: number }>();
  for (const line of out.split(/\r?\n/)) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const a = parts[0] === '-' ? 0 : Number(parts[0]);
    const r = parts[1] === '-' ? 0 : Number(parts[1]);
    let p = parts.slice(2).join('\t');
    // rename syntax: "src/{a => b}/x" or "a => b"
    if (p.includes(' => ')) p = p.replace(/\{[^}]*? => ([^}]*)\}/, '$1').replace(/^.* => /, '');
    m.set(p.replace(/\/\//g, '/'), { a, r });
  }
  return m;
}

/** Uncommitted changes in cwd (paths relative to cwd, restricted to cwd). */
export async function changedFiles(cwd: string): Promise<FileActivity[]> {
  const out: FileActivity[] = [];
  let hasHead = true;
  try {
    await git(cwd, 'rev-parse', '--verify', 'HEAD');
  } catch {
    hasHead = false;
  }
  if (hasHead) {
    const [numstat, names] = await Promise.all([
      git(cwd, 'diff', '--numstat', '--relative', 'HEAD').catch(() => ''),
      git(cwd, 'diff', '--name-status', '--relative', 'HEAD').catch(() => ''),
    ]);
    const stats = parseNumstat(numstat);
    for (const line of names.split(/\r?\n/)) {
      const parts = line.split('\t');
      if (parts.length < 2) continue;
      const code = parts[0][0] as FileActivity['status'];
      const p = parts[parts.length - 1];
      const s = stats.get(p) ?? { a: 0, r: 0 };
      out.push({ path: p, status: (['M', 'A', 'D', 'R'].includes(code) ? code : 'M') as FileActivity['status'], added: s.a, removed: s.r, events: 0 });
    }
  }
  try {
    const untracked = await git(cwd, 'ls-files', '--others', '--exclude-standard');
    for (const p of untracked.split(/\r?\n/).filter(Boolean).slice(0, 400)) {
      out.push({ path: p, status: '?', added: 0, removed: 0, events: 0 });
    }
  } catch {
    /* ignore */
  }
  return out;
}

export async function worktrees(cwd: string): Promise<{ list: Worktree[]; total: number }> {
  let raw = '';
  try {
    raw = await git(cwd, 'worktree', 'list', '--porcelain');
  } catch {
    return { list: [], total: 0 };
  }
  const list: Worktree[] = [];
  let cur: Partial<Worktree> | undefined;
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      if (cur?.path) list.push(cur as Worktree);
      const p = path.normalize(line.slice(9));
      cur = { path: p, name: path.basename(p), branch: '(detached)', isMain: list.length === 0 && !cur, added: 0, removed: 0, files: 0 };
    } else if (line.startsWith('branch ') && cur) {
      cur.branch = line.slice(7).replace('refs/heads/', '');
    } else if (line === 'bare' && cur) {
      cur.branch = '(bare)';
    }
  }
  if (cur?.path) list.push(cur as Worktree);
  if (list.length) list[0].isMain = true;
  // Repos can have hundreds of worktrees: rank by recent activity (index mtime), diff only the top few.
  await Promise.all(list.map(async (w) => (w.lastActive = await indexMtime(w.path))));
  const ranked = [list[0], ...list.slice(1).filter((w) => fs.existsSync(w.path)).sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))].filter(Boolean);
  const shown = ranked.slice(0, MAX_WORKTREES);
  await Promise.all(
    shown.map(async (w) => {
      try {
        const stats = parseNumstat(await git(w.path, 'diff', '--numstat', 'HEAD'));
        for (const s of stats.values()) {
          w.added += s.a;
          w.removed += s.r;
        }
        w.files = stats.size;
      } catch {
        /* ignore */
      }
    }),
  );
  return { list: shown, total: list.length };
}

const MAX_WORKTREES = 10;

async function indexMtime(wt: string): Promise<number> {
  try {
    let gitDir = path.join(wt, '.git');
    const st = await fs.promises.stat(gitDir);
    if (st.isFile()) {
      const m = (await fs.promises.readFile(gitDir, 'utf8')).match(/gitdir:\s*(.+)/);
      if (m) gitDir = path.resolve(wt, m[1].trim());
    }
    return (await fs.promises.stat(path.join(gitDir, 'index'))).mtimeMs;
  } catch {
    return 0;
  }
}

/** Upstream, ahead/behind, stash count and the latest commits on the current branch. */
export async function localInfo(cwd: string): Promise<{ upstream?: string; ahead?: number; behind?: number; stashes: number; commits: Commit[] }> {
  const [up, counts, stash, log] = await Promise.all([
    git(cwd, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}').then((s) => s.trim(), () => undefined),
    git(cwd, 'rev-list', '--left-right', '--count', '@{u}...HEAD').then((s) => s.trim().split(/\s+/).map(Number), () => undefined),
    git(cwd, 'stash', 'list').then((s) => s.split('\n').filter(Boolean).length, () => 0),
    git(cwd, 'log', '-6', '--format=%h%x1f%s%x1f%an%x1f%cI').then((s) => s, () => ''),
  ]);
  const commits = log
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, subject, author, ts] = l.split('\x1f');
      return { hash, subject: (subject ?? '').slice(0, 140), author: author ?? '', ts: ts ?? '' };
    });
  return { upstream: up, behind: counts?.[0], ahead: counts?.[1], stashes: stash, commits };
}
