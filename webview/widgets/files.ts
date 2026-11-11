import type { DirListing, FileActivity, MissionState } from '../../src/shared/types';
import { dirKey } from '../../src/shared/types';
import { ago, esc, post, ui } from '../core';
import type { TN } from './code';

/**
 * FILES: an explorer-style tree of every tracked file, loaded one folder at a time from the
 * extension (so a 60k-file monorepo costs nothing until you open a folder), overlaid with live
 * activity: changed files, agent edits, +/− counts and folders that contain changes.
 */

interface Listing {
  dirs: [string, number][];
  files: string[];
  more: number;
  dirLines: Map<string, number>;
  fileLines: Map<string, number>;
}

// line health: files under 400 lines are fine, 400–1000 getting large, 1000+ too big (code files only)
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|jac|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|rb|php|vue|svelte|scala|dart|ex|exs|lua|sh)$/i;
const fmtL = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n.toLocaleString());
function linesCell(n: number | undefined, name: string, dir = false) {
  if (n === undefined || n < 0) return '<span class="lncell"></span>';
  const h = !dir && CODE.test(name) ? (n >= 1000 ? 'bad' : n >= 400 ? 'warn' : 'ok') : 'na';
  return `<span class="lncell ${h}" title="${n.toLocaleString()} lines${h === 'bad' ? ' (too big: consider splitting)' : h === 'warn' ? ' (getting large)' : ''}">${h !== 'na' ? '<i></i>' : ''}${fmtL(n)}</span>`;
}

const cache = new Map<string, Listing>();
const pending = new Set<string>();
let cacheKey = '';
let search: { q: string; matches: string[]; total: number } | undefined;
let searchSent = '';
let rerender: () => void = () => {};

/** Messages from the extension (listDir replies). */
export function onDirListing(m: DirListing, redraw: () => void) {
  rerender = redraw;
  // Only renderFiles() decides the current key (from state). A reply for another key is stale:
  // drop it. Clearing the cache here instead could ping-pong forever and flood the extension host.
  if (cacheKey && m.key !== cacheKey) return;
  if (m.q !== undefined) {
    if (m.q === ui.q.trim()) search = { q: m.q, matches: m.matches ?? [], total: m.total ?? 0 };
  } else if (m.path !== undefined) {
    pending.delete(m.path);
    const dirs = m.dirs ?? [];
    const files = m.files ?? [];
    cache.set(m.path, {
      dirs,
      files,
      more: m.more ?? 0,
      dirLines: new Map(dirs.map(([n], i) => [n, m.dirLines?.[i] ?? -1])),
      fileLines: new Map(files.map((n, i) => [n, m.fileLines?.[i] ?? -1])),
    });
  }
  redraw();
}

function request(path: string) {
  if (cache.has(path) || pending.has(path)) return;
  pending.add(path);
  post({ type: 'listDir', path });
  // if no reply arrives (extension busy, view reloaded), ask again instead of showing 'loading…' forever
  setTimeout(() => {
    if (pending.delete(path) && !cache.has(path)) rerender();
  }, 4000);
}

const EXT_COLOR: Record<string, string> = {
  ts: '#3b82f6', tsx: '#3b82f6', js: '#facc15', jsx: '#facc15', mjs: '#facc15', cjs: '#facc15', json: '#a3a3a3', md: '#94a3b8', py: '#22c55e', jac: '#f97316',
  go: '#06b6d4', rs: '#f97316', java: '#ef4444', kt: '#a855f7', css: '#38bdf8', scss: '#ec4899', html: '#fb923c', vue: '#10b981', svelte: '#f43f5e',
  yml: '#f87171', yaml: '#f87171', toml: '#a3a3a3', sh: '#84cc16', rb: '#dc2626', php: '#818cf8', swift: '#fb923c', c: '#60a5fa', cpp: '#60a5fa', h: '#60a5fa',
  png: '#c084fc', svg: '#fbbf24', lock: '#64748b',
};
function fileIcon(name: string) {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  const label = ext ? ext.slice(0, 3) : '·';
  return `<span class="ficon" style="--c:${EXT_COLOR[ext] ?? '#64748b'}">${esc(label)}</span>`;
}

function fileRow(path: string, name: string, depth: number, f: FileActivity | undefined, now: number, lines?: number) {
  const fresh = f?.lastTouched && now - Date.parse(f.lastTouched) < 120_000;
  const st = f ? (f.status === '?' ? 'U' : f.status) : '';
  return `<div class="fr file ${f ? 'chg' : ''} ${f?.byAgent ? 'ag' : ''} ${fresh ? 'fresh' : ''} ${st === 'D' ? 'gone' : ''}" style="--d:${depth}" data-file="${esc(path)}" title="${esc(path)}${f?.byAgent ? `\nedited by ${esc(f.byAgent)}` : ''}">
    <span class="caret"></span>${fileIcon(name)}<span class="fname">${esc(name)}</span>
    ${f?.byAgent ? '<span class="tag bot">AGENT</span>' : ''}
    <span class="tfill"></span>
    ${f && (f.added || f.removed) ? `<span class="tdelta"><span class="add">+${f.added}</span> <span class="del">−${f.removed}</span></span>` : ''}
    ${st ? `<span class="st st-${st === 'U' ? 'u' : st}">${st}</span>` : ''}
    ${f?.lastTouched ? `<span class="time">${ago(f.lastTouched)}</span>` : ''}
    ${linesCell(lines, name)}
  </div>`;
}

