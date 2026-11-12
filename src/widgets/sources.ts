import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { exec, execFile } from 'child_process';
import { applyMap, frameAllowed, isHttpsUrl, validateData, WIDGET_LIMITS, type WidgetData, type WidgetSpec } from '../shared/widgets';

/**
 * Runs a widget's source and returns validated data. Pure Node: the caller (the extension or the CLI
 * validator) injects the workspace, trust, secrets and the Claude binary, so this is testable.
 *
 * Limits are part of the contract: 20 s and 256 KB for a command, 10 s for http, 3 min for an agent run.
 */

export interface SourceEnv {
  /** workspace root (project widgets run here; also the only place `file` may read, besides the widgets folder) */
  root?: string;
  /** the folder the spec lives in */
  widgetDir: string;
  scope: 'project' | 'user';
  trusted: boolean;
  /** extra environment for commands (the project's .env) */
  env?: Record<string, string>;
  getSecret: (name: string) => Promise<string | undefined>;
  /** absolute path to the Claude Code binary, or 'claude' for PATH */
  claudeBin?: string;
  /** allow the agent source to run (costs usage) */
  allowAgent?: boolean;
}

export type SourceOutcome = { ok: true; data: WidgetData; ms: number } | { ok: false; error: string; ms: number; needsSecrets?: string[] };

const isInside = (root: string, p: string) => {
  const r = path.relative(root, p);
  return !!r && !r.startsWith('..') && !path.isAbsolute(r);
};

export async function runSource(spec: WidgetSpec, env: SourceEnv): Promise<SourceOutcome> {
  const t = Date.now();
  const done = (r: { ok: true; raw: unknown } | { ok: false; error: string; needsSecrets?: string[] }): SourceOutcome => {
    const ms = Date.now() - t;
    if (!r.ok) return { ok: false, error: r.error, ms, needsSecrets: r.needsSecrets };
    const src = spec.source;
    const shaped = src.type === 'http' && src.map ? applyMap(spec.view, r.raw, src.map) : r.raw;
    const v = validateData(spec.view, shaped);
    return v.ok ? { ok: true, data: v.value, ms } : { ok: false, error: `the data doesn't match the "${spec.view}" contract: ${v.error}`, ms };
  };
  try {
    const s = spec.source;
    switch (s.type) {
      case 'static':
        return done({ ok: true, raw: s.data });
      case 'file':
        return done(readJsonFile(s.path, env));
      case 'http':
        return done(await fetchJson(s.url, s.headers ?? {}, env));
      case 'command':
        if (!env.trusted) return done({ ok: false, error: 'commands only run in trusted workspaces (Workspaces: Manage Workspace Trust)' });
        return done(await runCommand(s.command, env));
      case 'agent':
        if (!env.trusted) return done({ ok: false, error: 'agent widgets only run in trusted workspaces' });
        if (!env.allowAgent) return done({ ok: false, error: 'agent runs are off here' });
        return done(await runAgent(s.prompt, env));
      case 'browser': {
        // the "data" is the page itself; the run checks the site allows embedding so a refusal is a clear notice, not a blank frame
        const pages = s.pages ?? [];
        const probe = await probeFrame(s.url);
        if (!probe.ok) return done({ ok: true, raw: { error: `${new URL(s.url).hostname} can't be shown inside the dashboard: ${probe.reason}. Open it in the browser, or use an embed URL.` } });
        return done({ ok: true, raw: { url: s.url, pages, height: s.height ?? 340 } });
      }
    }
  } catch (e) {
    return done({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) });
  }
  return done({ ok: false, error: 'unknown source' });
}

/** Parse text as JSON with the payload cap. */
export function parsePayload(text: string, what: string): { ok: true; raw: unknown } | { ok: false; error: string } {
  if (text.length > WIDGET_LIMITS.payload) return { ok: false, error: `${what} is too big (${Math.round(text.length / 1024)} KB, max ${WIDGET_LIMITS.payload / 1024} KB)` };
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: `${what} was empty; it must print one JSON object` };
  try {
    return { ok: true, raw: JSON.parse(trimmed) };
  } catch {
    // tolerate a log line before the JSON: take the last {...} block
    const i = trimmed.lastIndexOf('\n{');
    if (i >= 0) {
      try {
        return { ok: true, raw: JSON.parse(trimmed.slice(i + 1)) };
      } catch {
        /* fall through */
      }
    }
    return { ok: false, error: `${what} is not JSON: ${trimmed.slice(0, 80).replace(/\s+/g, ' ')}${trimmed.length > 80 ? '…' : ''}` };
  }
}

