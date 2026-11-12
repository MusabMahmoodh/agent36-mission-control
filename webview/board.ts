import type { AgentSession, MissionState } from '../src/shared/types';
import { assess, diffFor, fmtDur, fmtPace, rankSessions, type Assessment } from '../src/shared/board';
import { agoEl, cmd, esc, invalidate, saveUi, setHtml, ui } from './core';
import { activeSessions, currentEvent, glyph, hue, KIND_ICON, liveView, renderPop, sparkSvg, toastText, VERB } from './widgets/deck';
import { isPreview } from './preview';

/**
 * Sessions board: what the dashboard becomes when the panel is narrow, typically beside a Claude tab.
 * You are chatting over there; here you only want to know how every session is doing. So: no command
 * bar, no other widgets. One card per running session, the one that needs you first, each with what it
 * is doing now, how long it has been at it, its plan, pace, files and diff size. Idle and finished
 * sessions are a short list underneath. Click a card for its live view and steps.
 */

/** The panel is this wide or narrower → the board replaces the dashboard (unless the user turned it off). */
export const BOARD_MAX = 980;

let on = false;
export const isBoard = () => on;
const narrow = () => window.innerWidth <= BOARD_MAX;

/** Apply the current choice (by width, or forced by the user). Returns true when the view flipped. */
export function syncBoard(): boolean {
  const want = ui.board === 'on' || (ui.board !== 'off' && narrow());
  const active = want && !isPreview(); // the preview takes the screen when it is on
  if (active === on) return false;
  on = active;
  document.body.classList.toggle('board-on', on);
  return true;
}

/** The HUD button: leave the board (and stay out at this width), or bring it up at any width. */
export function toggleBoard() {
  if (on) ui.board = narrow() ? 'off' : undefined;
  else ui.board = narrow() ? undefined : 'on';
  saveUi();
  syncBoard();
}

export function boardShell() {
  return `<section class="board" id="board">
    <div class="bd-head" id="bd-head"></div>
    <div class="bd-cards" id="bd-cards"></div>
    <div class="bd-rest" id="bd-rest"></div>
  </section>`;
}

const isCard = (a: AgentSession) => a.status === 'working' || a.status === 'waiting';

export function renderBoard(s: MissionState) {
  const now = Date.now();
  const ranked = rankSessions(activeSessions(s), now);
  const cards = ranked.filter(isCard);
  const rest = ranked.filter((a) => !isCard(a));
  const sel = cards.find((a) => a.id === ui.sel) ?? cards[0];
  renderHead(s, cards, rest, now);

  if (!cards.length) {
    setHtml(
      'bd-cards',
      `<div class="bd-empty">${
        s.agents.sessions.length ? 'No agent is working right now.' : 'No Claude Code sessions in this workspace yet.'
      } ${cmd('<i class="codicon codicon-add"></i> Launch an agent', 'agent36.newAgent', [], 'xs primary')}</div>`,
    );
  } else if (setHtml('bd-cards', cards.map((a) => `<div class="bd-slot" id="bd-${esc(a.id)}"></div>`).join(''))) {
    invalidate(...cards.map((a) => `bd-${a.id}`));
  }
  for (const a of cards) setHtml(`bd-${a.id}`, cardHtml(a, s, a === sel, now));

  setHtml('bd-rest', rest.length ? restHtml(rest, s) : '');
  document.getElementById('bd-rest')?.classList.toggle('hidden', !rest.length);
  renderPop(s);
}

