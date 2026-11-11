import type { ArchEdge, FileActivity, MissionState } from '../../src/shared/types';
import { MODE, agoEl, cmd, esc, fileLink, idOf, invalidate, setHtml, ui, uiVersion } from '../core';
import { renderFiles } from './files';
import { renderDisk, renderHotspots, renderInsights } from './insights';

// ════════════════════════════════════════ tree model (structure + live activity)
export interface TN {
  path: string;
  name: string;
  depth: number;
  files: number;
  lines: number;
  module?: string;
  parent?: TN;
  kids: Map<string, TN>;
  leaves: FileActivity[];
  ch: { n: number; add: number; del: number; agent: boolean; recent: number; score: number };
}

let treeCache: { key: string; root: TN } | undefined;

export function buildTree(s: MissionState): TN {
  // cheap memo: the tree only changes when dirs or file activity change
  const key = `${s.arch.builtAt}|${s.arch.dirs.length}|${s.files.map((f) => f.path + f.added + f.removed + f.events + (f.lastTouched ?? '') + (f.byAgent ?? '')).join(',')}`;
  if (treeCache?.key === key) return treeCache.root;
  const mk = (p: string, name: string, depth: number, parent?: TN): TN => ({ path: p, name, depth, files: 0, lines: 0, parent, kids: new Map(), leaves: [], ch: { n: 0, add: 0, del: 0, agent: false, recent: 0, score: 0 } });
  const root = mk('', s.workspace, -1);
  const get = (p: string): TN => {
    if (!p) return root;
    let node = root;
    let cur = '';
    p.split('/').forEach((part, i) => {
      cur = cur ? `${cur}/${part}` : part;
      let k = node.kids.get(part);
      if (!k) {
        k = mk(cur, part, i, node);
        node.kids.set(part, k);
      }
      node = k;
    });
    return node;
  };
  for (const d of s.arch.dirs) {
    const n = get(d.path);
    n.files = d.files;
    n.lines = d.lines;
    n.module = d.module;
  }
  root.files = s.arch.fileCount;
  const now = Date.now();
  for (const f of s.files) {
    const i = f.path.lastIndexOf('/');
    const n = get(i > 0 ? f.path.slice(0, i) : '');
    n.leaves.push(f);
    const recent = f.lastTouched && now - Date.parse(f.lastTouched) < 15 * 60_000 ? 1 : 0;
    for (let c: TN | undefined = n; c; c = c.parent) {
      c.ch.n++;
      c.ch.add += f.added;
      c.ch.del += f.removed;
      c.ch.agent ||= !!f.byAgent;
      c.ch.recent += recent;
      c.ch.score += f.added + f.removed + f.events * 3 + 1 + recent * 10;
    }
  }
  treeCache = { key, root };
  return root;
}

/** Search: does this folder (or anything below it) match the query? */
function matcher(q: string) {
  const memo = new Map<TN, boolean>();
  const m = (n: TN): boolean => {
    if (!q) return true;
    if (memo.has(n)) return memo.get(n)!;
    const hit = n.path.toLowerCase().includes(q) || n.leaves.some((f) => f.path.toLowerCase().includes(q)) || [...n.kids.values()].some(m);
    memo.set(n, hit);
    return hit;
  };
  return m;
}

function depMaps(edges: ArchEdge[]) {
  const out = new Map<string, string[]>(), inn = new Map<string, string[]>();
  for (const e of edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    inn.set(e.to, [...(inn.get(e.to) ?? []), e.from]);
  }
  return { out, inn };
}

function activeMode(s: MissionState, root: TN): 'active' | 'all' {
  return ui.tfilter === 'auto' ? (root.ch.n ? 'active' : 'all') : (ui.tfilter as 'active' | 'all');
}