function readJsonFile(rel: string, env: SourceEnv) {
  const bases = [env.root, env.widgetDir].filter(Boolean) as string[];
  for (const base of bases) {
    const abs = path.resolve(base, rel);
    if (!isInside(base, abs)) continue;
    if (!fs.existsSync(abs)) continue;
    const st = fs.statSync(abs);
    if (st.size > WIDGET_LIMITS.payload) return { ok: false as const, error: `${rel} is too big (${Math.round(st.size / 1024)} KB, max ${WIDGET_LIMITS.payload / 1024} KB)` };
    return parsePayload(fs.readFileSync(abs, 'utf8'), rel);
  }
  return { ok: false as const, error: `${rel} not found inside the workspace or the widgets folder` };
}

async function fetchJson(url: string, headers: Record<string, string | { secret: string }>, env: SourceEnv) {
  if (!isHttpsUrl(url)) return { ok: false as const, error: 'only https:// URLs are allowed' };
  const h: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'agent36-mission-control' };
  const missing: string[] = [];
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string') h[k] = v;
    else {
      const val = await env.getSecret(v.secret);
      if (!val) missing.push(v.secret);
      else h[k] = val;
    }
  }
  if (missing.length) return { ok: false as const, error: `needs secret${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`, needsSecrets: missing };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const r = await fetch(url, { headers: h, signal: ctl.signal, redirect: 'follow' });
    const text = (await r.text()).slice(0, WIDGET_LIMITS.payload + 1);
    if (!r.ok) return { ok: false as const, error: `HTTP ${r.status}${r.status === 401 || r.status === 403 ? ' (check the secret)' : ''}` };
    return parsePayload(text, 'the response');
  } catch (e: any) {
    return { ok: false as const, error: e?.name === 'AbortError' ? 'timed out after 10 s' : String(e?.cause?.code ?? e?.message ?? e).slice(0, 160) };
  } finally {
    clearTimeout(timer);
  }
}

function runCommand(command: string, env: SourceEnv) {
  const cwd = env.scope === 'project' && env.root ? env.root : env.widgetDir;
  const penv = { ...process.env, ...(env.env ?? {}), AGENT36_WIDGETS: env.widgetDir, AGENT36_ROOT: env.root ?? '' };
  return new Promise<{ ok: true; raw: unknown } | { ok: false; error: string }>((resolve) =>
    exec(command, { cwd, env: penv, timeout: 20_000, maxBuffer: WIDGET_LIMITS.payload, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: any; signal?: string };
        if (e.killed || e.signal === 'SIGTERM') return resolve({ ok: false, error: 'timed out after 20 s' });
        if (/maxBuffer/i.test(e.message)) return resolve({ ok: false, error: `output larger than ${WIDGET_LIMITS.payload / 1024} KB` });
        const last = String(stderr || stdout || e.message).trim().split(/\r?\n/).filter(Boolean).pop() ?? 'failed';
        return resolve({ ok: false, error: `exit ${e.code ?? '?'}: ${last.slice(0, 200)}` });
      }
      resolve(parsePayload(String(stdout), 'the command output'));
    }),
  );
}

/**
 * Does the site allow being framed? Reads the response headers like the browser would. Network trouble
 * is not a refusal: the frame is shown anyway and the browser decides.
 */
export async function probeFrame(url: string): Promise<{ ok: boolean; reason?: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8_000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; agent36-mission-control)', Accept: 'text/html,*/*' }, signal: ctl.signal, redirect: 'follow' });
    void r.body?.cancel().catch(() => undefined);
    const headers: Record<string, string> = {};
    r.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
    if (r.status >= 400) return { ok: false, reason: `HTTP ${r.status}` };
    return frameAllowed(headers);
  } catch {
    return { ok: true };
  } finally {
    clearTimeout(timer);
  }
}

/** Pull one JSON object out of an agent's answer (bare, fenced, or surrounded by prose). */
export function extractJson(text: string): unknown {
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    /* keep looking */
  }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* keep looking */
    }
  }
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {
      /* give up */
    }
  }
  return undefined;
}

