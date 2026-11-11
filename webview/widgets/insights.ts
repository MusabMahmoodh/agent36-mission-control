import type { DiskReport, Hotspot, InsightsReport, MissionState } from '../../src/shared/types';
import { ago, esc, post } from '../core';

/**
 * Codebase views beyond the Files tree (data computed in the extension, see src/workspace/insights.ts):
 *  - Hotspots: files that change most × are biggest (last 90 days): where review and refactoring pay off
 *  - Insights: languages, line health, largest files, TODO/FIXME, tests, how much agents change
 *  - Disk: ignored folders (dependencies, build output, caches) grouped by size, packages inside, manifests
 */

let insights: { report: InsightsReport; hotspots: Hotspot[]; at: number } | undefined;
let disk: { report: DiskReport; at: number } | undefined;
let asked = { insights: 0, disk: 0 };
let redraw: () => void = () => {};

export function onInsights(m: any, rerender: () => void) {
  redraw = rerender;
  if (m.type === 'insights') {
    if (m.pending) {
      asked.insights = 0; // ask again once indexing is done
      setTimeout(redraw, 3000);
    } else insights = { report: m.report, hotspots: m.hotspots, at: Date.now() };
  } else if (m.type === 'disk') disk = { report: m.report, at: Date.now() };
  redraw();
}

function need(kind: 'insights' | 'disk', maxAge: number, force = false) {
  const have = kind === 'insights' ? insights?.at : disk?.at;
  const now = Date.now();
  if (!force && have && now - have < maxAge) return;
  if (!force && now - asked[kind] < 15_000) return;
  asked[kind] = now;
  post(kind === 'disk' ? { type: 'disk', force } : { type: 'insights' });
}

export function rescanDisk() {
  disk = undefined;
  need('disk', 0, true);
  redraw();
}

const fmtN = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n.toLocaleString());
export function fmtBytes(b: number) {
  if (b >= 1e9) return `${(b / 1e9).toFixed(1)} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(b >= 1e8 ? 0 : 1)} MB`;
  if (b >= 1e3) return `${Math.round(b / 1e3)} KB`;
  return `${b} B`;
}
export const healthOf = (lines: number, t = { warn: 400, bad: 1000 }) => (lines >= t.bad ? 'bad' : lines >= t.warn ? 'warn' : 'ok');
const short = (p: string, max = 60) => (p.length <= max ? p : '…' + p.slice(p.length - max + 1));
const fileA = (p: string, max = 60) => `<a class="file" data-file="${esc(p)}" title="${esc(p)} (open in editor)">${esc(short(p, max))}</a>`;
const loading = (what: string) => `<div class="empty"><div class="scan"></div>${what}</div>`;

// ───────────────────────────────────────── Hotspots
export function renderHotspots(_s: MissionState): string {
  need('insights', 120_000);
  if (!insights) return loading('Reading 90 days of git history…');
  const hs = insights.hotspots;
  if (!hs.length) return `<div class="empty">No commits in the last 90 days.</div>`;
  const t = insights.report.thresholds;
  return `<div class="ins-intro"><b>Hotspots</b> are files that change often <i>and</i> are big: the best places to review, test and refactor (change frequency × size, last 90 days).</div>
  <div class="hot-table">
    <div class="hot-row head"><span>#</span><span>File</span><span>Hotspot</span><span title="lines in the file">Lines</span><span title="commits touching it in 90 days">Commits</span><span title="lines added + removed">Churn</span><span title="distinct authors">Authors</span><span title="commits by coding agents">Agents</span><span>Last</span></div>
    ${hs
      .map(
        (h, i) => `<div class="hot-row">
          <span class="dim">${i + 1}</span>
          <span class="hot-f">${fileA(h.path, 70)}</span>
          <span class="hot-bar"><i style="width:${h.score}%"></i><b>${h.score}</b></span>
          <span class="ln ${healthOf(h.lines, t)}">${fmtN(h.lines)}</span>
          <span>${h.commits}</span>
          <span class="dim">${fmtN(h.churn)}</span>
          <span class="${h.authors === 1 ? 'warn' : ''}" title="${h.authors === 1 ? 'single author: knowledge risk' : ''}">${h.authors}</span>
          <span class="${h.agentShare >= 0.5 ? 'ag' : 'dim'}">${Math.round(h.agentShare * 100)}%</span>
          <span class="dim">${h.last ? ago(new Date(h.last).toISOString()) : ''}</span>
        </div>`,
      )
      .join('')}
  </div>`;
}

