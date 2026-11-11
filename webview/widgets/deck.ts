import type { AgentEvent, AgentSession, Deployment, InboxItem, MissionState, PullRequest, UsageState } from '../../src/shared/types';
import { ago, cmd, esc, fileLink, setHtml, shortPath, ui } from '../core';
import { renderSetup } from './inbox';

/**
 * The full dashboard ("deck"): three columns.
 *   left   — workflow: git, pull requests, deployments, notifications, todo
 *   center — the agents: robots (each with toasts of what it is doing), KPIs, command bar, Claude usage
 *   right  — agentic work and files: the selected agent in detail, the codebase
 */

// ─────────────────────────────────────────── shell
const card = (id: string, ico: string, title: string, extra = '', cls = '') =>
  `<section class="card dk ${cls}" id="${id}">
    <div class="card-head"><span class="ico">${ico}</span><h2>${title}</h2><div class="head-extra" id="h-${id}">${extra}</div></div>
    <div class="card-body" id="b-${id}"></div>
  </section>`;

export function deckShell(codeCard: string) {
  return `<div class="deck3">
    <aside class="colL">
      ${card('d-git', '<i class="codicon codicon-source-control"></i>', 'Git')}
      ${card('d-prs', '<i class="codicon codicon-git-pull-request"></i>', 'Pull requests')}
      ${card('d-deploys', '<i class="codicon codicon-rocket"></i>', 'Deployments')}
      ${card('rail', '<i class="codicon codicon-bell"></i>', 'Notifications', '', 'bell-card')}
      ${card('d-todo', '<i class="codicon codicon-checklist"></i>', 'Todo')}
    </aside>
    <main class="colC">
      <section class="hero" id="hero">
        <div class="hero-top" id="hero-top"></div>
        <div class="stage" id="stage"></div>
        <div class="tiles" id="kpis"></div>
      </section>
      <div id="cmdslot"></div>
      ${card('d-usage', '<i class="codicon codicon-dashboard"></i>', 'Claude usage')}
    </main>
    <aside class="colR">
      <section class="card dk agentx" id="d-agent">
        <div class="ax-tabs" id="ax-tabs"></div>
        <div class="card-body" id="b-d-agent"></div>
      </section>
      ${codeCard}
    </aside>
  </div>`;
}

// ─────────────────────────────────────────── helpers
const PALETTE = ['#fb923c', '#34d399', '#818cf8', '#f472b6', '#22d3ee', '#facc15'];
function hue(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}
const GLYPH = ['✦', '✺', '✧', '❖', '✶', '✹'];
const glyph = (id: string) => GLYPH[PALETTE.indexOf(hue(id))];

