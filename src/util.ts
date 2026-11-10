import { execFile } from 'child_process';
import * as path from 'path';
import type { Health } from './shared/types';

export function run(cmd: string, args: string[], cwd: string, timeout = 20000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}

export const git = (cwd: string, ...args: string[]) => run('git', args, cwd);

export async function http<T = any>(
  url: string,
  headers: Record<string, string> = {},
  init: { method?: string; body?: string } = {},
): Promise<T> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const res = await fetch(url, { method: init.method || 'GET', headers, body: init.body, signal: ac.signal });
    const text = await res.text();
    if (!res.ok) {
      let msg: unknown = text.slice(0, 200);
      try {
        const j = JSON.parse(text);
        msg = j.message || j.error?.message || j.error || msg;
      } catch {
        /* not json */
      }
      throw new Error(`${res.status} ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function toHealth(s: string | undefined | null): Health {
  const v = (s || '').toLowerCase();
  if (!v) return 'unknown';
  if (/cancel|skipped|neutral|deactivated|stale/.test(v)) return 'idle';
  if (/fail|error|timed_out|action_required|rejected|crash/.test(v)) return 'fail';
  if (['ready', 'success', 'live', 'succeeded', 'ok', 'passed', 'completed', 'deployed', 'active'].includes(v)) return 'ok';
  if (/build|progress|running|deploying|uploading|processing|preparing|initializ/.test(v)) return 'running';
  if (/queue|pending|created|waiting|new|enqueued|scheduled|manual|requested/.test(v)) return 'pending';
  return 'unknown';
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function relTo(root: string | undefined, p: string): string {
  if (!root || !p) return p;
  if (!path.isAbsolute(p)) return p.replace(/\\/g, '/').replace(/^\.\//, '');
  const r = path.relative(root, p);
  if (!r || r.startsWith('..') || path.isAbsolute(r)) return p.replace(/\\/g, '/');
  return r.replace(/\\/g, '/');
}

export function isInside(root: string, p: string): boolean {
  const r = path.relative(root, p);
  return !!r && !r.startsWith('..') && !path.isAbsolute(r);
}

export const IGNORED_DIR = /(^|[\\/])(node_modules|\.git|\.claude|\.vscode-test|dist|out|build|\.next|\.nuxt|\.turbo|\.cache|coverage|\.venv|venv|__pycache__|target|\.idea|\.vs)([\\/]|$)/;

export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}