export function renderFiles(s: MissionState, root: TN, redraw: () => void): string {
  rerender = redraw;
  const key = dirKey(s.arch);
  if (key !== cacheKey) {
    cache.clear();
    pending.clear();
    cacheKey = key;
  }
  if (!s.arch.builtAt) return `<div class="empty">${s.arch.building ? '<div class="scan"></div>Indexing files…' : 'No files indexed yet.'}</div>`;

  const now = Date.now();
  const byPath = new Map(s.files.map((f) => [f.path, f]));
  const q = ui.q.trim();
  const rows: string[] = [];

  // ── search: flat results grouped by folder
  if (q) {
    if (searchSent !== q) {
      searchSent = q;
      search = undefined;
      post({ type: 'listDir', q });
    }
    if (!search || search.q !== q) return `<div class="empty sm"><div class="scan"></div>Searching…</div>`;
    if (!search.matches.length) return `<div class="empty sm">No files match “${esc(q)}”.</div>`;
    let lastDir = '\0';
    for (const p of search.matches) {
      const i = p.lastIndexOf('/');
      const dir = i > 0 ? p.slice(0, i) : '';
      if (dir !== lastDir) {
        lastDir = dir;
        rows.push(`<div class="fr grp" style="--d:0"><span class="dname">${esc(dir || s.workspace)}/</span></div>`);
      }
      rows.push(fileRow(p, p.slice(i + 1), 1, byPath.get(p), now));
    }
    return `<div class="ftree">${rows.join('')}</div>${search.total > search.matches.length ? `<div class="dim more-n">Showing ${search.matches.length} of ${search.total.toLocaleString()} matches — refine the filter.</div>` : ''}`;
  }
  searchSent = '';

  // change info per folder comes from the activity tree
  const chg = new Map<string, TN>();
  const walk = (n: TN) => {
    chg.set(n.path, n);
    for (const k of n.kids.values()) walk(k);
  };
  walk(root);

  const LIMIT = 2500;
  const draw = (dir: string, depth: number) => {
    const l = cache.get(dir);
    if (!l) {
      request(dir);
      rows.push(`<div class="fr loading" style="--d:${depth}"><span class="caret"></span><span class="dim">loading…</span></div>`);
      return;
    }
    for (const [name, count] of l.dirs) {
      if (rows.length > LIMIT) return;
      const p = dir ? `${dir}/${name}` : name;
      const c = chg.get(p)?.ch;
      const open = ui.fopen[p] ?? (!!c?.n && depth < 3);
      rows.push(`<div class="fr dir ${c?.n ? 'chg' : ''} ${c?.agent ? 'ag' : ''} ${c?.recent ? 'recent' : ''}" style="--d:${depth}" data-fopen="${esc(p)}" data-open="${open ? 1 : 0}" title="${esc(p)} — ${count.toLocaleString()} files">
        <span class="caret">${open ? '▾' : '▸'}</span><span class="dicon ${open ? 'open' : ''}"></span><span class="dname">${esc(name)}</span>
        ${c?.agent ? '<span class="tag bot">AGENT</span>' : ''}
        ${c?.n ? `<span class="fbadge" title="${c.n} changed">${c.n}</span>` : ''}
        <span class="tfill"></span>
        ${c?.n ? `<span class="tdelta"><span class="add">+${c.add}</span> <span class="del">−${c.del}</span></span>` : ''}
        <span class="tcount">${count.toLocaleString()}</span>
        ${linesCell(l.dirLines.get(name), name, true)}
        <a class="treveal" title="Reveal in Explorer" data-reveal="${esc(p)}">↗</a>
      </div>`);
      if (open) draw(p, depth + 1);
    }
    const listed = new Set(l.files);
    for (const name of l.files) {
      if (rows.length > LIMIT) return;
      const p = dir ? `${dir}/${name}` : name;
      rows.push(fileRow(p, name, depth, byPath.get(p), now, l.fileLines.get(name)));
    }
    // deleted files are no longer tracked: show them from git status
    for (const f of s.files) {
      const i = f.path.lastIndexOf('/');
      if ((i > 0 ? f.path.slice(0, i) : '') === dir && !listed.has(f.path.slice(i + 1)) && f.status === 'D') rows.push(fileRow(f.path, f.path.slice(i + 1), depth, f, now));
    }
    if (l.more) rows.push(`<div class="fr more" style="--d:${depth}"><span class="caret"></span><span class="dim">+${l.more.toLocaleString()} more files — use the filter</span></div>`);
  };
  draw('', 0);
  return `<div class="ftree">${rows.join('')}</div>${rows.length > LIMIT ? '<div class="dim more-n">Tree truncated — collapse folders or use the filter.</div>' : ''}`;
}

export const filesRerender = () => rerender();