const VERB: Record<AgentEvent['kind'], [string, string, string]> = {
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

function sparkSvg(key: string, values: number[], w = 120, h = 28, color = 'var(--cyan)') {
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


function activeSessions(s: MissionState) {
  return s.agents.sessions.filter((x) => x.status !== 'done' || Date.now() - Date.parse(x.lastActivity) < 6 * 3600_000);
}

function selected(s: MissionState): AgentSession | undefined {
  const list = activeSessions(s);
  return list.find((x) => x.id === ui.sel) ?? list[0];
}

const currentEvent = (a: AgentSession) => a.events[0];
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
function renderGit(s: MissionState) {
  const g = s.git;
  const changes = s.files.length;
  const add = s.files.reduce((a, f) => a + f.added, 0);
  const del = s.files.reduce((a, f) => a + f.removed, 0);
  const byAgents = s.files.filter((f) => f.byAgent).length;
  setHtml('h-d-git', `${cmd('<i class="codicon codicon-refresh"></i>', 'git.fetch', [], 'xs icon', 'Fetch')}${cmd('<i class="codicon codicon-source-control"></i>', 'workbench.view.scm', [], 'xs icon', 'Open Source Control')}`);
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
  setHtml(
    'b-d-git',
    `<div class="gbranch"><a class="gname" data-cmd="git.checkout" data-args="[]" title="Switch branch"><i class="codicon codicon-git-branch"></i>${esc(g.branch)}</a><span class="gright">${sync}</span></div>
    <div class="gchanges">${
      changes
        ? `<span><b>${changes}</b> change${changes === 1 ? '' : 's'}</span><span class="add">+${add}</span><span class="del">−${del}</span>${byAgents ? `<span class="dim">${byAgents} by agents</span>` : ''}${g.stashes ? `<span class="dim">${g.stashes} stash${g.stashes === 1 ? '' : 'es'}</span>` : ''}<span class="gright">${cmd('Commit', 'git.commit', [], 'xs')}</span>`
        : `<span class="dim">Working tree clean</span>${g.stashes ? `<span class="dim">${g.stashes} stash${g.stashes === 1 ? '' : 'es'}</span>` : ''}`
    }</div>
    ${(g.commits ?? [])
      .slice(0, 5)
      .map((c) => `<div class="mrow gcommit" title="${esc(`${c.hash} · ${c.author}\n${c.subject}`)}"><i class="codicon codicon-git-commit"></i><span class="mtxt">${esc(c.subject)}</span><span class="mnum">${esc(c.hash)}</span><span class="time">${ago(c.ts)}</span></div>`)
      .join('')}`,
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

function renderPRsMini(s: MissionState) {
  const g = s.git;
  setHtml('h-d-prs', g.repoUrl ? viewAll(`data-url="${esc(g.repoUrl + (g.provider === 'gitlab' ? '/-/merge_requests' : '/pulls'))}"`) : '');
  let body: string;
  if (g.loading) body = `<div class="empty sm"><div class="scan"></div></div>`;
  else if (g.provider === 'none') body = `<div class="empty sm">No GitHub/GitLab remote.${cmd('Choose provider', 'agent36.connectGit', [], 'xs')}</div>`;
  else if (g.needsAuth) body = `<div class="empty sm">${cmd(`Connect ${g.provider === 'gitlab' ? 'GitLab' : 'GitHub'}`, 'agent36.connectGit', [], 'primary')}</div>`;
  else if (g.error) body = `<div class="err">⚠ ${esc(g.error)}</div>`;
  else if (!g.prs.length) body = `<div class="empty sm">No open pull requests ✦</div>`;
  else
    body = g.prs
      .slice(0, 5)
      .map((p) => {
        const [label, tone] = prState(p);
        return `<div class="mrow pr-mini" data-url="${esc(p.url)}" title="${esc(`${p.title} — ${p.ciSummary} · ${p.reviews}`)}">
          <span class="mic ${p.isBot ? 'ai' : ''}">${p.isBot ? '<i class="codicon codicon-sparkle"></i>' : '<i class="codicon codicon-git-pull-request"></i>'}</span>
          <span class="mnum">#${esc(p.number)}</span><span class="mtxt">${esc(p.title)}</span>
          <span class="spill ${tone}">${label}</span><span class="time">${ago(p.updatedAt)}</span>
        </div>`;
      })
      .join('');
  setHtml('b-d-prs', body);
}

function renderDeploysMini(s: MissionState) {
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
  setHtml('h-d-deploys', health + (s.deploys[0]?.consoleUrl ? viewAll(`data-url="${esc(s.deploys[0].consoleUrl)}"`) : cmd('＋', 'agent36.connectDeploy', [], 'xs icon', 'Connect a platform')));
  if (!s.deploys.length) {
    setHtml('b-d-deploys', `<div class="empty sm">${cmd('Connect Vercel / Netlify / Render', 'agent36.connectDeploy', [], 'primary')}</div>`);
    return;
  }
  setHtml(
    'b-d-deploys',
    errs.map((t) => `<div class="err">⚠ ${esc(t.label)}: ${esc(t.error)}</div>`).join('') +
      latest
        .slice(0, 4)
        .map(
          ([label, d]) => `<div class="mrow dep-mini ${d.status}" ${d.url ? `data-url="${esc(d.url)}"` : ''} title="${esc(d.message || '')}">
          <span class="dep-ic ${d.status}">◆</span>
          <span class="mtxt"><b>${esc(label.split('·').pop()!.trim())}</b> · ${esc(d.isProduction ? 'Production' : d.env)}<small>${esc(d.message || d.commit || '')}</small></span>
          <span class="dep-st ${d.status}">${d.status === 'ok' ? 'Live' : esc(d.statusText || d.status)} · ${ago(d.createdAt)}</span>
        </div>`,
        )
        .join(''),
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
            <span class="time">${ago(i.ts)}</span>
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
function robotSvg(state: string) {
  return `<svg class="bot-svg" viewBox="0 0 120 150" aria-hidden="true">
    <ellipse class="bot-shadow" cx="60" cy="140" rx="30" ry="5"/>
    <g class="orbit back"><ellipse cx="60" cy="112" rx="50" ry="11"/></g>
    <g class="bot-float">
      <line class="ant" x1="60" y1="20" x2="60" y2="9"/><circle class="ant-tip" cx="60" cy="7" r="4"/>
      <rect class="ear" x="17" y="40" width="9" height="20" rx="4"/><rect class="ear" x="94" y="40" width="9" height="20" rx="4"/>
      <rect class="head" x="23" y="20" width="74" height="60" rx="26"/>
      <rect class="visor" x="32" y="32" width="56" height="34" rx="16"/>
      <g class="eyes ${state}">
        <rect class="eye l" x="45" y="42" width="9" height="13" rx="4.5"/><rect class="eye r" x="66" y="42" width="9" height="13" rx="4.5"/>
      </g>
      <path class="mouth" d="M53 60 Q60 64 67 60"/>
      <g class="arm l"><rect x="22" y="88" width="12" height="26" rx="6"/></g>
      <g class="arm r"><rect x="86" y="88" width="12" height="26" rx="6"/></g>
      <rect class="torso" x="36" y="82" width="48" height="38" rx="16"/>
      <circle class="core" cx="60" cy="100" r="8"/>
      <text class="core-g" x="60" y="104.5" text-anchor="middle">${state === 'waiting' ? '!' : '✦'}</text>
    </g>
    <g class="orbit front"><path d="M10 112 A50 11 0 0 0 110 112"/></g>
  </svg>`;
}

const KIND_ICON: Record<AgentEvent['kind'], string> = { edit: 'edit', read: 'eye', search: 'search', run: 'terminal', web: 'globe', task: 'tasklist', other: 'tools' };
function toastText(e: AgentEvent) {
  if (!e.target) return e.tool;
  if (e.kind === 'edit' || e.kind === 'read') return e.target.split('/').pop() || e.target;
  const t = e.target.replace(/\s+/g, ' ');
  return t.length > 36 ? t.slice(0, 35) + '…' : t;
}

/** Toasts above a robot: what it is doing now, and the step before. */
function toasts(a: AgentSession) {
  if (a.status === 'waiting')
    return `<div class="toasts"><div class="toast warn" data-sel="${esc(a.id)}"><i class="codicon codicon-bell-dot"></i><span>${esc((a.statusNote || 'Needs you').slice(0, 48))}</span></div></div>`;
  if (a.status !== 'working' || !a.events.length) return '';
  const [now, prev] = a.events;
  const t = (e: AgentEvent, cls: string) =>
    `<div class="toast ${cls} k-${e.kind}" title="${esc(`${e.tool} ${e.target}`)}"><i class="codicon codicon-${KIND_ICON[e.kind]}"></i><b>${e.kind === 'other' ? esc(e.tool) : VERB[e.kind][cls === 'now' ? 0 : 1]}</b><span>${esc(toastText(e))}</span></div>`;
  return `<div class="toasts">${prev ? t(prev, 'prev') : ''}${t(now, 'now')}</div>`;
}

function renderStage(s: MissionState) {
  const list = activeSessions(s).filter((x) => x.status !== 'done').slice(0, 3);
  const working = s.agents.sessions.filter((x) => x.status === 'working').length;
  const waiting = s.agents.sessions.filter((x) => x.status === 'waiting').length;
  setHtml(
    'hero-top',
    `<h2 class="hero-h"><i class="codicon codicon-robot"></i> Agents</h2><span class="live-chip ${working ? 'on' : ''}"><i></i>${working ? `Live · ${working} agent${working > 1 ? 's' : ''} working` : waiting ? `${waiting} agent${waiting > 1 ? 's' : ''} waiting for you` : 'Standing by'}</span>
     <span class="rt-chip"><span class="eq"><i></i><i></i><i></i><i></i></span>${s.agents.hooksLive ? 'Real-time' : 'Transcripts'}</span>`,
  );
  // pad with sleeping placeholders so the stage always has a cast of three
  const cast: (AgentSession | undefined)[] = [...list];
  while (cast.length < 3) cast.push(undefined);
  const order = [cast[1], cast[0], cast[2]]; // the most important agent stands in the middle
  setHtml(
    'stage',
    order
      .map((a, i) => {
        if (!a)
          return `<div class="rbt ghost ${i === 1 ? 'mid' : ''}" style="--bot:${PALETTE[(i + 2) % PALETTE.length]}">
            ${robotSvg('sleep')}<div class="zz"><i>z</i><i>z</i><i>z</i></div>
            <div class="bot-label"><b>Free slot</b><span>${cmd('＋ Launch', 'agent36.newAgent', [], 'xs')}</span></div>
          </div>`;
        const state = a.status === 'working' ? 'work' : a.status === 'waiting' ? 'waiting' : 'sleep';
        const bubble = toasts(a);
        return `<div class="rbt ${a.status} ${i === 1 ? 'mid' : ''}" style="--bot:${hue(a.id)}" data-sel="${esc(a.id)}">
          ${bubble}
          ${robotSvg(state)}
          ${a.status === 'idle' ? '<div class="zz"><i>z</i><i>z</i><i>z</i></div>' : ''}
          ${a.status === 'working' ? '<div class="sparks"><i></i><i></i><i></i><i></i><i></i></div>' : ''}
          <div class="bot-label"><b title="${esc(a.title)}">${esc(a.title)}</b><span>${a.status === 'working' ? 'working' : a.status === 'waiting' ? 'needs you' : 'idle'} · ${a.filesTouched.length} file${a.filesTouched.length === 1 ? '' : 's'}</span></div>
        </div>`;
      })
      .join(''),
  );
}

function ring(pct: number, label: string) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const tone = pct >= 85 ? 'var(--red)' : pct >= 60 ? 'var(--amber)' : 'var(--cyan)';
  return `<svg class="ring" viewBox="0 0 56 56"><circle cx="28" cy="28" r="${r}" class="ring-bg"/><circle cx="28" cy="28" r="${r}" class="ring-fg" style="stroke:${tone}" stroke-dasharray="${((Math.min(100, pct) / 100) * c).toFixed(1)} ${c.toFixed(1)}"/><text x="28" y="32" text-anchor="middle">${label}</text></svg>`;
}

function renderTiles(s: MissionState) {
  const ss = s.agents.sessions;
  const working = ss.filter((x) => x.status === 'working').length;
  const waiting = ss.filter((x) => x.status === 'waiting').length;
  const total = new Array(20).fill(0);
  for (const a of ss) (a.spark ?? []).forEach((v, i) => (total[i] += v));
  const prs = s.git.prs;
  const failing = prs.filter((p) => p.ci === 'fail').length;
  const all = s.deploys.flatMap((d) => d.deployments).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const dep = all.find((d) => d.isProduction) ?? all[0];
  const u = s.usage;
  const weekly = u?.plan?.limits.find((l) => l.label === 'Weekly (7 day)');
  const wk = weekly?.percent ?? 0;
  const tile = (ico: string, value: string, label: string, foot: string, tone = '', attrs = '') =>
    `<div class="tile ${tone}" ${attrs}><span class="tile-ic">${ico}</span><div class="tile-v">${value}</div><div class="tile-l">${label}</div><div class="tile-f">${foot}</div></div>`;
  setHtml(
    'kpis',
    [
      tile('<i class="codicon codicon-zap"></i>', `${working}`, 'Agents active', waiting ? `<b class="warn">${waiting} need you</b>` : sparkSvg('total', total, 120, 20, 'var(--green)'), waiting ? 'warn' : working ? 'live' : ''),
      tile('<i class="codicon codicon-git-pull-request"></i>', `${prs.length}`, `Open PR${prs.length === 1 ? '' : 's'}`, failing ? `<b class="bad">${failing} failing CI</b>` : s.git.connected ? '<span class="ok">checks clear</span>' : '<span class="dim">not connected</span>', failing ? 'bad' : '', s.git.repoUrl ? `data-url="${esc(s.git.repoUrl)}/pulls"` : ''),
      tile('<i class="codicon codicon-rocket"></i>', dep ? (dep.status === 'ok' ? 'Live' : esc(dep.statusText || dep.status)) : '—', 'Deployment', dep ? `${esc(dep.env)} · ${ago(dep.createdAt)} ago` : '<span class="dim">not configured</span>', dep?.status === 'fail' ? 'bad' : dep?.status === 'running' ? 'live' : ''),
      `<div class="tile usage-tile" data-scroll="d-usage">${ring(wk, weekly ? `${wk}%` : '—')}<div class="tile-l">Weekly usage</div><div class="tile-f">${u?.available ? `${fmtTok(u.week)} tokens` : '<span class="dim">no data yet</span>'}</div></div>`,
    ].join(''),
  );
}

// ─────────────────────────────────────────── right: the selected agent
function hashN(str: string, n: number) {
  let h = 7;
  for (let i = 0; i < str.length; i++) h = (h * 33 + str.charCodeAt(i)) | 0;
  return Math.abs(h) % n;
}

/** A small, realistic animation of what the agent is doing right now. */
function liveView(a: AgentSession, s: MissionState) {
  const ev = currentEvent(a);
  if (a.status === 'waiting')
    return `<div class="lv lv-wait"><div class="lv-ic">!</div><div><b>Waiting for you</b><p>${esc(a.statusNote || 'The agent needs your input.')}</p>${cmd('Open session', 'claude-vscode.editor.open', [a.id], 'primary xs')}</div></div>`;
  if (a.status !== 'working' || !ev)
    return `<div class="lv lv-idle"><div class="lv-h"><span class="dim">Last reply</span><span class="time">${ago(a.lastActivity)} ago</span></div><p>${esc(a.lastMessage || a.lastPrompt || 'No messages yet.')}</p></div>`;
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

function renderAgent(s: MissionState) {
  const list = activeSessions(s);
  const a = selected(s);
  setHtml(
    'ax-tabs',
    list.length
      ? list
          .slice(0, 5)
          .map((x) => `<a class="axt ${x.id === a?.id ? 'on' : ''} ${x.status}" data-sel="${esc(x.id)}" style="--bot:${hue(x.id)}" title="${esc(x.title)}"><span class="g">${glyph(x.id)}</span>${esc(x.title.length > 18 ? x.title.slice(0, 17) + '…' : x.title)}</a>`)
          .join('') + cmd('<i class="codicon codicon-add"></i>', 'agent36.newAgent', [], 'xs icon axt-new', 'Launch an agent')
      : `<span class="axt on">Agents</span>${cmd('<i class="codicon codicon-add"></i>', 'agent36.newAgent', [], 'xs icon axt-new', 'Launch an agent')}`,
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
  setHtml(
    'b-d-agent',
    `<div class="ax-status ${a.status}" style="--bot:${hue(a.id)}">
      <span class="ax-line">${statusLine}</span>
      ${a.status === 'working' ? `<span class="clock"><i class="codicon codicon-watch"></i> <span data-since="${since}"></span></span>` : ''}
      ${cmd('Open', 'claude-vscode.editor.open', [a.id], 'xs')}
    </div>
    ${liveView(a, s)}
    <div class="task" style="--bot:${hue(a.id)}">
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

function renderUsage(u: UsageState | undefined) {
  setHtml('h-d-usage', u?.plan ? `<span class="count" title="When Claude Code last fetched your plan usage">updated ${ago(new Date(u.plan.fetchedAt).toISOString())}${ago(new Date(u.plan.fetchedAt).toISOString()) === 'now' ? '' : ' ago'}</span>` : '');
  if (!u) {
    setHtml('b-d-usage', `<div class="empty sm"><div class="scan"></div>Reading Claude Code usage…</div>`);
    return;
  }
  const max = Math.max(1, ...u.daily);
  const days = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const today = new Date().getDay();
  const plan = u.plan
    ? u.plan.limits.map(planRow).join('')
    : `<div class="hint">Plan limits appear after Claude Code fetches them: run <code>/usage</code> in Claude Code once.</div>`;
  const tokens = u.available
    ? `<div class="utok"><span>Tokens <small>input + output + cache writes</small></span><span><b>${fmtTok(u.session)}</b> this session</span><span><b>${fmtTok(u.week)}</b> in 7 days</span></div>
       <div class="udays">${u.daily
         .map((v, i) => `<div class="ud ${i === 6 ? 'today' : ''}" title="${fmtTok(v)} tokens"><i style="height:${Math.max(3, (v / max) * 100)}%"></i><span>${days[(today - 6 + i + 7) % 7]}</span></div>`)
         .join('')}</div>`
    : '';
  setHtml(
    'b-d-usage',
    `${plan}${tokens}<div class="unote">Plan limits from Claude Code (same as <code>/usage</code>); tokens from local transcripts across all projects. Nothing leaves your machine.</div>`,
  );
}

// ─────────────────────────────────────────── entry
export function renderDeck(s: MissionState) {
  renderGit(s);
  renderPRsMini(s);
  renderDeploysMini(s);
  renderNotifsMini(s);
  renderTodo(s);
  renderStage(s);
  renderTiles(s);
  renderAgent(s);
  renderUsage(s.usage);
  tickClocks();
}

