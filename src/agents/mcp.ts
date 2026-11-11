import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { McpServer, McpState } from '../shared/types';

/**
 * Claude Code MCP servers: configured in ~/.claude.json (user scope: `mcpServers`, local scope:
 * `projects[<path>].mcpServers`) and <workspace>/.mcp.json (project scope). Usage comes from
 * transcript tool calls named `mcp__<server>__<tool>`.
 *
 * Secrets never leave this function: env vars and headers are reduced to their names, URLs lose
 * credentials and query strings, and arguments that look like secrets are masked.
 */

export interface McpCall {
  calls: number;
  last: number;
  tools: Map<string, number>;
}

const ACTIVE_MS = 10 * 60_000;
const norm = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
const SECRETISH = /key|token|secret|password|passwd|auth|bearer|credential/i;

function cleanUrl(u: string) {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host}${x.pathname}`;
  } catch {
    return u.split('?')[0];
  }
}

function maskArgs(args: unknown[]): string[] {
  const out: string[] = [];
  let maskNext = false;
  for (const a of args.map(String)) {
    if (maskNext) {
      out.push('••••');
      maskNext = false;
      continue;
    }
    const eq = a.indexOf('=');
    if (a.startsWith('-') && eq > 0 && SECRETISH.test(a.slice(0, eq))) out.push(`${a.slice(0, eq)}=••••`);
    else if (a.startsWith('-') && SECRETISH.test(a)) {
      out.push(a);
      maskNext = true;
    } else if (/^[A-Za-z0-9_\-]{32,}$/.test(a) || /^(sk|ghp|gho|xox[abp]|glpat)[-_]/i.test(a)) out.push('••••');
    else out.push(/^https?:\/\//.test(a) ? cleanUrl(a) : a);
  }
  return out;
}

function describe(name: string, cfg: any, scope: McpServer['scope']): McpServer {
  const transport = String(cfg?.type ?? (cfg?.url ? 'http' : 'stdio'));
  const target = cfg?.url
    ? cleanUrl(String(cfg.url))
    : [cfg?.command ? path.basename(String(cfg.command)) : '', ...maskArgs(Array.isArray(cfg?.args) ? cfg.args : [])].filter(Boolean).join(' ');
  return {
    name,
    scope,
    transport,
    target: target.slice(0, 200),
    envKeys: Object.keys(cfg?.env ?? {}).slice(0, 12),
    headerKeys: Object.keys(cfg?.headers ?? {}).slice(0, 12),
    calls: 0,
    tools: [],
    active: false,
  };
}

const readJson = (f: string): any => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return undefined;
  }
};

/** MCP servers that come with enabled Claude Code plugins, named like /mcp shows them (plugin:<plugin>:<server>). */
export function pluginServers(root: string | undefined, home = os.homedir()): { name: string; cfg: any }[] {
  const dir = path.join(home, '.claude');
  const enabled: Record<string, boolean> = { ...(readJson(path.join(dir, 'settings.json'))?.enabledPlugins ?? {}) };
  if (root)
    for (const f of ['settings.json', 'settings.local.json']) Object.assign(enabled, readJson(path.join(root, '.claude', f))?.enabledPlugins ?? {});
  const installed = readJson(path.join(dir, 'plugins', 'installed_plugins.json'))?.plugins ?? {};
  const out: { name: string; cfg: any }[] = [];
  for (const [id, on] of Object.entries(enabled)) {
    if (!on) continue;
    const installs: any[] = Array.isArray(installed[id]) ? installed[id] : [];
    const inst = installs.find((x) => x.scope === 'project' && root && x.projectPath && samePath(x.projectPath, root)) ?? installs.find((x) => x.scope === 'user') ?? installs[0];
    if (!inst?.installPath) continue;
    const plugin = id.split('@')[0];
    const servers = readJson(path.join(inst.installPath, '.mcp.json'))?.mcpServers ?? readJson(path.join(inst.installPath, '.claude-plugin', 'plugin.json'))?.mcpServers ?? {};
    if (typeof servers !== 'object') continue;
    for (const [name, cfg] of Object.entries<any>(servers)) out.push({ name: `plugin:${plugin}:${name}`, cfg });
  }
  return out;
}

const samePath =(a: string, b: string) => a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function readMcp(root: string | undefined, claudeJson: any, usage: Map<string, McpCall>): McpState {
  const servers: McpServer[] = [];
  const add = (obj: any, scope: McpServer['scope'], disabled?: Set<string>) => {
    for (const [name, cfg] of Object.entries<any>(obj ?? {})) {
      if (servers.some((s) => s.name === name)) continue;
      const s = describe(name, cfg, scope);
      if (disabled?.has(name)) s.disabled = true;
      servers.push(s);
    }
  };
  let proj: any;
  if (root && claudeJson?.projects) {
    const key = Object.keys(claudeJson.projects).find((k) => samePath(k, root));
    proj = key ? claudeJson.projects[key] : undefined;
  }
  add(proj?.mcpServers, 'local');
  if (root) {
    try {
      const mcpJson = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
      add(mcpJson?.mcpServers, 'project', new Set<string>(proj?.disabledMcpjsonServers ?? []));
    } catch {
      /* no project servers */
    }
  }
  add(claudeJson?.mcpServers, 'user');
  for (const p of pluginServers(root)) add({ [p.name]: p.cfg }, 'plugin');
  // claude.ai connectors (account-level; Claude Code lists the ones you've connected here)
  for (const name of Array.isArray(claudeJson?.claudeAiMcpEverConnected) ? claudeJson.claudeAiMcpEverConnected : [])
    if (typeof name === 'string' && !servers.some((s) => s.name === name))
      servers.push({ name, scope: 'claude.ai', transport: 'connector', target: 'connected in your claude.ai account', envKeys: [], headerKeys: [], calls: 0, tools: [], active: false });

  // everything Claude Code would list in /mcp (not servers we only saw in old transcripts)
  const configured = servers.filter((s) => !s.disabled).length;

  // attach usage; servers we only know from tool calls (plugins, claude.ai connectors) are listed too
  const byNorm = new Map(servers.map((s) => [norm(s.name), s]));
  const now = Date.now();
  for (const [server, u] of usage) {
    let s = byNorm.get(norm(server));
    if (!s) {
      const pretty = server.startsWith('claude_ai_') ? `claude.ai ${server.slice(10).replace(/_/g, ' ')}` : server.startsWith('plugin_') ? `plugin:${server.slice(7).replace(/_/, ':')}` : server;
      s = { name: pretty, scope: server.startsWith('plugin_') ? 'plugin' : server.startsWith('claude_ai_') ? 'claude.ai' : 'detected', transport: '—', target: '', envKeys: [], headerKeys: [], calls: 0, tools: [], active: false };
      servers.push(s);
      byNorm.set(norm(server), s);
    }
    s.calls += u.calls;
    s.lastUsed = Math.max(s.lastUsed ?? 0, u.last);
    s.active = now - s.lastUsed < ACTIVE_MS;
    s.tools = [...u.tools].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([t, n]) => `${t} ×${n}`);
  }
  const order = (s: McpServer) => (s.active ? 0 : s.calls ? 1 : s.disabled ? 3 : 2);
  servers.sort((a, b) => order(a) - order(b) || (b.lastUsed ?? 0) - (a.lastUsed ?? 0) || a.name.localeCompare(b.name));
  return { servers: servers.slice(0, 40), configured, active: servers.filter((s) => s.active).length };
}
