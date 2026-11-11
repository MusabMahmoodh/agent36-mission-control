import type { ArchEdge, ArchNode, FileActivity, MissionState } from '../../src/shared/types';
import { MODE, ago, cmd, esc, fileLink, invalidate, setHtml, ui } from '../core';
import { renderFiles } from './files';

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
const COL = 196, ROW = 38, LEAF_ROW = 26;

interface V {
  n: TN;
  label: string;
  depth: number;
  kids: V[];
  leaves: FileActivity[];
  hiddenLeaves: number;
  open: boolean;
  hasKids: boolean;
  x: number;
  y: number;
}

function renderMap(s: MissionState, root: TN): string {
  const q = ui.q.trim().toLowerCase();
  const m = matcher(q);
  const maxFiles = Math.max(1, ...[...root.kids.values()].map((k) => k.files));
  const r = (n: TN) => 4.5 + Math.sqrt(Math.min(1, n.files / maxFiles)) * 9;
  let budget = 220;

  const visibleKids = (n: TN) =>
    [...n.kids.values()]
      .filter((k) => (k.files > 0 || k.ch.n > 0) && m(k))
      .sort((a, b) => b.ch.score - a.ch.score || b.files - a.files || a.name.localeCompare(b.name));

  const build = (n: TN, depth: number): V => {
    let label = n.name;
    let node = n;
    // compact single-child chains (src/app/core → one node)
    while (depth > 0) {
      const ks = visibleKids(node);
      if (ks.length !== 1 || node.leaves.length) break;
      node = ks[0];
      label += '/' + node.name;
    }
    const ks = visibleKids(node);
    const hasKids = ks.length > 0 || node.leaves.length > 0;
    const autoOpen = depth === 0 || (q ? true : node.ch.n > 0 ? depth < 5 : depth < 1);
    const open = depth === 0 ? true : (ui.open[node.path] ?? autoOpen) && budget > 0;
    budget--;
    const v: V = { n: node, label, depth, kids: [], leaves: [], hiddenLeaves: 0, open, hasKids, x: 0, y: 0 };
    if (open) {
      for (const k of ks) if (budget > 0) v.kids.push(build(k, depth + 1));
      const leaves = node.leaves.filter((f) => !q || f.path.toLowerCase().includes(q)).sort((a, b) => (b.lastTouched ?? '').localeCompare(a.lastTouched ?? ''));
      v.leaves = leaves.slice(0, 6);
      v.hiddenLeaves = leaves.length - v.leaves.length;
    }
    return v;
  };
  const tree = build(root, 0);

  // tidy layout: leaves get consecutive rows, parents are centred on their children
  let y = 34;
  let maxDepth = 0;
  const place = (v: V) => {
    v.x = 24 + v.depth * COL;
    maxDepth = Math.max(maxDepth, v.depth);
    const childYs: number[] = [];
    for (const k of v.kids) {
      place(k);
      childYs.push(k.y);
    }
    const leafStart = y;
    if (v.leaves.length || v.hiddenLeaves) {
      maxDepth = Math.max(maxDepth, v.depth + 1);
      for (let i = 0; i < v.leaves.length + (v.hiddenLeaves ? 1 : 0); i++) {
        childYs.push(y);
        y += LEAF_ROW;
      }
    }
    if (childYs.length) v.y = (Math.min(...childYs) + Math.max(...childYs)) / 2;
    else {
      v.y = y;
      y += ROW;
    }
    (v as V & { leafStart: number }).leafStart = leafStart;
    y = Math.max(y, v.y + ROW); // keep a full row under every node so labels never collide
  };
  place(tree);
  const height = Math.max(160, y + 10);
  const width = 30 + (maxDepth + 1) * COL + 220;

  const edges: string[] = [];
  const nodes: string[] = [];
  const link = (x1: number, y1: number, x2: number, y2: number, cls: string) => {
    const mx = (x1 + x2) / 2;
    edges.push(`<path class="tl ${cls}" d="M${x1.toFixed(1)},${y1.toFixed(1)} C${mx.toFixed(1)},${y1.toFixed(1)} ${mx.toFixed(1)},${y2.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}"/>`);
  };

  const draw = (v: V) => {
    const n = v.n;
    const isRoot = v.depth === 0;
    const rr = isRoot ? 11 : r(n);
    const cls = [n.ch.n ? 'chg' : '', n.ch.agent ? 'ag' : '', n.ch.recent ? 'recent' : '', v.hasKids && !v.open ? 'closed' : '', isRoot ? 'root' : ''].join(' ');
    for (const k of v.kids) {
      const kr = r(k.n);
      link(v.x + rr + 2, v.y, k.x - kr - 2, k.y, k.n.ch.n ? (k.n.ch.recent ? 'hot live' : 'hot') : '');
      draw(k);
    }
    // changed-file leaves
    let ly = (v as V & { leafStart: number }).leafStart;
    for (const f of v.leaves) {
      const lx = v.x + COL;
      link(v.x + rr + 2, v.y, lx - 6, ly, f.byAgent ? 'hot ag' : 'hot');
      const fresh = f.lastTouched && Date.now() - Date.parse(f.lastTouched) < 120_000;
      nodes.push(`<g class="tleaf st-${f.status === '?' ? 'u' : f.status} ${f.byAgent ? 'ag' : ''} ${fresh ? 'fresh' : ''}" data-file="${esc(f.path)}" transform="translate(${lx.toFixed(1)},${ly.toFixed(1)})">
        <title>${esc(f.path)} — ${f.status === '?' ? 'untracked' : f.status} +${f.added} −${f.removed}${f.byAgent ? ` · edited by ${esc(f.byAgent)}` : ''}${f.lastTouched ? ` · ${ago(f.lastTouched)} ago` : ''}</title>
        <rect x="-4.5" y="-4.5" width="9" height="9" rx="2.5"/>
        <text x="10" y="4">${esc(f.path.split('/').pop())}</text>
        <text class="tmeta" x="${12 + Math.min(26, f.path.split('/').pop()!.length) * 6.6}" y="4">${f.added || f.removed ? `+${f.added} −${f.removed}` : ''}</text>
      </g>`);
      ly += LEAF_ROW;
    }
    if (v.hiddenLeaves) {
      nodes.push(`<g class="tleaf more" transform="translate(${(v.x + COL).toFixed(1)},${ly.toFixed(1)})"><text x="10" y="4">+${v.hiddenLeaves} more changed</text></g>`);
      link(v.x + rr + 2, v.y, v.x + COL - 6, ly, 'hot');
    }
    const meta = isRoot
      ? `${n.files.toLocaleString()} files${n.ch.n ? ` · ${n.ch.n} changed` : ''}`
      : `${n.files ? `${n.files}` : ''}${n.ch.n ? `${n.files ? ' · ' : ''}+${n.ch.add} −${n.ch.del}` : ''}`;
    const label = v.label.length > 24 ? '…' + v.label.slice(-23) : v.label;
    const internal = v.open && (v.kids.length > 0 || v.leaves.length > 0);
    nodes.push(`<g class="tn ${cls}" ${isRoot ? '' : `data-toggle="${esc(n.path)}" data-open="${v.open ? 1 : 0}"`} transform="translate(${v.x.toFixed(1)},${v.y.toFixed(1)})">
      <title>${esc(n.path || s.workspace)} — ${n.files} files, ${n.lines.toLocaleString()} lines${n.ch.n ? `\n${n.ch.n} changed (+${n.ch.add} −${n.ch.del})` : ''}${n.ch.agent ? '\nagent editing' : ''}${v.hasKids ? `\nclick to ${v.open ? 'collapse' : 'expand'}` : ''}</title>
      ${n.ch.agent ? `<circle class="halo" r="${(rr + 7).toFixed(1)}"/>` : n.ch.recent ? `<circle class="halo warm" r="${(rr + 6).toFixed(1)}"/>` : ''}
      <circle class="core" r="${rr.toFixed(1)}"/>
      ${v.hasKids && !v.open ? `<text class="plus" y="3.5">+</text>` : ''}
      <text class="tlabel" x="${(rr + 5).toFixed(1)}" y="${internal ? -5 : -1}">${esc(label)}</text>
      <text class="tmeta" x="${(rr + 5).toFixed(1)}" y="${internal ? 15 : 11}">${esc(meta)}</text>
    </g>`);
  };
  draw(tree);

  return `<div class="map-wrap"><svg class="tmap" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs><linearGradient id="tl-hot" x1="0" x2="1"><stop offset="0" stop-color="var(--cyan)" stop-opacity=".25"/><stop offset="1" stop-color="var(--cyan)" stop-opacity=".9"/></linearGradient></defs>
      <g>${edges.join('')}</g><g>${nodes.join('')}</g>
    </svg></div>
    <div class="legend"><span><i class="lg-node"></i>folder (size = files)</span><span><i class="lg-chg"></i>changed</span><span><i class="lg-hot"></i>active now</span><span><i class="lg-agent"></i>agent editing</span><span class="dim">click a folder to expand · click a file to open</span></div>`;
}