const AGENT_SUFFIX =
  '\n\nAnswer with ONE JSON object only, no prose, no markdown fence. This is a read-only task: do not send, create, change or delete anything. ' +
  'If a connector or tool you need is not connected, needs sign-in, or returns an auth error, answer exactly {"error": "Connect <name> in Claude Code\'s /mcp first"}. ' +
  'If there is nothing to show, return the empty shape (for example {"items": []}). Strings are plain text: no HTML, no markdown.';

function runAgent(prompt: string, env: SourceEnv) {
  const bin = env.claudeBin ?? 'claude';
  const cwd = env.root ?? env.widgetDir;
  const penv = { ...process.env };
  // a nested Claude refuses to start inside another session's environment
  delete penv.CLAUDECODE;
  delete penv.CLAUDE_CODE_ENTRYPOINT;
  const args = ['-p', prompt + AGENT_SUFFIX, '--output-format', 'json', '--no-session-persistence', '--disallowedTools', 'Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task'];
  const useShell = /\.(cmd|bat)$/i.test(bin);
  return new Promise<{ ok: true; raw: unknown } | { ok: false; error: string }>((resolve) =>
    execFile(useShell ? `"${bin}"` : bin, useShell ? args.map((a) => `"${a.replace(/"/g, '\\"')}"`) : args, { cwd, env: penv, timeout: 180_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, shell: useShell }, (err, stdout, stderr) => {
      if (err) {
        const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
        if (e.code === 'ENOENT') return resolve({ ok: false, error: `Claude Code CLI not found (${bin}); install Claude Code or put "claude" on PATH` });
        if (e.killed || e.signal === 'SIGTERM') return resolve({ ok: false, error: 'Claude did not answer within 3 minutes' });
        const last = String(stderr || stdout || e.message).trim().split(/\r?\n/).filter(Boolean).pop() ?? 'failed';
        return resolve({ ok: false, error: `claude exited ${(e as any).code ?? '?'}: ${last.slice(0, 200)}` });
      }
      let out: any;
      try {
        out = JSON.parse(String(stdout).trim());
      } catch {
        out = undefined;
      }
      if (!out || typeof out !== 'object') return resolve({ ok: false, error: `unexpected output from claude: ${String(stdout).trim().slice(0, 120)}` });
      if (out.is_error) return resolve({ ok: false, error: `claude: ${String(out.result ?? out.subtype ?? 'error').slice(0, 200)}` });
      const result = typeof out.result === 'string' ? out.result : JSON.stringify(out.result ?? '');
      const json = extractJson(result);
      if (json === undefined) return resolve({ ok: false, error: `Claude answered without JSON: ${result.replace(/\s+/g, ' ').slice(0, 160)}` });
      resolve({ ok: true, raw: json });
    }),
  );
}

/** Where Claude Code's CLI is: PATH, the user's install, or the binary the VS Code extension ships. */
export function findClaudeBin(extensionDirs: string[] = []): string {
  const home = os.homedir();
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const candidates = [
    path.join(home, '.local', 'bin', 'claude'),
    path.join(home, '.claude', 'local', 'claude'),
    process.platform === 'win32' ? path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'npm', 'claude.cmd') : '',
    ...extensionDirs.map((d) => path.join(d, 'resources', 'native-binary', exe)),
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  // newest Claude Code extension folder, Windows and WSL / remote
  for (const extRoot of [path.join(home, '.vscode', 'extensions'), path.join(home, '.vscode-server', 'extensions'), path.join(home, '.vscode-insiders', 'extensions')]) {
    try {
      const dirs = fs
        .readdirSync(extRoot)
        .filter((d) => d.startsWith('anthropic.claude-code-'))
        .sort()
        .reverse();
      for (const d of dirs) {
        const p = path.join(extRoot, d, 'resources', 'native-binary', exe);
        if (fs.existsSync(p)) return p;
      }
    } catch {
      /* no such folder */
    }
  }
  return 'claude';
}