// ════════════════════════════════════════ MAP — visual neon tree
function renderList(s: MissionState, root: TN): string {
  const mode = activeMode(s, root);
  const q = ui.q.trim().toLowerCase();
  const m = matcher(q);
  const { out, inn } = depMaps(s.arch.edges);
  const topMax = Math.max(1, ...[...root.kids.values()].map((k) => (mode === 'active' ? k.ch.score : k.files)));
  const rows: string[] = [];
  const LIMIT = 600;
  const now = Date.now();

  const leafRow = (f: FileActivity, depth: number) => {
    const fresh = f.lastTouched && now - Date.parse(f.lastTouched) < 120_000;
    return `<div class="tr leaf ${fresh ? 'fresh' : ''}" style="--d:${depth}">
      <span class="st st-${f.status === '?' ? 'u' : f.status}">${f.status === '?' ? 'U' : f.status}</span>
      ${fileLink(f.path, f.path.split('/').pop())}
      ${f.byAgent ? `<span class="tag bot" title="${esc(f.byAgent)}">AGENT</span>` : ''}
      <span class="tfill"></span>
      <span class="tdelta">${f.added || f.removed ? `<span class="add">+${f.added}</span> <span class="del">−${f.removed}</span>` : ''}</span>
      ${agoEl(f.lastTouched)}
    </div>`;
  };
  const keep = (k: TN) => m(k) && (mode === 'all' || q ? k.files > 0 || k.ch.n > 0 : k.ch.n > 0);

  const walk = (node: TN, depth: number) => {
    const kids = [...node.kids.values()].filter(keep).sort((a, b) => (mode === 'active' ? b.ch.score - a.ch.score : 0) || b.files - a.files || a.name.localeCompare(b.name));
    for (let k of kids) {
      if (rows.length > LIMIT) return;
      let label = k.name;
      for (;;) {
        const only = [...k.kids.values()].filter(keep);
        if (only.length !== 1 || k.leaves.length || out.has(k.path) || inn.has(k.path)) break;
        k = only[0];
        label += '/' + k.name;
      }
      const hasKids = k.kids.size > 0 || k.leaves.length > 0;
      const open = q ? true : ui.open[k.path] ?? (mode === 'active' ? true : depth < 1 && kids.length <= 6);
      const isModule = k.module === k.path;
      const o = out.get(k.path)?.length ?? 0, i = inn.get(k.path)?.length ?? 0;
      const deps = isModule && (o || i) ? `<span class="tdeps" title="imports: ${esc((out.get(k.path) ?? []).join(', ') || '—')}\nused by: ${esc((inn.get(k.path) ?? []).join(', ') || '—')}">${o ? `→${o}` : ''}${o && i ? ' ' : ''}${i ? `←${i}` : ''}</span>` : '';
      const width = depth === 0 ? ((mode === 'active' ? k.ch.score : k.files) / topMax) * 100 : 0;
      rows.push(`<div class="tr dir ${k.ch.n ? 'chg' : ''} ${k.ch.agent ? 'ag' : ''} ${k.ch.recent ? 'recent' : ''}" style="--d:${depth}" data-toggle="${esc(k.path)}" data-open="${open ? 1 : 0}">
        <span class="caret">${hasKids ? (open ? '▾' : '▸') : '·'}</span>
        <span class="tn">${esc(label)}</span>
        ${k.ch.agent ? '<span class="tag bot">AGENT</span>' : ''}
        ${deps}
        <span class="tfill"></span>
        ${depth === 0 ? `<span class="tbar"><i class="${k.ch.agent ? 'ag' : ''}" style="width:${Math.max(3, width).toFixed(0)}%"></i></span>` : ''}
        <span class="tcount" title="${k.lines.toLocaleString()} lines">${k.files ? `${k.files}<small> files</small>` : ''}</span>
        <span class="tdelta">${k.ch.n ? `<span class="add">+${k.ch.add}</span> <span class="del">−${k.ch.del}</span>` : ''}</span>
        <a class="treveal" title="Reveal in Explorer" data-reveal="${esc(k.path)}">↗</a>
      </div>`);
      if (open) {
        walk(k, depth + 1);
        for (const f of k.leaves.filter((f) => !q || f.path.toLowerCase().includes(q)).sort((a, b) => (b.lastTouched ?? '').localeCompare(a.lastTouched ?? ''))) rows.push(leafRow(f, depth + 1));
      }
    }
  };
  walk(root, 0);
  for (const f of root.leaves.filter((f) => !q || f.path.toLowerCase().includes(q))) rows.push(leafRow(f, 0));

  if (!rows.length)
    return `<div class="empty">${s.arch.building ? '<div class="scan"></div>Mapping the codebase…' : q ? `Nothing matches “${esc(ui.q)}”.` : mode === 'active' ? 'Working tree clean — nothing in flight. <a class="lnk" data-tfilter="all">Browse architecture</a>' : 'No source files found.'}</div>`;
  return `<div class="tree">${rows.join('')}</div>${rows.length > LIMIT ? '<div class="dim more-n">Tree truncated — collapse folders or search.</div>' : ''}`;
}