// ════════════════════════════════════════ LIST — compact folder tree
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
      <span class="time">${ago(f.lastTouched)}</span>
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
type P = { x: number; y: number; vx: number; vy: number };
const pos = new Map<string, P>();
let archTopo = '';
const W = 1000, H = 520;
const LANG_COLOR: Record<string, string> = { ts: '#3b82f6', js: '#facc15', py: '#22c55e', go: '#06b6d4', rs: '#f97316', vue: '#10b981', svelte: '#f43f5e', java: '#ef4444', kt: '#a855f7', cs: '#8b5cf6', rb: '#dc2626', php: '#818cf8', swift: '#fb923c', dart: '#38bdf8' };

function forceLayout(nodes: ArchNode[], edges: ArchEdge[]) {
  const ids = nodes.map((n) => n.id);
  nodes.forEach((n, i) => {
    if (pos.has(n.id)) return;
    const a = (i / nodes.length) * Math.PI * 2;
    pos.set(n.id, { x: W / 2 + Math.cos(a) * 220, y: H / 2 + Math.sin(a) * 160, vx: 0, vy: 0 });
  });
  for (const k of [...pos.keys()]) if (!ids.includes(k)) pos.delete(k);
  const P = ids.map((id) => pos.get(id)!);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const k = Math.sqrt((W * H) / Math.max(nodes.length, 1)) * 0.62;
  for (let it = 0; it < 320; it++) {
    const t = 1 - it / 320;
    for (let i = 0; i < P.length; i++)
      for (let j = i + 1; j < P.length; j++) {
        const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y;
        const f = (k * k) / Math.max(dx * dx + dy * dy, 25);
        P[i].vx += dx * f * 0.02; P[i].vy += dy * f * 0.02;
        P[j].vx -= dx * f * 0.02; P[j].vy -= dy * f * 0.02;
      }
    for (const e of edges) {
      const a = P[idx.get(e.from)!], b = P[idx.get(e.to)!];
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - k) / d) * 0.04 * Math.min(3, 1 + Math.log(e.weight));
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const p of P) {
      p.vx += (W / 2 - p.x) * 0.004; p.vy += (H / 2 - p.y) * 0.006;
      const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy), max = 18 * t + 1;
      if (sp > max) { p.vx = (p.vx / sp) * max; p.vy = (p.vy / sp) * max; }
      p.x = Math.min(W - 70, Math.max(70, p.x + p.vx)); p.y = Math.min(H - 40, Math.max(40, p.y + p.vy));
      p.vx *= 0.6; p.vy *= 0.6;
    }
  }
}

