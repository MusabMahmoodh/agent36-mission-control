import type { AgentEvent, AgentSession, Deployment, InboxItem, MissionState, PullRequest, UsageState } from '../../src/shared/types';
import { agoEl, cmd, esc, fileLink, invalidate, setHtml, shortPath, ui } from '../core';
import { renderSetup } from './inbox';
import { celebration } from '../celebrate';
import { afterConnectRender, connectBody, connectHead } from '../connect';
import { serviceEditBody, serviceEditLive, serviceEditTitle, servicesCardHtml } from './services';
import { afterFillRender, editBody, editLive, editTitle, fillBody, fillTitle, pickBody, pickHead, renderTemplates, syncFilterInputs, templateFilter } from './templates';
import { addWidgetBody, addWidgetHead, focusAddWidget, renderCustomWidgets } from './custom';

/**
 * The full dashboard ("deck"): three columns.
 *   left   — workflow: git (changes / commits / pull requests), deployments, notifications, todo
 *   center — the agents: robots (each with toasts of what it is doing), KPI tiles (usage, sessions, MCP), command bar
 *   right  — agentic work and files: the selected agent in detail, the codebase
 */

// ─────────────────────────────────────────── shell
/** The expand button every widget carries: that widget takes the whole dashboard, Esc brings it back. */
export const expandBtn = (id: string) =>
  `<button class="btn icon xs w-expand" data-focus="${id}" title="Expand this widget (Esc shrinks it back)"><i class="codicon codicon-screen-full"></i><i class="codicon codicon-screen-normal"></i></button>`;

const card = (id: string, ico: string, title: string, extra = '', cls = '') =>
  `<section class="card dk ${cls}" id="${id}">
    <div class="card-head"><span class="ico">${ico}</span><h2>${title}</h2><div class="head-extra" id="h-${id}">${extra}</div>${expandBtn(id)}</div>
    <div class="card-body" id="b-${id}"></div>
  </section>`;

export function deckShell(codeCard: string) {
  return `<div class="deck3">
    <aside class="colL">
      ${card('d-sys', '<i class="codicon codicon-pulse"></i>', 'System')}
      ${card('d-git', '<i class="codicon codicon-source-control"></i>', 'Git')}
      ${card('d-deploys', '<i class="codicon codicon-server-process"></i>', 'Services')}
      ${card('rail', '<i class="codicon codicon-bell"></i>', 'Notifications', '', 'bell-card')}
      ${card('d-todo', '<i class="codicon codicon-checklist"></i>', 'Todo')}
    </aside>
    <main class="colC">
      <section class="hero" id="hero">
        <div class="hero-top"><div class="hero-l" id="hero-top"></div><div class="tiles" id="kpis"></div><div class="hero-r" id="hero-r"></div></div>
        <div class="stage" id="stage"></div>
      </section>
      <div id="cmdslot"></div>
      <section class="card dk agentx" id="d-agent">
        <div class="ax-tabs" id="ax-tabs"></div>
        <div class="card-body" id="b-d-agent"></div>
      </section>
      ${card('d-sessions', '<i class="codicon codicon-history"></i>', 'Sessions', '<input id="sess-q2" class="sess-q" placeholder="Search sessions…" autocomplete="off" />')}
    </main>
    <aside class="colR">
      ${card('d-templates', '<i class="codicon codicon-symbol-snippet"></i>', 'Templates', '<input id="tpl-q" class="sess-q" placeholder="Filter…" autocomplete="off" hidden /><button class="btn xs icon" data-tpl-new="1" title="New template"><i class="codicon codicon-add"></i></button>', 'tpl-card')}
      ${codeCard}
    </aside>
  </div>
  <div class="dpop hidden" id="dpop"><div class="dpop-head" id="dpop-head"></div><div class="dpop-body" id="dpop-body"></div></div>`;
}

// ─────────────────────────────────────────── rotation
// The Git card cycles Pull requests → Changes → Commits, 30 s each.
// It holds still while hovered, and for a minute after the user clicks, scrolls or picks a view.
const GIT_VIEWS = ['prs', 'changes', 'commits'] as const;
type GitView = (typeof GIT_VIEWS)[number];
const GIT_SECS: Record<GitView, number> = { prs: 30, changes: 30, commits: 30 };
let gitView: GitView = 'prs';
let gitSince = Date.now();
let gitTouched = 0;
let usageIdx = 0;
let usageSince = Date.now();

const hovering = (id: string) => !!document.getElementById(id)?.matches(':hover');

/** Called every second; returns true when something rotated (caller re-renders). */
export function tickRotation(s: MissionState | undefined): boolean {
  if (!s) return false;
  const now = Date.now();
  let changed = false;
  const views = GIT_VIEWS.filter((v) => v !== 'prs' || s.git.prs.length);
  if (!views.includes(gitView)) {
    gitView = views[0];
    gitSince = now;
    changed = true;
  }
  const paused = hovering('d-git') || now - gitTouched < 60_000;
  if (paused) gitSince = now;
  else if (now - gitSince >= GIT_SECS[gitView] * 1000 && views.length > 1) {
    gitView = views[(views.indexOf(gitView) + 1) % views.length];
    gitSince = now;
    changed = true;
  }
  const n = s.usage?.plan?.limits.length ?? 0;
  if (n > 1 && !hovering('t-usage') && now - usageSince >= 20_000) {
    usageIdx = (usageIdx + 1) % n;
    usageSince = now;
    changed = true;
  }
  return changed;
}

/** Any click / scroll / pick inside the Git card pauses its rotation for a minute. */
export function touchGit(v?: string) {
  if (v && (GIT_VIEWS as readonly string[]).includes(v)) gitView = v as GitView;
  gitTouched = Date.now();
  gitSince = Date.now();
}

// ─────────────────────────────────────────── helpers
const PALETTE = ['#fb923c', '#34d399', '#818cf8', '#f472b6', '#22d3ee', '#facc15'];
export function hue(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}
const GLYPH = ['✦', '✺', '✧', '❖', '✶', '✹'];
export const glyph = (id: string) => GLYPH[PALETTE.indexOf(hue(id))];

export const VERB: Record<AgentEvent['kind'], [string, string, string]> = {
  edit: ['editing', 'edited', 'Edit'],
  read: ['reading', 'read', 'Read'],
  search: ['searching', 'searched', 'Search'],
  run: ['running', 'ran', 'Run'],
  web: ['browsing', 'browsed', 'Web'],
  task: ['planning', 'planned', 'Plan'],
  other: ['working', 'used', 'Tool'],
};

