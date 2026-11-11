import * as fs from 'fs';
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

const samePath = (a: string, b: string) => a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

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

  // attach usage; servers we only know from tool calls (plugins, claude.ai connectors) are listed too
  const byNorm = new Map(servers.map((s) => [norm(s.name), s]));
  const now = Date.now();
  for (const [server, u] of usage) {
    let s = byNorm.get(norm(server));
    if (!s) {
      s = { name: server, scope: server.startsWith('plugin_') ? 'plugin' : server.startsWith('claude_ai_') ? 'claude.ai' : 'detected', transport: '—', target: '', envKeys: [], headerKeys: [], calls: 0, tools: [], active: false };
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
  const configured = servers.filter((s) => s.scope === 'user' || s.scope === 'project' || s.scope === 'local').length;
  return { servers: servers.slice(0, 40), configured, active: servers.filter((s) => s.active).length };
}