function renderDeps(s: MissionState): string {
  const a = s.arch;
  if (!a.nodes.length) return `<div class="empty">${a.building ? '<div class="scan"></div>Mapping the codebase…' : 'No source files found to map yet.'}</div>`;
  const topo = a.nodes.map((n) => n.id).join('|') + '#' + a.edges.map((e) => e.from + '>' + e.to).join('|');
  if (topo !== archTopo) {
    forceLayout(a.nodes, a.edges);
    archTopo = topo;
  }
  const xs = a.nodes.map((n) => pos.get(n.id)!.x), ys = a.nodes.map((n) => pos.get(n.id)!.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const sx = maxX - minX > 1 ? (W - 220) / (maxX - minX) : 0, sy = maxY - minY > 1 ? (H - 120) / (maxY - minY) : 0;
  const sc = Math.min(sx || sy || 1, sy || sx || 1, 2.2);
  const fit = new Map(a.nodes.map((n) => {
    const p = pos.get(n.id)!;
    return [n.id, { x: W / 2 + (p.x - (minX + maxX) / 2) * sc, y: H / 2 + (p.y - (minY + maxY) / 2) * sc }];
  }));
  const maxFiles = Math.max(...a.nodes.map((n) => n.files), 1);
  const maxW = Math.max(...a.edges.map((e) => e.weight), 1);
  const byId = new Map(a.nodes.map((n) => [n.id, n]));
  const r = (n: ArchNode) => 9 + Math.sqrt(n.files / maxFiles) * 22;
  const edges = a.edges
    .map((e) => {
      const p = fit.get(e.from), q = fit.get(e.to), nf = byId.get(e.from), nt = byId.get(e.to);
      if (!p || !q || !nf || !nt) return '';
      const hot = nf.hot > 0 || nt.hot > 0;
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
      const p1 = { x: p.x + (dx / len) * (r(nf) + 4), y: p.y + (dy / len) * (r(nf) + 4) }, q1 = { x: q.x - (dx / len) * (r(nt) + 6), y: q.y - (dy / len) * (r(nt) + 6) };
      const mx = (p1.x + q1.x) / 2 + dy * 0.1, my = (p1.y + q1.y) / 2 - dx * 0.1;
      return `<path class="edge ${hot ? 'hot' : ''}" d="M${p1.x.toFixed(1)},${p1.y.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${q1.x.toFixed(1)},${q1.y.toFixed(1)}" style="stroke-width:${(0.6 + (e.weight / maxW) * 2.4).toFixed(2)}" marker-end="url(#arrow)"/>`;
    })
    .join('');
  const nodes = a.nodes
    .map((n) => {
      const p = fit.get(n.id)!, rr = r(n), col = LANG_COLOR[n.lang] ?? '#94a3b8';
      const label = n.label.length > 22 ? '…' + n.label.slice(-21) : n.label;
      return `<g class="node ${n.hot > 0 ? 'hot' : ''} ${n.agent ? 'ag' : ''}" data-reveal="${esc(n.id)}" transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})">
        <title>${esc(n.id)} — ${n.files} files, ${n.lines.toLocaleString()} lines${n.hot ? `, activity ${n.hot}` : ''}${n.agent ? ', agent editing' : ''}</title>
        ${n.agent ? `<circle class="halo" r="${(rr + 10).toFixed(1)}"/>` : n.hot > 0 ? `<circle class="halo warm" r="${(rr + 7).toFixed(1)}"/>` : ''}
        <circle class="core" r="${rr.toFixed(1)}" style="--c:${col}"/>
        <circle class="ring" r="${(rr + 3).toFixed(1)}" style="--c:${col}"/>
        <text class="nlabel" y="${(rr + 14).toFixed(1)}">${esc(label)}</text>
        <text class="ncount" y="4">${n.files}</text>
      </g>`;
    })
    .join('');
  const langs = [...new Set(a.nodes.map((n) => n.lang))].filter(Boolean).slice(0, 6);
  return `<svg class="arch" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      <defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrowhead"/></marker></defs>
      <g class="edges">${edges}</g><g class="nodes">${nodes}</g>
    </svg>
    <div class="legend">${langs.map((l) => `<span><i style="background:${LANG_COLOR[l] ?? '#94a3b8'}"></i>${esc(l)}</span>`).join('')}<span><i class="lg-hot"></i>recent activity</span><span><i class="lg-agent"></i>agent editing</span><span class="dim">arrows = imports · click a module to reveal it</span></div>`;
}

// ════════════════════════════════════════ widget
let s0: MissionState | undefined;
export function renderCode(s: MissionState) {
  s0 = s;
  const compact = MODE === 'compact';
  const root = buildTree(s);
  const view = compact ? (ui.view === 'list' ? 'list' : 'files') : ui.view;
  const add = s.files.reduce((a, f) => a + f.added, 0), del = s.files.reduce((a, f) => a + f.removed, 0);
  const seg = (key: string, vals: [string, string][], cur: string) => `<span class="seg">${vals.map(([v, l]) => `<a class="${cur === v ? 'on' : ''}" data-${key}="${v}">${l}</a>`).join('')}</span>`;
  const tf = activeMode(s, root);
  setHtml(
    'h-code',
    `${s.arch.building ? '<span class="count pulse">indexing…</span>' : `<span class="add">+${add}</span> <span class="del">−${del}</span>`}${view === 'list' ? seg('tfilter', [['active', 'Active'], ['all', 'All']], tf) : ''}${
      compact ? seg('view', [['files', '🗂 Files'], ['list', '☰ Changes']], view) : seg('view', [['files', '🗂 Files'], ['map', '⌘ Map'], ['list', '☰ List'], ['deps', '⌬ Deps']], view)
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
      renderCode(s0 ?? s);
    }));
    return;
  }
  if (!s.arch.dirs.length && !s.files.length) {
    setHtml('b-code', `<div class="empty">${s.arch.building ? '<div class="scan"></div>Mapping the codebase…' : 'No source files found.'}</div>`);
    return;
  }
  setHtml('b-code', view === 'deps' ? renderDeps(s) : view === 'list' ? renderList(s, root) : renderMap(s, root));
}