function renderHead(s: MissionState, cards: AgentSession[], rest: AgentSession[], now: number) {
  const xs = cards.map((a) => assess(a, now));
  const working = xs.filter((x) => x.attention === 'working' || x.attention === 'background').length;
  const needs = xs.filter((x) => x.attention === 'needs-you').length;
  const stuck = xs.filter((x) => x.attention === 'stalled' || x.attention === 'quiet').length;
  const idle = rest.filter((a) => a.status === 'idle').length;
  const chip = (tone: string, ico: string, text: string, attrs = '') => `<span class="bd-k ${tone}" ${attrs}><i class="codicon codicon-${ico}"></i>${text}</span>`;
  const limits = s.usage?.plan?.limits ?? [];
  const top = limits.slice().sort((a, b) => b.percent - a.percent)[0];
  const pct = top ? Math.round(top.percent) : 0;
  setHtml(
    'bd-head',
    `<h2><i class="codicon codicon-robot"></i> Sessions</h2>
    ${working ? chip('live', 'zap', `${working} working`) : ''}
    ${needs ? chip('warn', 'bell-dot', `${needs} need${needs === 1 ? 's' : ''} you`) : ''}
    ${stuck ? chip('bad', 'warning', `${stuck} quiet`) : ''}
    ${idle ? chip('', 'circle-outline', `${idle} idle`) : ''}
    ${!working && !needs && !stuck && !idle ? chip('', 'circle-slash', 'standing by') : ''}
    <span class="bd-r">
      ${top ? chip(pct >= 85 ? 'bad' : pct >= 60 ? 'warn' : '', 'graph', `${pct}% ${esc(top.label)}`, `data-pop="usage" id="t-usage" title="Claude usage: click for all limits"`) : ''}
      ${cmd('<i class="codicon codicon-add"></i>', 'agent36.newAgent', [], 'icon xs', 'Launch an agent')}
    </span>`,
  );
}

const PILL: Record<Assessment['attention'], [string, string]> = {
  'needs-you': ['warn', 'Needs you'],
  stalled: ['bad', 'Stalled?'],
  quiet: ['warn', 'Quiet'],
  working: ['live', 'Working'],
  background: ['mute', 'Background'],
  idle: ['mute', 'Idle'],
  done: ['ok', 'Done'],
};

const TREND: Record<Assessment['trend'], string> = {
  up: '<i class="codicon codicon-arrow-up up"></i>',
  down: '<i class="codicon codicon-arrow-down down"></i>',
  flat: '<i class="codicon codicon-arrow-right"></i>',
  none: '',
};

function cardHtml(a: AgentSession, s: MissionState, open: boolean, now: number) {
  const x = assess(a, now);
  const d = diffFor(a, s.files);
  const ev = currentEvent(a);
  const [tone, label] = PILL[x.attention];
  const since = Date.parse(a.turnAt || a.startedAt);
  const files = `${a.filesTouched.length} file${a.filesTouched.length === 1 ? '' : 's'}`;

  let nowLine: string;
  if (a.status === 'waiting')
    nowLine = `<i class="codicon codicon-bell-dot"></i><b>${esc(a.statusNote || 'Needs your input')}</b><span class="dim">for ${agoEl(a.lastActivity)}</span>`;
  else if (a.bgTasks && a.statusNote) nowLine = `<i class="codicon codicon-watch"></i><span>${esc(a.statusNote)}</span>`;
  else if (ev) nowLine = `<i class="codicon codicon-${KIND_ICON[ev.kind]}"></i><span>${ev.kind === 'other' ? esc(ev.tool) : VERB[ev.kind][0]} <span class="mono">${esc(toastText(ev))}</span></span>`;
  else nowLine = `<i class="codicon codicon-comment"></i><span>${esc((a.lastPrompt ?? '').slice(0, 90))}</span>`;
  const quiet =
    x.attention === 'quiet' || x.attention === 'stalled'
      ? `<span class="bd-quiet ${x.attention}"><i class="codicon codicon-warning"></i>no activity for ${fmtDur(x.quietMs)}${x.attention === 'stalled' ? ', check the session' : ''}</span>`
      : '';

  const st = x.steps;
  const plan = st
    ? `<div class="bd-prog"><span class="prog"><i style="width:${st.pct}%"></i></span><b>${st.done}/${st.total}</b></div>
       <div class="bd-step"><span>${esc(st.current || (st.done === st.total ? 'All steps done' : 'Between steps'))}</span>${st.next ? `<small>next: ${esc(st.next)}</small>` : ''}</div>`
    : x.attention === 'working' || x.attention === 'quiet' || x.attention === 'stalled'
      ? `<div class="bd-prog"><span class="prog indet"><i></i></span><b class="dim">no plan</b></div>`
      : '';

  const trendTip = x.trend === 'up' ? ' (faster than the 5 before)' : x.trend === 'down' ? ' (slowing down)' : x.trend === 'flat' ? ' (steady)' : '';
  const meta = `<div class="bd-meta">
      <span title="Files this session touched"><i class="codicon codicon-files"></i>${files}</span>
      ${d.known ? `<span title="Lines added / removed in those files"><span class="add">+${d.added}</span> <span class="del">-${d.removed}</span></span>` : ''}
      <span title="Tool calls so far">${a.toolCount} actions</span>
      <span class="bd-pace" title="Tool calls per minute, last 5 minutes${trendTip}">${fmtPace(x.pace)}${TREND[x.trend]}</span>
      <span class="bd-spark">${sparkSvg(a.id + 'bd', a.spark ?? [], 80, 18, hue(a.id))}</span>
      ${a.model ? `<span class="dim" title="Model">${esc(a.model.replace(/^claude-/, ''))}</span>` : ''}
    </div>`;

  const more = open
    ? `<div class="bd-more">
        ${liveView(a, s)}
        ${st ? `<ul class="steps">${stepsAround(a).map((t) => `<li class="${t.status}"><span class="ck"></span>${esc(t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content)}</li>`).join('')}</ul>` : ''}
        <div class="bd-foot">
          ${a.branch ? `<span class="mono"><i class="codicon codicon-git-branch"></i> ${esc(a.branch)}</span>` : ''}
          <span>started ${agoEl(a.startedAt, 'time', ' ago')}</span>
          ${a.live ? '<b class="live-tag">LIVE</b>' : ''}
          ${a.filesTouched.length ? `<a class="lnk" data-review="${esc(JSON.stringify(a.filesTouched))}" data-title="${esc(a.title)}">review ${files} <i class="codicon codicon-link-external"></i></a>` : ''}
        </div>
      </div>`
    : '';

  return `<div class="bd-card ${x.attention} ${open ? 'on' : ''}" style="--bot:${hue(a.id)}" data-sel="${esc(a.id)}">
    <div class="bd-top">
      <span class="av sm">${glyph(a.id)}</span>
      <b class="bd-title" title="${esc(a.title)}">${esc(a.title)}</b>
      <span class="spill ${tone}">${label}</span>
      ${a.status === 'working' ? `<span class="clock" title="This turn"><span data-since="${since}"></span></span>` : ''}
      ${cmd('Open', 'claude-vscode.editor.open', [a.id], 'xs', 'Open this session in Claude Code')}
    </div>
    <div class="bd-now">${nowLine}</div>
    ${quiet}
    ${plan}
    ${meta}
    ${more}
  </div>`;
}