// ════════════════════════════════════════ DEPS — module dependency graph
// ════════════════════════════════════════ widget
let s0: MissionState | undefined;
let lastSig = '';
/** Forget the memo (a folder listing or report arrived, or the user changed the view). */
export function invalidateCode() {
  lastSig = '';
}

export function renderCode(s: MissionState) {
  // the tree can be thousands of rows: rebuild only when its inputs change. Relative times update in
  // place (data-ago); the minute bucket only refreshes the "fresh" / "recent" highlights.
  const sig = `${idOf(s.files)}|${s.arch.builtAt}|${s.arch.linesAt}|${s.arch.building}|${s.arch.fileCount}|${ui.view}|${ui.q}|${ui.tfilter}|${uiVersion}|${Math.floor(Date.now() / 60000)}`;
  if (sig === lastSig && document.getElementById('b-code')?.childElementCount) {
    s0 = s;
    return;
  }
  lastSig = sig;
  s0 = s;
  const compact = MODE === 'compact';
  const root = buildTree(s);
  const view = compact ? (ui.view === 'list' ? 'list' : 'files') : ['files', 'hot', 'insights', 'disk'].includes(ui.view) ? ui.view : 'files';
  const add = s.files.reduce((a, f) => a + f.added, 0), del = s.files.reduce((a, f) => a + f.removed, 0);
  const seg = (key: string, vals: [string, string][], cur: string) => `<span class="seg">${vals.map(([v, l]) => `<a class="${cur === v ? 'on' : ''}" data-${key}="${v}" title="${l.replace(/<[^>]+>/g, '').trim()}">${l}</a>`).join('')}</span>`;
  const tf = activeMode(s, root);
  setHtml(
    'h-code',
    `${s.arch.building ? '<span class="count pulse">indexing…</span>' : `<span class="add">+${add}</span> <span class="del">−${del}</span>`}${view === 'list' ? seg('tfilter', [['active', 'Active'], ['all', 'All']], tf) : ''}${
      compact ? seg('view', [['files', '🗂 Files'], ['list', '☰ Changes']], view) : seg('view', [['files', '<i class="codicon codicon-files"></i> Files'], ['hot', '<i class="codicon codicon-flame"></i> Hotspots'], ['insights', '<i class="codicon codicon-graph-line"></i> Insights'], ['disk', '<i class="codicon codicon-database"></i> Disk']], view)
    }${cmd('↻', 'agent36.rebuildArchitecture', [], 'xs icon', 'Re-index codebase')}`,
  );
  const changed = s.files.length, byAgent = s.files.filter((f) => f.byAgent).length;
  setHtml(
    's-code',
    `<span>${s.arch.nodes.length} modules</span><span>${s.arch.fileCount.toLocaleString()} files</span><span class="${changed ? 'hl' : ''}">${changed} changed</span>${byAgent ? `<span class="ag">${byAgent} by agents</span>` : ''}${
      byAgent ? `<a class="lnk" data-review="${esc(JSON.stringify(s.files.filter((f) => f.byAgent).map((f) => f.path)))}" data-title="agent changes">review agent changes ↗</a>` : ''
    }`,
  );
  if (view === 'files') {
    setHtml('b-code', renderFiles(s, root, () => {
      invalidate('b-code');
      lastSig = '';
      renderCode(s0 ?? s);
    }));
    return;
  }
  if (view === 'list' && !s.arch.dirs.length && !s.files.length) {
    setHtml('b-code', `<div class="empty">${s.arch.building ? '<div class="scan"></div>Mapping the codebase…' : 'No source files found.'}</div>`);
    return;
  }
  setHtml('b-code', view === 'hot' ? renderHotspots(s) : view === 'insights' ? renderInsights(s) : view === 'disk' ? renderDisk(s) : renderList(s, root));
}