// ───────────────────────────────────────── Insights
export function renderInsights(_s: MissionState): string {
  need('insights', 120_000);
  if (!insights) return loading('Measuring the codebase…');
  const r = insights.report;
  const code = r.health.ok + r.health.warn + r.health.bad || 1;
  const pct = (n: number) => (n / code) * 100;
  const maxLang = Math.max(1, ...r.languages.map((l) => l.lines));
  const card = (title: string, body: string, cls = '') => `<section class="ins ${cls}"><h3>${title}</h3>${body}</section>`;
  return `<div class="ins-grid">
    ${card(
      'Size',
      `<div class="big">${fmtN(r.lines)} <small>lines</small></div><div class="dim">${r.files.toLocaleString()} tracked files · ${r.activeFiles.toLocaleString()} changed in 90 days</div>`,
    )}
    ${card(
      'Line health',
      `<div class="hbar"><i class="ok" style="width:${pct(r.health.ok)}%"></i><i class="warn" style="width:${pct(r.health.warn)}%"></i><i class="bad" style="width:${pct(r.health.bad)}%"></i></div>
       <div class="hleg"><span><b class="dot-ok"></b>${r.health.ok.toLocaleString()} healthy <small>&lt;${r.thresholds.warn}</small></span><span><b class="dot-warn"></b>${r.health.warn.toLocaleString()} large <small>${r.thresholds.warn}–${r.thresholds.bad}</small></span><span><b class="dot-bad"></b>${r.health.bad.toLocaleString()} too big <small>${r.thresholds.bad}+</small></span></div>`,
    )}
    ${card(
      'Agents',
      `<div class="big">${Math.round(r.agentShare * 100)}% <small>of ${r.commits90.toLocaleString()} commits in 90 days</small></div>${
        r.agentFiles.length ? `<div class="ins-list">${r.agentFiles.map((f) => `<div>${fileA(f.path, 44)}<span class="dim">${f.commits}</span></div>`).join('')}</div>` : '<div class="dim">No agent-authored commits found (author or Co-Authored-By).</div>'
      }`,
    )}
    ${card(
      'Languages',
      `<div class="ins-list">${r.languages
        .map((l) => `<div class="lang"><span>${esc(l.name)}</span><span class="lbar"><i style="width:${(l.lines / maxLang) * 100}%"></i></span><span class="dim">${fmtN(l.lines)}</span></div>`)
        .join('')}</div>`,
    )}
    ${card(
      'Largest files',
      `<div class="ins-list">${r.largest.map((f) => `<div>${fileA(f.path, 44)}<span class="ln ${healthOf(f.lines, r.thresholds)}">${fmtN(f.lines)}</span></div>`).join('')}</div>`,
    )}
    ${card(
      'TODO / FIXME',
      `<div class="big">${r.todo.toLocaleString()} <small>markers</small></div>${r.todoFiles.length ? `<div class="ins-list">${r.todoFiles.map((f) => `<div>${fileA(f.path, 44)}<span class="dim">${f.count}</span></div>`).join('')}</div>` : ''}`,
    )}
    ${card(
      'Tests',
      `<div class="big">${Math.round(r.tests.ratio * 100)}% <small>of lines are tests</small></div><div class="dim">${r.tests.files.toLocaleString()} test files · ${fmtN(r.tests.lines)} lines</div><div class="hbar"><i class="ok" style="width:${Math.min(100, r.tests.ratio * 100)}%"></i></div>`,
    )}
  </div>`;
}

// ───────────────────────────────────────── Disk
const GROUP_ICON: Record<string, string> = { Dependencies: 'package', 'Build output': 'tools', Caches: 'history', 'Logs & data': 'output', 'Secrets & env': 'key', Other: 'folder' };
export function renderDisk(_s: MissionState): string {
  need('disk', 10 * 60_000);
  if (!disk) return loading('Measuring ignored folders (dependencies, builds, caches)…');
  const r = disk.report;
  const max = Math.max(1, ...r.groups.map((g) => g.bytes));
  const groups = r.groups
    .map(
      (g) => `<section class="dg">
        <div class="dg-h"><i class="codicon codicon-${GROUP_ICON[g.name] ?? 'folder'}"></i><b>${esc(g.name)}</b><span class="dim">${g.count} item${g.count === 1 ? '' : 's'}</span><span class="dg-bar"><i style="width:${(g.bytes / max) * 100}%"></i></span><b class="dg-s">${fmtBytes(g.bytes)}</b></div>
        ${g.items
          .map(
            (i) => `<div class="dg-i"><i class="codicon codicon-${i.dir ? 'folder' : 'file'}"></i><a class="lnk" data-reveal="${esc(i.path)}" title="Reveal in Explorer">${esc(short(i.path, 70))}</a><span class="dg-ib"><i style="width:${(i.bytes / Math.max(1, g.items[0].bytes)) * 100}%"></i></span><span class="dim">${fmtBytes(i.bytes)}</span></div>`,
          )
          .join('')}
      </section>`,
    )
    .join('');
  const inside = r.inside
    .map(
      (d) => `<section class="dg"><div class="dg-h"><i class="codicon codicon-library"></i><b>Inside ${esc(d.parent)}</b><span class="dim">${d.count} packages</span></div>
      ${d.items.map((i) => `<div class="dg-i"><i class="codicon codicon-package"></i><a class="lnk" data-reveal="${esc(i.path)}">${esc(i.name)}</a><span class="dg-ib"><i style="width:${(i.bytes / Math.max(1, d.items[0].bytes)) * 100}%"></i></span><span class="dim">${fmtBytes(i.bytes)}</span></div>`).join('')}</section>`,
    )
    .join('');
  const declared = r.declared.length
    ? `<section class="dg"><div class="dg-h"><i class="codicon codicon-references"></i><b>Declared dependencies</b><span class="dim">${r.declared.length} manifest${r.declared.length === 1 ? '' : 's'}</span></div>
      ${r.declared.map((d) => `<div class="dg-i"><i class="codicon codicon-file-code"></i>${fileA(d.file, 60)}<span class="dim">${esc(d.ecosystem)}</span><span><b>${d.deps}</b> deps${d.dev ? ` · ${d.dev} dev` : ''}</span></div>`).join('')}</section>`
    : '';
  return `<div class="disk-top"><div class="big">${fmtBytes(r.total)} <small>in ignored folders &amp; files</small></div><span class="dim">${r.trackedFiles.toLocaleString()} tracked files · measured in ${(r.took / 1000).toFixed(1)}s ${ago(new Date(disk.at).toISOString()) === 'now' ? '' : `· ${ago(new Date(disk.at).toISOString())} ago`}${r.capped ? ' · list capped at 3,000 entries' : ''}</span><button class="btn xs" data-disk-rescan="1"><i class="codicon codicon-refresh"></i> Rescan</button></div>
    <div class="disk-cols"><div>${groups || '<div class="empty sm">Nothing ignored takes space.</div>'}</div><div>${inside}${declared}</div></div>`;
}