/** The plan around the current step: the last two done, the current one, the next two. */
function stepsAround(a: AgentSession) {
  const todos = a.todos ?? [];
  if (todos.length <= 5) return todos;
  let i = todos.findIndex((t) => t.status === 'in_progress');
  if (i < 0) i = todos.findIndex((t) => t.status === 'pending');
  if (i < 0) i = todos.length - 1;
  const from = Math.max(0, Math.min(i - 2, todos.length - 5));
  return todos.slice(from, from + 5);
}

function restHtml(list: AgentSession[], s: MissionState) {
  const row = (a: AgentSession) => {
    const d = diffFor(a, s.files);
    const n = a.filesTouched.length;
    const what =
      a.status === 'done'
        ? `finished, ${n} file${n === 1 ? '' : 's'}${d.known ? ` <span class="add">+${d.added}</span> <span class="del">-${d.removed}</span>` : ''}`
        : a.alive
          ? 'idle, waiting for your next prompt'
          : 'idle';
    return `<div class="psess ${a.status}" style="--bot:${hue(a.id)}" data-pick-session="${esc(a.id)}" title="Open in Claude Code">
      <span class="av sm">${glyph(a.id)}</span>
      <span class="psess-m"><b>${esc(a.title)}</b><small>${what}</small></span>
      ${a.status === 'done' && n ? `<a class="lnk" data-review="${esc(JSON.stringify(a.filesTouched))}" data-title="${esc(a.title)}" title="Review the diff"><i class="codicon codicon-diff"></i></a>` : '<span></span>'}
      ${agoEl(a.lastActivity)}
    </div>`;
  };
  const idle = list.filter((a) => a.status !== 'done');
  const done = list.filter((a) => a.status === 'done');
  const group = (label: string, xs: AgentSession[]) => (xs.length ? `<div class="psess-g">${label} <span class="dim">(${xs.length})</span></div>${xs.map(row).join('')}` : '');
  return group('Idle', idle) + group('Finished', done);
}