export function fmtTok(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

export function sparkSvg(key: string, values: number[], w = 120, h = 28, color = 'var(--cyan)') {
  if (!values.length) values = [0];
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [i * step, h - 2 - (v / max) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const gid = 'sg-' + key.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24);
  const last = pts[pts.length - 1];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" width="100%" height="${h}">
    <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="${line}L${w},${h}L0,${h}Z" fill="url(#${gid})"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
    <circle cx="${last[0]}" cy="${last[1]}" r="2.4" fill="${color}"/>
  </svg>`;
}


export function activeSessions(s: MissionState) {
  return s.agents.sessions.filter((x) => x.status !== 'done' || Date.now() - Date.parse(x.lastActivity) < 6 * 3600_000);
}

function selected(s: MissionState): AgentSession | undefined {
  const list = activeSessions(s);
  return list.find((x) => x.id === ui.sel) ?? list[0];
}

export const currentEvent = (a: AgentSession) => a.events[0];
const lastEdit = (a: AgentSession) => a.events.find((e) => e.kind === 'edit');
const viewAll = (attrs: string, label = 'View all') => `<a class="viewall" ${attrs}>${label} →</a>`;

function hms(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/** Live clocks: elements with data-since (elapsed) or data-until (countdown). */
export function tickClocks() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-since]')) el.textContent = hms(Date.now() - Number(el.dataset.since));
  for (const el of document.querySelectorAll<HTMLElement>('[data-until]')) {
    const m = Math.max(0, Math.round((Number(el.dataset.until) - Date.now()) / 60000));
    el.textContent = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
  }
}

// ─────────────────────────────────────────── left column
function changesHtml(s: MissionState) {
  if (!s.files.length) return '<div class="empty sm">Working tree clean ✓</div>';
  return [...s.files]
    .sort((a, b) => (b.lastTouched ?? '').localeCompare(a.lastTouched ?? '') || b.added + b.removed - (a.added + a.removed))
    .slice(0, 6)
    .map((f) => {
      const st = f.status === '?' ? 'U' : f.status;
      const name = f.path.split('/').pop() || f.path;
      return `<div class="mrow" data-file="${esc(f.path)}" title="${esc(f.path)}${f.byAgent ? `\nedited by ${esc(f.byAgent)}` : ''}"><span class="st st-${st === 'U' ? 'u' : st}">${st}</span><span class="mtxt">${esc(name)} <small class="inl">${esc(f.path.slice(0, -name.length - 1))}</small></span>${f.byAgent ? '<i class="codicon codicon-sparkle ag-ic" title="edited by an agent"></i>' : ''}<span class="tdelta"><span class="add">+${f.added}</span> <span class="del">−${f.removed}</span></span></div>`;
    })
    .join('') + (s.files.length > 6 ? `<a class="viewall more-l" data-cmd="workbench.view.scm" data-args="[]">${s.files.length - 6} more in Source Control →</a>` : '');
}

function commitsHtml(s: MissionState) {
  const c = s.git.commits ?? [];
  if (!c.length) return '<div class="empty sm">No commits yet.</div>';
  return c
    .slice(0, 6)
    .map((x) => `<div class="mrow gcommit" title="${esc(`${x.hash} · ${x.author}\n${x.subject}`)}"><i class="codicon codicon-git-commit"></i><span class="mtxt">${esc(x.subject)}</span><span class="mnum">${esc(x.hash)}</span>${agoEl(x.ts)}</div>`)
    .join('');
}

function renderGit(s: MissionState) {
  const g = s.git;
  const changes = s.files.length;
  const add = s.files.reduce((a, f) => a + f.added, 0);
  const del = s.files.reduce((a, f) => a + f.removed, 0);
  const byAgents = s.files.filter((f) => f.byAgent).length;
  const opt = (v: GitView, label: string) => `<option value="${v}" ${gitView === v ? 'selected' : ''}>${label}</option>`;
  setHtml(
    'h-d-git',
    `<select class="dsel" id="git-view" title="Pull requests, changes and commits take turns every 30 s. Hover or click to hold.">${opt('changes', `Changes${changes ? ` · ${changes}` : ''}`)}${opt('commits', 'Commits')}${opt('prs', `Pull requests${g.prs.length ? ` · ${g.prs.length}` : ''}`)}</select>${cmd('<i class="codicon codicon-refresh"></i>', 'git.fetch', [], 'xs icon', 'Fetch')}${cmd('<i class="codicon codicon-source-control"></i>', 'workbench.view.scm', [], 'xs icon', 'Open Source Control')}`,
  );
  if (!g.branch) {
    setHtml('b-d-git', `<div class="empty sm">Not a git repository.</div>`);
    return;
  }
  const sync =
    g.upstream === undefined
      ? `<span class="dim">no upstream</span>${cmd('Publish', 'git.publish', [], 'xs')}`
      : `<span class="gsync" title="${esc(g.upstream)}"><span title="behind">${g.behind ?? 0}<i class="codicon codicon-arrow-down"></i></span><span title="ahead">${g.ahead ?? 0}<i class="codicon codicon-arrow-up"></i></span></span>${
          g.behind ? cmd('Pull', 'git.pull', [], 'xs') : ''
        }${g.ahead ? cmd('Push', 'git.push', [], 'xs primary') : ''}${!g.ahead && !g.behind ? cmd('<i class="codicon codicon-sync"></i>', 'git.sync', [], 'xs icon', 'Sync') : ''}`;
  const view = gitView === 'commits' ? commitsHtml(s) : gitView === 'prs' ? prListHtml(s) : changesHtml(s);
  setHtml(
    'b-d-git',
    `<div class="gbranch"><a class="gname" data-cmd="git.checkout" data-args="[]" title="Switch branch"><i class="codicon codicon-git-branch"></i>${esc(g.branch)}</a><span class="gright">${sync}</span></div>
    <div class="gchanges">${
      changes
        ? `<span><b>${changes}</b> change${changes === 1 ? '' : 's'}</span><span class="add">+${add}</span><span class="del">−${del}</span>${byAgents ? `<span class="dim">${byAgents} by agents</span>` : ''}${g.stashes ? `<span class="dim">${g.stashes} stash${g.stashes === 1 ? '' : 'es'}</span>` : ''}<span class="gright">${cmd('Commit', 'git.commit', [], 'xs')}</span>`
        : `<span class="dim">Working tree clean</span>${g.stashes ? `<span class="dim">${g.stashes} stash${g.stashes === 1 ? '' : 'es'}</span>` : ''}`
    }</div>
    <div class="gview" data-view-name="${gitView}">${view}</div>`,
  );
}

function prState(p: PullRequest): [string, string] {
  if (p.ci === 'fail') return ['Failing', 'bad'];
  if (p.draft) return ['Draft', 'mute'];
  if (p.reviewState === 'approved') return ['Approved', 'ok'];
  if (p.reviewState === 'changes') return ['Changes', 'warn'];
  if (p.reviewState === 'pending') return ['Review', 'vio'];
  return ['Open', 'ok'];
}

const CI_ICON: Record<string, [string, string, string]> = {
  ok: ['pass-filled', 'ok', 'CI passed'],
  fail: ['error', 'bad', 'CI failing'],
  running: ['sync codicon-modifier-spin', 'vio', 'CI running'],
  pending: ['circle-large-outline', 'mute', 'CI pending'],
  idle: ['circle-slash', 'mute', 'CI cancelled'],
  unknown: ['circle-outline', 'mute', 'no CI'],
};
const ciIcon = (p: PullRequest) => {
  const [ic, tone, label] = CI_ICON[p.ci] ?? CI_ICON.unknown;
  return `<span class="ci-ic ${tone}" title="${esc(`${label}${p.ciSummary ? ` · ${p.ciSummary}` : ''}`)}"><i class="codicon codicon-${ic}"></i></span>`;
};

function prListHtml(s: MissionState) {
  const g = s.git;
  if (g.loading) return `<div class="empty sm"><div class="scan"></div></div>`;
  if (g.provider === 'none') return `<div class="empty sm">No GitHub/GitLab remote.${cmd('Choose provider', 'agent36.connectGit', [], 'xs')}</div>`;
  if (g.needsAuth) return `<div class="empty sm">${cmd(`Connect ${g.provider === 'gitlab' ? 'GitLab' : 'GitHub'}`, 'agent36.connectGit', [], 'primary')}</div>`;
  if (g.error) return `<div class="err">⚠ ${esc(g.error)}</div>`;
  if (!g.prs.length) return `<div class="empty sm">No open pull requests ✦</div>`;
  return (
    g.prs
      .slice(0, 6)
      .map((p) => {
        const [label, tone] = prState(p);
        return `<div class="mrow pr-mini" data-url="${esc(p.url)}" title="${esc(`${p.title} — ${p.ciSummary} · ${p.reviews}`)}">
          <span class="mic ${p.isBot ? 'ai' : ''}">${p.isBot ? '<i class="codicon codicon-sparkle"></i>' : '<i class="codicon codicon-git-pull-request"></i>'}</span>
          <span class="mnum">#${esc(p.number)}</span><span class="mtxt">${esc(p.title)}</span>
          ${ciIcon(p)}<span class="spill ${tone}">${label}</span>${agoEl(p.updatedAt)}
        </div>`;
      })
      .join('') + (g.repoUrl ? `<a class="viewall more-l" data-url="${esc(g.repoUrl + (g.provider === 'gitlab' ? '/-/merge_requests' : '/pulls'))}">All pull requests →</a>` : '')
  );
}

function renderDeploysMini(s: MissionState) {
  // configured services replace the platform list; detected ones are offered above it
  const svc = servicesCardHtml(s);
  if (svc !== null && s.services?.length) {
    const down = s.services.filter((v) => v.health?.state === 'down' || v.check?.state === 'down').length;
    const failed = s.services.filter((v) => v.deploy?.state === 'fail').length;
    setHtml(
      'h-d-deploys',
      `${down ? `<span class="spill bad">${down} down</span>` : failed ? '<span class="spill bad">deploy failed</span>' : '<span class="spill ok">● all up</span>'}<button class="btn xs icon" data-svc-edit="new" title="Add a service (any URL, pipeline or command)"><i class="codicon codicon-add"></i></button>`,
    );
    setHtml('b-d-deploys', svc);
    return;
  }
  const svcPrefix = svc ?? '';
  const latest: [string, Deployment, string | undefined][] = [];
  for (const t of s.deploys) {
    const prod = t.deployments.find((d) => d.isProduction);
    const first = t.deployments[0];
    for (const d of [first, prod]) if (d && !latest.some(([, x]) => x === d)) latest.push([t.label, d, t.consoleUrl]);
  }
  const errs = s.deploys.filter((t) => t.error);
  const failing = latest.some(([, d]) => d.status === 'fail');
  const running = latest.some(([, d]) => d.status === 'running');
  const health = !s.deploys.length ? '' : failing ? '<span class="spill bad">Failing</span>' : running ? '<span class="spill vio">Deploying</span>' : latest.length ? '<span class="spill ok">● Healthy</span>' : '';
  setHtml(
    'h-d-deploys',
    health + (s.deploys[0]?.consoleUrl ? viewAll(`data-url="${esc(s.deploys[0].consoleUrl)}"`) : '') + '<button class="btn xs icon" data-connect="" title="Connect a platform (Netlify, Vercel, Render, CI)"><i class="codicon codicon-add"></i></button>',
  );
  const suggest = s.deploySuggest
    ? `<div class="dep-suggest"><span>This repo has <code>${esc(s.deploySuggest.file)}</code>.</span><button class="btn xs primary" data-connect="${esc(s.deploySuggest.id)}">Connect ${esc(s.deploySuggest.name)}</button></div>`
    : '';
  if (!s.deploys.length) {
    setHtml('b-d-deploys', svcPrefix + suggest || `<div class="empty sm"><button class="btn primary" data-connect="">Connect Netlify / Vercel / Render</button></div>`);
    return;
  }
  // targets that have nothing to list say why (still checking, no runs yet), instead of an empty card
  const quiet = s.deploys
    .filter((t) => !t.error && !t.deployments.length)
    .map((t) => `<div class="mrow dep-quiet"><span class="dep-ic idle">◆</span><span class="mtxt"><b>${esc(t.label)}</b><small>${s.deploysLoaded === false || (!t.connected && !s.deploysLoaded) ? 'checking…' : t.provider === 'github-actions' ? 'no workflow runs in this repository yet' : 'no deployments yet'}</small></span>${t.consoleUrl ? `<a class="lnk" data-url="${esc(t.consoleUrl)}">open ↗</a>` : ''}</div>`)
    .join('');
  setHtml(
    'b-d-deploys',
    svcPrefix +
    errs.map((t) => `<div class="err">⚠ ${esc(t.label)}: ${esc(t.error)}</div>`).join('') +
      quiet +
      latest
        .slice(0, 4)
        .map(
          ([label, d]) => `<div class="mrow dep-mini ${d.status}" ${d.url ? `data-url="${esc(d.url)}"` : ''} title="${esc(d.message || '')}">
          <span class="dep-ic ${d.status}">◆</span>
          <span class="mtxt"><b>${esc(label.split('·').pop()!.trim())}</b> · ${esc(d.isProduction ? 'Production' : d.env)}<small>${esc(d.message || d.commit || '')}</small></span>
          <span class="dep-st ${d.status}">${d.status === 'ok' ? 'Live' : esc(d.statusText || d.status)} · ${agoEl(d.createdAt, 'ago')}</span>
        </div>`,
        )
        .join('') + suggest,
  );
}

const SEV_IC: Record<string, string> = { error: '<i class="codicon codicon-error"></i>', warn: '<i class="codicon codicon-warning"></i>', info: '<i class="codicon codicon-info"></i>', success: '<i class="codicon codicon-pass-filled"></i>' };
const primaryIdx = (i: InboxItem) => {
  const p = i.actions.findIndex((a) => a.primary);
  return p >= 0 ? p : i.actions.length ? 0 : -1;
};

function renderNotifsMini(s: MissionState) {
  const unread = s.inbox.filter((i) => !i.read).length;
  const snoozed = Date.now() < s.snoozedUntil;
  setHtml(
    'h-rail',
    `${unread ? `<b class="nbub">${unread}</b>` : ''}${snoozed ? `<a class="pill warn-pill" data-snooze="0" title="Resume pop-ups">snoozed ✕</a>` : ''}${
      s.inbox.length ? `<a class="lnk xs-l" data-inbox-op="readAll" title="Mark all read">✓</a>` : ''
    }${viewAll('data-cmd="agent36.openNotifications" data-args="[]"')}`,
  );
  const items = s.inbox.slice(0, 6);
  setHtml(
    'b-rail',
    renderSetup(s) +
      (items
        .map((i) => {
          const pi = primaryIdx(i);
          return `<div class="mrow nmini ${i.severity} ${i.read ? 'read' : ''}" ${pi >= 0 ? `data-act="${esc(i.id)}" data-idx="${pi}"` : `data-inbox-op="read" data-id="${esc(i.id)}"`} title="${esc(i.detail || i.title)}">
            <span class="sev-ic ${i.severity}">${SEV_IC[i.severity]}</span>
            <span class="mtxt">${esc(i.title)}</span>
            ${agoEl(i.ts)}
            <span class="ndismiss" data-inbox-op="dismiss" data-id="${esc(i.id)}" title="Dismiss">×</span>
          </div>`;
        })
        .join('') || `<div class="empty sm">All quiet ✦</div>`),
  );
}

function renderTodo(s: MissionState) {
  const open = s.todos.filter((t) => !t.done).length;
  setHtml('h-d-todo', `${s.todos.length ? `<span class="count">${open} open</span>` : ''}<a class="lnk addtodo" data-todo-focus="1" title="Add a todo"><i class="codicon codicon-add"></i></a>`);
  setHtml(
    'b-d-todo',
    `${s.todos
      .map(
        (t) => `<div class="todo ${t.done ? 'done' : ''}">
          <a class="tchk" data-todo="toggle" data-id="${esc(t.id)}">${t.done ? '✓' : ''}</a>
          <span class="ttxt">${esc(t.text)}</span>
          ${t.done ? '' : `<a class="tgo" data-todo-agent="${esc(t.text)}" title="Hand this to an agent">✦</a>`}
          <a class="tdel" data-todo="remove" data-id="${esc(t.id)}" title="Remove">×</a>
        </div>`,
      )
      .join('')}
    <form class="todo-add" id="todo-form" autocomplete="off"><input id="todo-input" placeholder="Add a todo…  ⏎" maxlength="200" /></form>`,
  );
}

// ─────────────────────────────────────────── center: the agents stage
/**
 * A robot. The SVG is static; every part that moves (eyes, arms, antenna tip, core, orbit ring) is a
 * small HTML element animated with transform / opacity only, so the compositor runs the whole thing
 * and the main thread does no per-frame work. Geometry is in % of a 120 × 150 box.
 */
export function robotSvg(state: string) {
  return `<div class="bot st-${state}">
    <div class="orbit back"><i></i></div>
    <div class="bot-body">
      <svg class="bot-svg" viewBox="0 0 120 150" aria-hidden="true">
        <line class="ant" x1="60" y1="20" x2="60" y2="9"/>
        <rect class="ear" x="17" y="40" width="9" height="20" rx="4"/><rect class="ear" x="94" y="40" width="9" height="20" rx="4"/>
        <rect class="head" x="23" y="20" width="74" height="60" rx="26"/>
        <rect class="visor" x="32" y="32" width="56" height="34" rx="16"/>
        <path class="mouth" d="M53 60 Q60 64 67 60"/>
        <rect class="torso" x="36" y="82" width="48" height="38" rx="16"/>
      </svg>
      <i class="tip"></i>
      <i class="eye l"></i><i class="eye r"></i>
      <i class="arm l"></i><i class="arm r"></i>
      <i class="core">${state === 'waiting' ? '!' : '✦'}</i>
    </div>
    <div class="orbit front"><i></i></div>
  </div>`;
}

export const KIND_ICON: Record<AgentEvent['kind'], string> = { edit: 'edit', read: 'eye', search: 'search', run: 'terminal', web: 'globe', task: 'tasklist', other: 'tools' };
export function toastText(e: AgentEvent) {
  if (!e.target) return e.tool;
  if (e.kind === 'edit' || e.kind === 'read') return e.target.split('/').pop() || e.target;
  const t = e.target.replace(/\s+/g, ' ');
  return t.length > 36 ? t.slice(0, 35) + '…' : t;
}

/** Toasts above a robot: what it is doing now, and the step before. */
export function toasts(a: AgentSession) {
  const party = celebration(a.id);
  if (party)
    return `<div class="toast now done" data-sel="${esc(a.id)}" title="${esc(party.msg)}"><i class="codicon codicon-pass-filled"></i><b>Done</b><span>${esc(party.msg.slice(0, 90) || 'Task finished')}</span></div>`;
  if (a.status === 'waiting')
    return `<div class="toast warn" data-sel="${esc(a.id)}"><i class="codicon codicon-bell-dot"></i><span>${esc((a.statusNote || 'Needs you').slice(0, 48))}</span></div>`;
  if (a.status !== 'working') return '';
  if (a.bgTasks && a.statusNote) {
    const latest = a.events[0];
    return `${latest ? `<div class="toast prev k-${latest.kind}"><i class="codicon codicon-${KIND_ICON[latest.kind]}"></i><b>${VERB[latest.kind][1]}</b><span>${esc(toastText(latest))}</span></div>` : ''}<div class="toast now bgw" title="${esc(a.statusNote)}"><i class="codicon codicon-watch"></i><span>${esc(a.statusNote.slice(0, 60))}</span></div>`;
  }
  if (!a.events.length) return '';
  const [now, prev] = a.events;
  const t = (e: AgentEvent, cls: string) =>
    `<div class="toast ${cls} k-${e.kind}" title="${esc(`${e.tool} ${e.target}`)}"><i class="codicon codicon-${KIND_ICON[e.kind]}"></i><b>${e.kind === 'other' ? esc(e.tool) : VERB[e.kind][cls === 'now' ? 0 : 1]}</b><span>${esc(toastText(e))}</span></div>`;
  return `${prev ? t(prev, 'prev') : ''}${t(now, 'now')}`;
}

const ZZ = '<div class="zz"><i>z</i><i>z</i><i>z</i></div>';
const SPARKS = '<div class="sparks"><i></i><i></i><i></i><i></i><i></i></div>';
const CONFETTI = `<div class="confetti">${'<i></i>'.repeat(14)}</div>`;

/**
 * One robot. The slot's markup is rebuilt only when a different agent (or a different status) takes it;
 * the toasts and the label underneath update on their own. That keeps the robot's CSS animations
 * running smoothly across state updates instead of restarting on every tool call.
 */
function robotHtml(a: AgentSession | undefined, i: number) {
  const mid = i === 1 ? 'mid' : '';
  if (!a)
    return `<div class="rbt ghost ${mid}">
      <div class="toasts"></div>
      ${robotSvg('sleep')}${ZZ}
      <div class="bot-label"><b>Free slot</b><span>${cmd('＋ Launch', 'agent36.newAgent', [], 'xs')}</span></div>
    </div>`;
  const party = !!celebration(a.id);
  const state = party ? 'work' : a.status === 'working' ? 'work' : a.status === 'waiting' ? 'waiting' : 'sleep';
  return `<div class="rbt ${a.status} ${party ? 'celebrate' : ''} ${mid}" style="--bot:${hue(a.id)}" data-sel="${esc(a.id)}">
      <div class="toasts" id="rbt-${i}-toasts"></div>
      ${robotSvg(state)}
      ${party ? CONFETTI : a.status === 'idle' ? ZZ : ''}${a.status === 'working' ? SPARKS : ''}
      <div class="bot-label" id="rbt-${i}-label"></div>
    </div>`;
}

function renderStage(s: MissionState) {
  // a robot that just finished stays on stage while it celebrates
  const list = activeSessions(s).filter((x) => x.status !== 'done' || celebration(x.id)).slice(0, 3);
  const working = s.agents.sessions.filter((x) => x.status === 'working').length;
  const waiting = s.agents.sessions.filter((x) => x.status === 'waiting').length;
  setHtml(
    'hero-top',
    `<h2 class="hero-h"><i class="codicon codicon-robot"></i> Agents</h2><span class="live-chip ${working ? 'on' : ''}"><i></i>${working ? `Live · ${working} agent${working > 1 ? 's' : ''} working` : waiting ? `${waiting} agent${waiting > 1 ? 's' : ''} waiting for you` : 'Standing by'}</span>`,
  );
  setHtml(
    'hero-r',
    `<a class="lnk snd ${s.sound === false ? 'off' : ''}" data-sound="${s.sound === false ? 1 : 0}" title="${s.sound === false ? 'Sounds off: click to chime when an agent finishes' : 'Sounds on: a chime when an agent finishes, a ping when one needs you'}"><i class="codicon codicon-${s.sound === false ? 'mute' : 'unmute'}"></i></a>
     <span class="rt-chip" title="${s.agents.hooksLive ? 'Live hook events from Claude Code' : 'Reading Claude Code transcripts'}"><span class="eq"><i></i><i></i><i></i><i></i></span>${s.agents.hooksLive ? 'Real-time' : 'Transcripts'}</span>${expandBtn('hero')}`,
  );
  // pad with sleeping placeholders so the stage always has a cast of three
  const cast: (AgentSession | undefined)[] = [...list];
  while (cast.length < 3) cast.push(undefined);
  const order = [cast[1], cast[0], cast[2]]; // the most important agent stands in the middle
  if (setHtml('stage', order.map((_, i) => `<div class="slot" id="slot-${i}"></div>`).join('')))
    for (let i = 0; i < 3; i++) invalidate(`slot-${i}`, `rbt-${i}-toasts`, `rbt-${i}-label`);
  order.forEach((a, i) => {
    const slot = document.getElementById(`slot-${i}`);
    if (!slot) return;
    const key = a ? `${a.id}|${a.status}|${celebration(a.id) ? 'party' : ''}` : 'ghost';
    if (slot.dataset.key !== key) {
      slot.dataset.key = key;
      invalidate(`rbt-${i}-toasts`, `rbt-${i}-label`);
      setHtml(`slot-${i}`, robotHtml(a, i));
    }
    if (!a) return;
    setHtml(`rbt-${i}-toasts`, toasts(a));
    setHtml(
      `rbt-${i}-label`,
      `<b title="${esc(a.title)}">${esc(a.title)}</b><span>${celebration(a.id) ? '<b class="ok">done ✓</b>' : a.status === 'working' ? 'working' : a.status === 'waiting' ? 'needs you' : 'idle'} · ${a.filesTouched.length} file${a.filesTouched.length === 1 ? '' : 's'}</span>`,
    );
  });
}

function ring(pct: number, label: string) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const tone = pct >= 85 ? 'var(--red)' : pct >= 60 ? 'var(--amber)' : 'var(--cyan)';
  return `<svg class="ring" viewBox="0 0 56 56"><circle cx="28" cy="28" r="${r}" class="ring-bg"/><circle cx="28" cy="28" r="${r}" class="ring-fg" style="stroke:${tone}" stroke-dasharray="${((Math.min(100, pct) / 100) * c).toFixed(1)} ${c.toFixed(1)}"/><text x="28" y="32" text-anchor="middle">${label}</text></svg>`;
}

/** The four KPIs as small glass pills in the Agents card's header; details in tooltips, popovers on click. */
function renderTiles(s: MissionState) {
  const ss = s.agents.sessions;
  const working = ss.filter((x) => x.status === 'working').length;
  const waiting = ss.filter((x) => x.status === 'waiting').length;
  const running = ss.filter((x) => (x.alive && x.status !== 'done') || x.status === 'working' || x.status === 'waiting');
  const busy = running.filter((x) => x.status === 'working' || x.status === 'waiting').length;
  const chip = (ico: string, value: string, label: string, tip: string, tone = '', attrs = '') =>
    `<div class="tile ${tone}" ${attrs} title="${esc(tip)}"><span class="tile-ic"><i class="codicon codicon-${ico}"></i></span><b class="tile-v">${value}</b><span class="tile-l">${label}</span></div>`;

  const m = s.mcp;
  const inUse = m?.servers.filter((x) => x.active) ?? [];
  const limits = s.usage?.plan?.limits ?? [];
  const lim = limits[usageIdx % Math.max(1, limits.length)];
  const pct = lim ? Math.round(lim.percent) : 0;
  const usageTip = lim
    ? `${lim.label}: ${pct}% used · ${resetText(lim.resetsAt)}${limits.length > 1 ? `\n(${limits.length} limits take turns here; click for all of them)` : ''}`
    : s.usage?.available
      ? `${fmtTok(s.usage.week)} tokens in 7 days · run /usage in Claude Code once to see plan limits`
      : 'Claude usage · run /usage in Claude Code once';
  setHtml(
    'kpis',
    [
      chip('zap', `${working}`, waiting ? `active · <b class="warn">${waiting} need you</b>` : 'active', `${working} agent${working === 1 ? '' : 's'} working now${waiting ? ` · ${waiting} waiting for you` : ''}`, waiting ? 'warn' : working ? 'live' : ''),
      chip('robot', `${running.length}`, `session${running.length === 1 ? '' : 's'}`, running.length ? `${busy} busy · ${running.length - busy} idle · click to pick one or start a new one` : 'No running sessions · click to pick a recent one or start a new one', waiting ? 'warn' : '', 'data-pop="sessions" id="t-sessions"'),
      chip('plug', m ? `${m.configured}` : '—', 'MCP', inUse.length ? `MCP in use: ${inUse.map((x) => x.name).join(', ')}` : m?.servers.length ? `${m.configured} MCP servers configured, none in use right now` : 'No MCP servers configured for Claude Code', inUse.length ? 'live' : '', 'data-pop="mcp" id="t-mcp"'),
      `<div class="tile usage-tile ${pct >= 85 ? 'bad' : pct >= 60 ? 'warn' : ''}" data-pop="usage" id="t-usage" title="${esc(usageTip)}">${ring(lim?.percent ?? 0, '')}<b class="tile-v">${lim ? `${pct}%` : '—'}</b><span class="tile-l">${lim ? esc(lim.label) : 'usage'}</span></div>`,
    ].join(''),
  );
}

function hashN(str: string, n: number) {
  let h = 7;
  for (let i = 0; i < str.length; i++) h = (h * 33 + str.charCodeAt(i)) | 0;
  return Math.abs(h) % n;
}

/** A small, realistic animation of what the agent is doing right now. */
export function liveView(a: AgentSession, s: MissionState) {
  const ev = currentEvent(a);
  if (a.status === 'waiting')
    return `<div class="lv lv-wait"><div class="lv-ic">!</div><div><b>Waiting for you</b><p>${esc(a.statusNote || 'The agent needs your input.')}</p>${cmd('Open session', 'claude-vscode.editor.open', [a.id], 'primary xs')}</div></div>`;
  if (a.status === 'working' && a.bgTasks && a.statusNote)
    return `<div class="lv lv-search"><div class="radar"><i></i><b></b></div><div><b>Waiting on background work</b><p>${esc(a.statusNote.replace(/^Waiting on /, ''))}</p><p class="dim">Claude ended its turn and will continue when the task reports back.</p></div></div>`;
  if (a.status !== 'working' || !ev)
    return `<div class="lv lv-idle"><div class="lv-h"><span class="dim">Last reply</span>${agoEl(a.lastActivity, 'time', ' ago')}</div><p>${esc(a.lastMessage || a.lastPrompt || 'No messages yet.')}</p></div>`;
  const name = ev.target.split('/').pop() || ev.target;
  if (ev.kind === 'edit' || ev.kind === 'read') {
    const seed = hashN(ev.target, 997);
    const lines = Array.from({ length: 9 }, (_, i) => {
      const w = 22 + ((seed * (i + 3) * 37) % 62);
      const ind = ((seed >> i) & 3) * 12;
      const fresh = ev.kind === 'edit' && i >= 5 && i <= 7;
      return `<div class="cl ${fresh ? 'new' : ''}" style="--d:${(i - 5) * 0.9}s"><span class="ln">${40 + i + (seed % 60)}</span><span class="gm">${fresh ? '+' : ''}</span><i style="margin-left:${ind}px;width:${w}%" class="t${(seed + i) % 4}"></i></div>`;
    }).join('');
    const f = s.files.find((x) => x.path === ev.target);
    return `<div class="lv lv-code ${ev.kind}">
      <div class="lv-tab"><span class="fi"><i class="codicon codicon-file-code"></i></span>${fileLink(ev.target, name)}${f ? `<span class="add">+${f.added}</span><span class="del">−${f.removed}</span>` : ''}<span class="lv-st">${ev.kind === 'edit' ? '● editing' : '◎ reading'}</span></div>
      <div class="lv-body">${lines}${ev.kind === 'read' ? '<div class="scanline"></div>' : ''}</div>
    </div>`;
  }
  if (ev.kind === 'run')
    return `<div class="lv lv-term"><div class="lv-tab"><span class="fi"><i class="codicon codicon-terminal"></i></span>terminal<span class="lv-st">● running</span></div>
      <div class="lv-body"><div class="tl cmdl"><b>$</b> <span class="typed" style="--n:${Math.min(60, ev.target.length)}">${esc(ev.target.slice(0, 60))}</span></div>
      ${[0, 1, 2, 3].map((i) => `<div class="tl out" style="--d:${1.2 + i * 0.5}s"><i style="width:${30 + ((i * 23 + ev.target.length) % 55)}%"></i></div>`).join('')}
      <div class="tl spin"><span class="sp"></span> waiting for output…</div></div></div>`;
  if (ev.kind === 'search' || ev.kind === 'web')
    return `<div class="lv lv-search"><div class="radar"><i></i><b></b></div><div><b>${ev.kind === 'web' ? 'Browsing' : 'Searching the codebase'}</b><p class="mono">${esc(ev.target.slice(0, 90))}</p></div></div>`;
  return `<div class="lv lv-think"><div class="orbs"><i></i><i></i><i></i></div><div><b>${ev.kind === 'task' ? 'Planning' : `Using ${esc(ev.tool)}`}</b><p class="mono">${esc(ev.target.slice(0, 90))}</p></div></div>`;
}

const AXT_NEW = `<button class="btn xs icon axt-new" data-pop="sessions" title="Sessions: pick one or start a new agent"><i class="codicon codicon-add"></i></button>${expandBtn('d-agent')}`;

function renderAgent(s: MissionState) {
  const list = activeSessions(s);
  const a = selected(s);
  setHtml(
    'ax-tabs',
    list.length
      ? list
          .slice(0, 5)
          .map((x) => `<a class="axt ${x.id === a?.id ? 'on' : ''} ${x.status}" data-sel="${esc(x.id)}" style="--bot:${hue(x.id)}" title="${esc(x.title)}"><span class="g">${glyph(x.id)}</span>${esc(x.title.length > 18 ? x.title.slice(0, 17) + '…' : x.title)}</a>`)
          .join('') + AXT_NEW
      : `<span class="axt on">Agents</span>${AXT_NEW}`,
  );
  if (!a) {
    setHtml(
      'b-d-agent',
      `<div class="empty">No agent sessions in this workspace yet.<br>Launch one and watch it work here: the file it is in, its plan and its progress.<br>${cmd('＋ Launch an agent', 'agent36.newAgent', [], 'primary')}</div>
       <div class="tools">${s.agents.tools.map((t) => `<div class="tool ${t.installed ? '' : 'missing'}"><span class="tool-name">${esc(t.name)}</span>${t.actions.slice(0, 2).map((x) => cmd(esc(x.label), x.command, x.args ?? [], 'xs')).join('')}</div>`).join('')}</div>`,
    );
    return;
  }
  const todos = a.todos ?? [];
  const done = todos.filter((t) => t.status === 'completed').length;
  const cur = todos.find((t) => t.status === 'in_progress');
  const pct = todos.length ? Math.round((done / todos.length) * 100) : 0;
  const le = lastEdit(a);
  const lf = le ? s.files.find((f) => f.path === le.target) : undefined;
  const since = Date.parse(a.turnAt || a.startedAt);
  const statusLine =
    a.status === 'working' ? `<span class="dot running"></span><b>${esc(a.title)}</b>&nbsp;is working…` : a.status === 'waiting' ? `<span class="dot pending"></span><b>${esc(a.title)}</b>&nbsp;needs you` : `<span class="dot ok"></span><b>${esc(a.title)}</b>&nbsp;is ${a.status}`;
  // three independently updated regions: status line, the live view, the task card
  if (setHtml('b-d-agent', '<div id="ax-status"></div><div id="ax-live"></div><div id="ax-task"></div>')) invalidate('ax-status', 'ax-live', 'ax-task');
  setHtml(
    'ax-status',
    `<div class="ax-status ${a.status}" style="--bot:${hue(a.id)}">
      <span class="ax-line">${statusLine}</span>
      ${a.status === 'working' ? `<span class="clock"><i class="codicon codicon-watch"></i> <span data-since="${since}"></span></span>` : ''}
      ${cmd('Open', 'claude-vscode.editor.open', [a.id], 'xs')}
    </div>`,
  );
  setHtml('ax-live', liveView(a, s));
  setHtml(
    'ax-task',
    `<div class="task" style="--bot:${hue(a.id)}">
      <div class="task-h"><span class="task-ic">${glyph(a.id)}</span><div class="task-tt"><b>${esc(cur?.activeForm || a.title)}</b><span>${esc(a.lastPrompt || '')}</span></div></div>
      ${todos.length ? `<div class="prog-row"><span class="prog"><i style="width:${pct}%"></i></span><b>${pct}%</b></div>` : a.status === 'working' ? `<div class="prog-row"><span class="prog indet"><i></i></span><b class="dim">…</b></div>` : ''}
      <div class="task-meta">
        ${le ? `<span>▤ ${fileLink(le.target, shortPath(le.target, 30))}</span>` : ''}
        ${lf ? `<span><span class="add">+${lf.added}</span> / <span class="del">−${lf.removed}</span></span>` : ''}
        ${todos.length ? `<span>⑂ Step ${Math.min(todos.length, done + (cur ? 1 : 0)) || 1} / ${todos.length}</span>` : `<span>${a.toolCount} actions</span>`}
        ${a.model ? `<span class="dim">${esc(a.model.replace(/^claude-/, ''))}</span>` : ''}
      </div>
      <div class="task-split">
        <ul class="steps">${
          todos.length
            ? todos
                .slice(0, 8)
                .map((t) => `<li class="${t.status}"><span class="ck"></span>${esc(t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content)}</li>`)
                .join('') + (todos.length > 8 ? `<li class="more dim">+${todos.length - 8} more</li>` : '')
            : a.events
                .slice(0, 5)
                .map((e) => `<li class="completed ev-step"><span class="ck"></span>${VERB[e.kind][2]} <span class="mono">${esc(shortPath(e.target || e.tool, 28))}</span></li>`)
                .join('')
        }</ul>
        <div class="task-chart"><div class="dim tiny">tool calls / min</div>${sparkSvg(a.id, a.spark ?? [], 140, 70, hue(a.id))}</div>
      </div>
      <div class="task-foot">
        ${a.branch ? `<span class="mono dim">⎇ ${esc(a.branch)}</span>` : ''}
        ${a.live ? '<b class="live-tag">LIVE</b>' : ''}
        ${a.filesTouched.length ? `<a class="lnk" data-review="${esc(JSON.stringify(a.filesTouched))}" data-title="${esc(a.title)}">review ${a.filesTouched.length} files ↗</a>` : ''}
      </div>
    </div>`,
  );
}

function resetText(t?: number) {
  if (!t) return '';
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? `Resets at ${time}` : `Resets ${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} at ${time}`;
}

function planRow(l: { label: string; percent: number; resetsAt?: number }) {
  // a cached value whose window already reset is 0% until Claude Code fetches again
  const expired = !!l.resetsAt && l.resetsAt < Date.now();
  if (expired) l = { ...l, percent: 0, resetsAt: undefined };
  const pct = Math.max(0, Math.min(100, l.percent));
  const tone = pct >= 85 ? 'bad' : pct >= 60 ? 'warn' : '';
  return `<div class="prow ${tone}"><div class="prow-h"><span>${esc(l.label)}</span><b>${Math.round(l.percent)}%</b></div><span class="ubar"><i style="width:${pct ? Math.max(pct, 1.5) : 0}%"></i></span><small>${expired ? 'Window reset' : esc(resetText(l.resetsAt))}</small></div>`;
}

function usageHtml(u: UsageState | undefined) {
  if (!u) return `<div class="empty sm"><div class="scan"></div>Reading Claude Code usage…</div>`;
  const max = Math.max(1, ...u.daily);
  const days = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const today = new Date().getDay();
  const plan = u.plan
    ? u.plan.limits.map(planRow).join('') + `<div class="dim tiny-r">updated ${agoEl(new Date(u.plan.fetchedAt).toISOString(), 'ago', ' ago')} by Claude Code</div>`
    : `<div class="hint">Plan limits appear after Claude Code fetches them: run <code>/usage</code> in Claude Code once.</div>`;
  const tokens = u.available
    ? `<div class="utok"><span>Tokens <small>input + output + cache writes</small></span><span><b>${fmtTok(u.session)}</b> this session</span><span><b>${fmtTok(u.week)}</b> in 7 days</span><span><b>${u.messages.toLocaleString()}</b> requests</span></div>
       <div class="udays">${u.daily
         .map((v, i) => `<div class="ud ${i === 6 ? 'today' : ''}" title="${fmtTok(v)} tokens"><i style="height:${Math.max(3, (v / max) * 100)}%"></i><span>${days[(today - 6 + i + 7) % 7]}</span></div>`)
         .join('')}</div>`
    : '';
  return `${plan}${tokens}<div class="unote">Plan limits from Claude Code (same as <code>/usage</code>); tokens from local transcripts across all projects. Nothing leaves your machine.</div>`;
}

// ─────────────────────────────────────────── popovers (usage · sessions · MCP)
let popKind = '';

export function openPop(kind: string, anchor: HTMLElement, s: MissionState, keepOpen = false) {
  const pop = document.getElementById('dpop');
  if (!pop) return;
  if (!keepOpen && popKind === kind && !pop.classList.contains('hidden')) return closePop();
  popKind = kind;
  pop.dataset.kind = kind;
  pop.classList.remove('hidden');
  invalidatePop();
  renderPop(s);
  const r = anchor.getBoundingClientRect();
  const w = Math.min(kind === 'mcp' || kind === 'connect' || kind === 'svc' || kind === 'tpl' || kind === 'tpl-edit' || kind === 'addw' ? 520 : 420, window.innerWidth - 24);
  pop.style.width = `${w}px`;
  pop.style.left = `${Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2))}px`;
  // fit the viewport: below the anchor when there is room, otherwise above it, never clipped
  const below = window.innerHeight - r.bottom - 8 - 12;
  const above = r.top - 8 - 12;
  const want = Math.min(680, window.innerHeight * 0.72);
  if (below >= Math.min(want, 320) || below >= above) {
    pop.style.top = `${r.bottom + 8}px`;
    pop.style.bottom = 'auto';
    pop.style.maxHeight = `${Math.max(160, Math.min(want, below))}px`;
  } else {
    pop.style.top = 'auto';
    pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
    pop.style.maxHeight = `${Math.max(160, Math.min(want, above))}px`;
  }
}

export function closePop() {
  popKind = '';
  document.getElementById('dpop')?.classList.add('hidden');
}

let lastPop = '';
let lastHead = '';
function invalidatePop() {
  lastPop = '';
  lastHead = '';
}

let sessQ = '';
export function setSessionQuery(q: string) {
  sessQ = q;
  const other = document.querySelectorAll<HTMLInputElement>('#sess-q, #sess-q2');
  for (const i of other) if (document.activeElement !== i && i.value !== q) i.value = q;
}

/** The Sessions card: the same list as the popover, always visible. */
export function renderSessionsCard(s: MissionState) {
  setHtml('b-d-sessions', sessionsHtml(s));
}

/** Like Claude Code's session picker: running first, then recent, searchable; click opens it in Claude Code. */
function sessionsHtml(s: MissionState) {
  const q = sessQ.trim().toLowerCase();
  const all = s.agents.sessions.filter((a) => !q || a.title.toLowerCase().includes(q) || (a.lastPrompt ?? '').toLowerCase().includes(q));
  const isRunning = (a: AgentSession) => (a.alive && a.status !== 'done') || a.status === 'working' || a.status === 'waiting';
  const running = all.filter(isRunning);
  const recent = all.filter((a) => !isRunning(a)).sort((x, y) => y.lastActivity.localeCompare(x.lastActivity));
  if (!s.agents.sessions.length) return `<div class="empty sm">No Claude Code sessions in this workspace yet.<br>${cmd('<i class="codicon codicon-add"></i> Launch an agent', 'agent36.newAgent', [], 'primary')}</div>`;
  const row = (a: AgentSession) => {
    const ev = currentEvent(a);
    const what =
      a.status === 'waiting'
        ? `<b class="warn">${esc(a.statusNote || 'Needs you')}</b>`
        : a.status === 'working' && a.bgTasks && a.statusNote
          ? `<i class="codicon codicon-watch"></i> ${esc(a.statusNote)}`
          : a.status === 'working' && ev
            ? `${VERB[ev.kind][0]} <span class="mono">${esc(toastText(ev))}</span>`
            : a.status === 'idle'
              ? 'waiting for your next prompt'
              : esc((a.lastPrompt ?? '').slice(0, 80));
    const tag = isRunning(a) ? `<span class="spill ${a.status === 'working' ? 'live' : a.status === 'waiting' ? 'warn' : 'mute'}">${a.status === 'working' ? 'Working' : a.status === 'waiting' ? 'Needs you' : 'Idle'}</span>` : '';
    return `<div class="psess ${a.status}" style="--bot:${hue(a.id)}" data-pick-session="${esc(a.id)}" title="Open in Claude Code and show in the agent panel">
      <span class="av sm">${glyph(a.id)}</span>
      <span class="psess-m"><b>${esc(a.title)}</b><small>${what}</small></span>
      ${tag}${agoEl(a.lastActivity)}
    </div>`;
  };
  const group = (label: string, list: AgentSession[]) => (list.length ? `<div class="psess-g">${label} <span class="dim">· ${list.length}</span></div>${list.map(row).join('')}` : '');
  const empty = s.agents.emptyOpen ? `<div class="psess-note dim"><i class="codicon codicon-info"></i> ${s.agents.emptyOpen} empty Claude session${s.agents.emptyOpen === 1 ? '' : 's'} open (new chats with nothing in them) not shown. Each is a running process; close unused Claude tabs to free memory.</div>` : '';
  return (group('Running', running) + group('Recent', recent) || `<div class="empty sm">No sessions match “${esc(sessQ)}”.</div>`) + empty;
}

function mcpHtml(s: MissionState) {
  const m = s.mcp;
  if (!m || !m.servers.length)
    return `<div class="empty sm">No MCP servers for Claude Code.<br><span class="dim">Add one with <code>claude mcp add</code>, a <code>.mcp.json</code> in the project, a plugin, or a connector in claude.ai.</span></div>`;
  const SCOPE: Record<string, string> = { user: 'User', project: 'Project', local: 'Local', plugin: 'Plugin', 'claude.ai': 'claude.ai', detected: 'Detected' };
  return `<div class="mcp-sum"><span><b>${m.configured}</b> configured</span><span><b class="ok">${m.active}</b> in use now</span><span><b>${m.servers.filter((x) => x.calls).length}</b> used this week</span></div>${m.servers
    .map(
      (x) => `<div class="mcp ${x.active ? 'on' : x.calls ? 'used' : ''} ${x.disabled ? 'off' : ''}">
        <div class="mcp-h"><span class="mdot"></span><b>${esc(x.name)}</b><span class="spill mute">${SCOPE[x.scope] ?? x.scope}</span>${x.transport !== '—' ? `<span class="spill mute">${esc(x.transport)}</span>` : ''}${x.disabled ? '<span class="spill bad">disabled</span>' : ''}<span class="mcp-u">${x.active ? '<b class="ok">in use</b>' : x.lastUsed ? agoEl(new Date(x.lastUsed).toISOString(), 'ago', ' ago') : 'not used this week'}${x.calls ? ` · ${x.calls} call${x.calls === 1 ? '' : 's'}` : ''}</span></div>
        ${x.target ? `<div class="mcp-t mono" title="${esc(x.target)}">${esc(x.target)}</div>` : ''}
        ${x.envKeys.length || x.headerKeys.length ? `<div class="mcp-k">${x.envKeys.map((k) => `<code title="environment variable (value hidden)">${esc(k)}</code>`).join('')}${x.headerKeys.map((k) => `<code title="header (value hidden)">${esc(k)}:</code>`).join('')}</div>` : ''}
        ${x.tools.length ? `<div class="mcp-tools">${x.tools.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      </div>`,
    )
    .join('')}<div class="unote">From <code>~/.claude.json</code>, <code>.mcp.json</code>, enabled plugins and your claude.ai connectors; usage from Claude Code transcripts (7 days). Connectors that still need sign-in only show in Claude Code's <code>/mcp</code>. Secret values are never shown.</div>`;
}

// popular coding agents offered for install when missing (marketplace ids)
const SUGGEST: [string, string][] = [
  ['anthropic.claude-code', 'Claude Code'],
  ['github.copilot-chat', 'GitHub Copilot'],
  ['openai.chatgpt', 'Codex'],
  ['google.geminicodeassist', 'Gemini Code Assist'],
];

/** Header "Agents" menu: every installed coding agent with its open actions (Claude's side panel is the right-hand one). */
function toolsHtml(s: MissionState) {
  const installed = s.agents.tools.filter((t) => t.installed);
  const ICON: Record<string, string> = { 'anthropic.claude-code': 'sparkle', 'github.copilot-chat': 'copilot', 'openai.chatgpt': 'hubot', 'google.geminicodeassist': 'star-full' };
  const rows = installed
    .map(
      (t) => `<div class="tool-row"><i class="codicon codicon-${ICON[t.id] ?? 'hubot'}"></i><b>${esc(t.name)}</b><span class="tool-acts">${t.actions
        .map((a, i) => cmd(esc(a.label === 'Side panel' ? 'Side panel (right)' : a.label), a.command, a.args ?? [], `xs ${i === 0 || a.label === 'Side panel' ? 'primary' : ''}`))
        .join('')}</span></div>`,
    )
    .join('');
  const missing = SUGGEST.filter(([id]) => !installed.some((t) => t.id === id));
  return `${rows || '<div class="empty sm">No coding-agent extensions installed.</div>'}${
    missing.length
      ? `<div class="psess-g">Not installed</div>${missing.map(([id, name]) => `<div class="tool-row dim"><i class="codicon codicon-extensions"></i><span>${esc(name)}</span><span class="tool-acts">${cmd('Install', 'workbench.extensions.search', [id], 'xs')}</span></div>`).join('')}`
      : ''
  }${s.agents.terminals.length ? `<div class="psess-g">Agent terminals</div>${s.agents.terminals.map((t) => `<div class="tool-row"><i class="codicon codicon-terminal"></i><a class="lnk" data-term="${esc(t)}">${esc(t)}</a></div>`).join('')}` : ''}
  <div class="psess-g">Dashboard</div><div class="tool-row"><i class="codicon codicon-extensions"></i><span><b>Custom widgets</b> <small class="dim">${s.widgets?.length ? `${s.widgets.length} added` : 'email, meetings, anything: an agent builds it'}</small></span><span class="tool-acts"><a class="btn xs primary" data-pop="addw"><i class="codicon codicon-add"></i> Add widget</a></span></div>`;
}

export function renderPop(s: MissionState) {
  if (!popKind) return;
  const head =
    popKind === 'usage'
      ? '<i class="codicon codicon-dashboard"></i><b>Claude usage</b>'
      : popKind === 'sessions'
        ? `<i class="codicon codicon-robot"></i><b>Sessions</b><input id="sess-q" class="sess-q" placeholder="Search sessions…" autocomplete="off" />${cmd('<i class="codicon codicon-add"></i> New', 'agent36.newAgent', [], 'xs primary', 'Start a new agent session')}`
        : popKind === 'tools'
          ? '<i class="codicon codicon-layout-sidebar-right"></i><b>Open an agent</b><span class="dim tiny-h">opens beside the dashboard</span>'
          : popKind === 'connect'
            ? connectHead()
            : popKind === 'svc'
              ? `<i class="codicon codicon-server-process"></i><b>${esc(serviceEditTitle())}</b>`
              : popKind === 'tpl'
                ? `<i class="codicon codicon-symbol-snippet"></i><b>${esc(fillTitle())}</b>`
                : popKind === 'tpl-edit'
                  ? `<i class="codicon codicon-edit"></i><b>${esc(editTitle())}</b>`
                  : popKind === 'tpl-pick'
                    ? pickHead()
                    : popKind === 'addw'
                      ? addWidgetHead()
            : '<i class="codicon codicon-plug"></i><b>MCP servers</b>';
  const body =
    popKind === 'usage' ? usageHtml(s.usage)
    : popKind === 'sessions' ? sessionsHtml(s)
    : popKind === 'tools' ? toolsHtml(s)
    : popKind === 'connect' ? connectBody(s)
    : popKind === 'svc' ? serviceEditBody(s)
    : popKind === 'tpl' ? fillBody()
    : popKind === 'tpl-edit' ? editBody(s)
    : popKind === 'tpl-pick' ? pickBody(s)
    : popKind === 'addw' ? addWidgetBody(s)
    : mcpHtml(s);
  const h = document.getElementById('dpop-head');
  const b = document.getElementById('dpop-body');
  if (h && head !== lastHead) {
    lastHead = head;
    h.innerHTML = head + '<a class="lnk dpop-x" data-pop-close="1" title="Close"><i class="codicon codicon-close"></i></a>';
    // the query is not part of the markup, so typing never rebuilds the box; restore it with the caret at the end
    const q = h.querySelector<HTMLInputElement>('#sess-q');
    if (q) {
      q.value = sessQ;
      q.focus();
      q.setSelectionRange(sessQ.length, sessQ.length);
    }
    const tq = h.querySelector<HTMLInputElement>('#tpl-q2');
    if (tq) {
      tq.value = templateFilter();
      tq.focus();
      tq.setSelectionRange(tq.value.length, tq.value.length);
    }
  }
  if (b && body !== lastPop) {
    lastPop = body;
    b.innerHTML = body;
    if (popKind === 'connect') afterConnectRender();
    if (popKind === 'tpl') afterFillRender();
    if (popKind === 'tpl-edit') editLive();
    if (popKind === 'addw') focusAddWidget();
  }
  if (popKind === 'svc') serviceEditLive(s);
}

// ─────────────────────────────────────────── system
const gb = (b: number) => `${(b / 1073741824).toFixed(b >= 10 * 1073741824 ? 0 : 1)} GB`;
function upFor(secs: number) {
  if (secs >= 86400) return `${Math.floor(secs / 86400)}d ${Math.floor((secs % 86400) / 3600)}h`;
  if (secs >= 3600) return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
  return `${Math.max(1, Math.floor(secs / 60))}m`;
}

/**
 * WSL: "/" is a virtual disk that reports up to 1 TB free, but its file (ext4.vhdx) lives on a Windows
 * drive and can only grow into that drive's free space. The disk chip shows that drive: the real limit.
 */
type Sys = NonNullable<MissionState['system']>;
const hostPct = (y: Sys) => (y.hostDisk ? Math.round((1 - y.hostDisk.free / y.hostDisk.total) * 100) : 0);
const hostLow = (y: Sys) => !!y.hostDisk && (y.hostDisk.free < 10 * 1073741824 || hostPct(y) >= 95);
const linuxUsed = (y: Sys) => (y.disk ? y.disk.total - y.disk.free : 0);
const hostSlack = (y: Sys) => (y.hostDisk?.vhdxBytes ? y.hostDisk.vhdxBytes - linuxUsed(y) : 0);
function hostTip(y: Sys) {
  const h = y.hostDisk!;
  return [
    `Windows ${h.drive}: ${gb(h.free)} free of ${gb(h.total)}`,
    `WSL keeps Linux in a virtual disk file${h.vhdxPath ? ` (${h.vhdxPath})` : ''} on ${h.drive}:. Linux reports that disk's 1 TB maximum as free space; the real limit is ${h.drive}:.`,
    `Linux uses ${gb(linuxUsed(y))}${h.vhdxBytes ? `; the disk file is ${gb(h.vhdxBytes)}` : ''}${hostSlack(y) > 20 * 1073741824 ? ` (${gb(hostSlack(y))} reclaimable by compacting)` : ''}.`,
  ].join('\n');
}

const mb = (m: number) => (m >= 1024 ? `${(m / 1024).toFixed(1)} GB` : `${m} MB`);

/** System: one compact strip (CPU · memory · disk) with the details in tooltips; agent processes fold out. */
function renderSystem(s: MissionState) {
  const y = s.system;
  setHtml('h-d-sys', y ? `<span class="count" title="${esc(y.host)}">${esc(y.platform)} · ${y.cores} cores</span>` : '');
  if (!y) {
    setHtml('b-d-sys', `<div class="empty sm"><div class="scan"></div></div>`);
    return;
  }
  const tone = (p: number) => (p >= 90 ? 'bad' : p >= 75 ? 'warn' : '');
  const chip = (icon: string, value: string, pct: number, tip: string) =>
    `<span class="sysc ${tone(pct)}" title="${esc(tip)}"><i class="codicon codicon-${icon}"></i><b>${value}</b><span class="ubar"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></span></span>`;
  const diskPct = y.disk ? Math.round((1 - y.disk.free / y.disk.total) * 100) : 0;
  const agentMem = y.procs.reduce((a, p) => a + p.memMB, 0);
  const open = !!ui.open['sysprocs'];
  const cpuTip = `CPU ${y.cpu}% of ${y.cores} cores${y.load ? `\nload ${y.load.join(' · ')} (1 / 5 / 15 min)` : ''}`;
  setHtml(
    'b-d-sys',
    `<div class="sys-strip">
      ${chip('pulse', `${y.cpu}%`, y.cpu, cpuTip)}
      ${chip('server', `${(y.memUsed / 1073741824).toFixed(y.memUsed >= 10 * 1073741824 ? 0 : 1)} / ${gb(y.memTotal)}`, y.memPct, `Memory ${y.memPct}% used · ${gb(y.memUsed)} of ${gb(y.memTotal)}`)}
      ${
        y.hostDisk
          ? chip('database', `${y.hostDisk.drive}: ${gb(y.hostDisk.free)} free`, hostPct(y), hostTip(y))
          : y.disk
            ? chip('database', `${gb(y.disk.free)} free`, diskPct, `Disk ${diskPct}% used · ${gb(y.disk.free)} free of ${gb(y.disk.total)}`)
            : ''
      }
    </div>
    ${hostLow(y) ? `<div class="sys-warn"><i class="codicon codicon-warning"></i> Windows ${y.hostDisk!.drive}: is almost full (${gb(y.hostDisk!.free)} free). WSL can't grow its disk${hostSlack(y) > 20 * 1073741824 ? `; compacting it would reclaim about ${gb(hostSlack(y))}` : ''}.</div>` : ''}
    <div class="sys-foot">
      <span title="machine uptime"><i class="codicon codicon-history"></i> ${upFor(y.uptime)}</span>
      <span title="memory used by this extension"><i class="codicon codicon-extensions"></i> ${y.extMB} MB</span>
      ${
        y.procs.length
          ? `<a class="lnk" data-toggle="sysprocs" data-open="${open ? 1 : 0}" title="${open ? 'Hide' : 'Show'} the coding-agent processes"><i class="codicon codicon-robot"></i> ${y.procs.length} · ${mb(agentMem)} <i class="codicon codicon-chevron-${open ? 'up' : 'down'}"></i></a>`
          : `<span class="dim" title="${y.platform.startsWith('Windows') ? 'Process list is available on Linux, macOS and WSL.' : 'No agent processes running.'}"><i class="codicon codicon-robot"></i> 0</span>`
      }
    </div>
    ${
      open && y.procs.length
        ? y.procs
            .slice(0, 6)
            .map((p) => `<div class="mrow sysp" title="pid ${p.pid} · up ${upFor(p.upSecs)}"><i class="codicon codicon-robot"></i><span class="mtxt">${esc(p.name)}${p.session ? ` <small class="inl">${esc(p.session)}</small>` : ''}</span><span class="dim">${p.cpu.toFixed(0)}%</span><span>${mb(p.memMB)}</span></div>`)
            .join('')
        : ''
    }`,
  );
}

// ─────────────────────────────────────────── entry
/**
 * Draw the deck. `dirty` lists the top-level state slices that changed since the last draw
 * (null = everything, e.g. after a UI interaction); widgets whose inputs did not move are skipped.
 */
export function renderDeck(s: MissionState, dirty: ReadonlySet<string> | null = null) {
  const need = (...keys: string[]) => !dirty || keys.some((k) => dirty.has(k));
  if (need('git', 'files')) renderGit(s);
  if (need('system')) renderSystem(s);
  if (need('deploys', 'deploySuggest', 'deploysLoaded', 'services', 'servicesProposed', 'trusted', 'dbEnvs')) renderDeploysMini(s);
  if (need('inbox', 'snoozedUntil', 'git', 'deploys', 'claudeInstalled', 'agents', 'triedAgentMode')) renderNotifsMini(s);
  if (need('todos')) renderTodo(s);
  if (need('agents')) renderStage(s);
  if (need('agents')) renderSessionsCard(s);
  if (need('agents', 'mcp', 'usage')) renderTiles(s);
  if (need('agents', 'files')) renderAgent(s);
  if (need('templates')) {
    renderTemplates(s);
    syncFilterInputs();
  }
  if (need('widgets', 'deckLayout')) renderCustomWidgets(s);
  renderPop(s);
  tickClocks();
}

