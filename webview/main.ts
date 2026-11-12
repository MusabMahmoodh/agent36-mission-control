import type { MissionState } from '../src/shared/types';
import { MODE, THEMES, agoEl, cmd, dot, esc, invalidate, invalidateAll, post, saveUi, setHtml, tickAgo, ui } from './core';
import { renderAgents } from './widgets/agents';
import { invalidateCode, renderCode } from './widgets/code';
import { renderDeploys, renderPRs } from './widgets/delivery';
import { renderInbox, renderNotifCenter, renderNotifPop } from './widgets/inbox';
import { onDirListing } from './widgets/files';
import { onInsights, rescanDisk } from './widgets/insights';
import { breakPopover, syncBreak, tickWork, workButton } from './breakfx';
import { closePop, deckShell, openPop, renderDeck, renderPop, renderSessionsCard, setSessionQuery, tickClocks, tickRotation, touchGit } from './widgets/deck';
import { syncNative } from './native';
import { connectAct, connectInput, onConnectReply, startConnect } from './connect';
import { saveServices, serviceRemove, serviceSave, servicePick, startServiceEdit } from './widgets/services';
import { editLive, editSave, fillInput, fillPreview, fillPrompt, launchPrompt, onTemplateContext, putInTaskBar, removeTemplate, renderTemplates, saveTemplate, setTemplateFilter, startEdit, startFill } from './widgets/templates';
import { chime, hiddenSound, observeAgents, setCelebrateRedraw } from './celebrate';
import { focusedWidget, isCodeFull, setCodeFull, setFocus, toggleFocus } from './codefocus';
import { isEditing, resetLayout, syncLayout, toggleEdit, toggleWidget } from './layout';
import { fillExample, onWidgetProbe, pickPage, reloadFrame as reloadWidgetFrame, startAddWidget, submitAddWidget, urlInput, wizardAct } from './widgets/custom';
import { boardShell, isBoard, renderBoard, syncBoard, toggleBoard } from './board';
import { go as pvGo, isPreview, onPreviewMessage, previewShell, reloadFrame, renderPreview, scan as pvScan, setPreview } from './preview';

const app = document.getElementById('app')!;
let S: MissionState | undefined;

const ICON: Record<string, string> = { inbox: '◈', agents: '⬡', prs: '⎇', deploys: '▲', code: '⌬' };
const TITLE: Record<string, string> = { inbox: 'Notifications', agents: 'Agents', prs: 'Pull Requests', deploys: 'Deployments', code: 'Codebase' };
const RENDER: Record<string, (s: MissionState) => void> = { inbox: renderInbox, agents: renderAgents, prs: renderPRs, deploys: renderDeploys, code: renderCode };

const SHORTCUTS: [string, string][] = [
  ['/', 'Ask an agent (focus the command bar)'],
  ['Ctrl+Alt+M', 'Open Mission Control'],
  ['Ctrl+Alt+I', 'Open notifications'],
  ['Ctrl+Alt+A', 'Toggle Agent Mode layout'],
  ['Ctrl+Alt+N', 'Launch an agent (tab / terminal / worktree)'],
  ['Ctrl+Alt+K', 'Command bar from anywhere'],
  ['B', 'Take a break'],
  ['W', 'Start / stop the work session (automatic breaks)'],
  ['?', 'Show / hide this help'],
  ['Esc', 'Close help · leave the command bar'],
];

// ─────────────────────────────────────────── shell
const CODE_CARD = `<section class="card w-code" id="w-code">
  <div class="card-head"><span class="ico"><i class="codicon codicon-list-tree"></i></span><h2>Codebase</h2><div class="head-extra" id="h-code"></div><button class="btn icon xs w-expand" data-focus="w-code" title="Expand this widget (Esc shrinks it back)"><i class="codicon codicon-screen-full"></i><i class="codicon codicon-screen-normal"></i></button></div>
  <div class="code-tools"><input id="code-q" placeholder="⌕ Filter folders & files…" value="${esc(ui.q)}" /><div class="tsum" id="s-code"></div></div>
  <div class="code-main"><div class="card-body" id="b-code"></div></div>
</section>`;

function cmdbar() {
  return `<form class="cmdbar" id="cmdbar" autocomplete="off">
      <span class="cb-spark"><i class="codicon codicon-sparkle"></i></span>
      <input id="cb-input" placeholder="${MODE === 'compact' ? 'Ask an agent…' : 'Describe a task — an agent takes it from here…   ( / to focus )'}" />
      ${MODE === 'full' ? '<button class="btn icon xs cb-tpl" type="button" data-tpl-pick="1" title="Prompt templates (or type /t )"><i class="codicon codicon-symbol-snippet"></i></button>' : ''}
      <select id="cb-mode" title="Where the agent runs">
        <option value="tab">Claude tab</option><option value="terminal">Terminal</option><option value="worktree">Worktree</option>
      </select>
      <button class="btn primary" type="submit">Launch ⏎</button>
    </form>`;
}

function shell() {
  if (MODE === 'full') {
    app.innerHTML = `
    <header class="hud">
      <div class="brand">
        <div class="logo"><span></span></div>
        <div>
          <div class="brand-title">MISSION CONTROL</div>
          <div class="brand-sub" id="sub"></div>
        </div>
      </div>
      <div class="hud-actions" id="actions"></div>
    </header>
    ${boardShell()}
    ${deckShell(CODE_CARD)}
    ${previewShell()}
    <div class="npop hidden" id="npop"><div class="npop-head" id="npop-head"></div><div id="npop-filters"></div><div class="npop-list" id="npop-list"></div></div>
    ${breakPopover()}
    <footer class="foot" id="foot"></footer>
    <div class="help hidden" id="help">
      <div class="help-card">
        <div class="help-h">Keyboard <a class="lnk" data-help="0">✕</a></div>
        ${SHORTCUTS.map(([k, d]) => `<div class="help-row"><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join('')}
        <div class="help-foot dim">Everything is also in the Command Palette under “Agent36”.</div>
      </div>
    </div>`;
    document.getElementById('cmdslot')!.outerHTML = cmdbar();
    return;
  }
  app.innerHTML = `
    <header class="hud">
      <div class="brand">
        <div class="logo"><span></span></div>
        <div>
          <div class="brand-title">MISSION CONTROL</div>
          <div class="brand-sub" id="sub"></div>
        </div>
      </div>
      <div class="hud-actions" id="actions"></div>
    </header>
    ${cmdbar()}
    <section class="kpis" id="kpis"></section>
    <main class="grid ${MODE}" id="grid"></main>
    <footer class="foot" id="foot"></footer>
    <div class="help hidden" id="help">
      <div class="help-card">
        <div class="help-h">Keyboard <a class="lnk" data-help="0">✕</a></div>
        ${SHORTCUTS.map(([k, d]) => `<div class="help-row"><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join('')}
        <div class="help-foot dim">Everything is also in the Command Palette under “Agent36”.</div>
      </div>
    </div>`;
}


function ensureWidgets(layout: string[]) {
  const grid = document.getElementById('grid')!;
  // in the full dashboard the notifications live in the rail, not the grid
  const wanted = layout.filter((w) => TITLE[w] && !(MODE === 'full' && w === 'inbox'));
  const current = [...grid.children].map((c) => c.id.replace('w-', ''));
  if (current.join() === wanted.join()) return;
  grid.innerHTML = wanted
    .map((w) =>
      w === 'code'
        ? `<section class="card w-code" id="w-code">
            <div class="card-head"><span class="ico">${ICON[w]}</span><h2>${TITLE[w]}</h2><div class="head-extra" id="h-code"></div></div>
            <div class="code-tools"><input id="code-q" placeholder="⌕ Filter folders & files…" value="${esc(ui.q)}" /><div class="tsum" id="s-code"></div></div>
            <div class="card-body" id="b-code"></div>
          </section>`
        : `<section class="card w-${w}" id="w-${w}">
            <div class="card-head"><span class="ico">${ICON[w]}</span><h2>${TITLE[w]}</h2><div class="head-extra" id="h-${w}"></div></div>
            <div class="card-body" id="b-${w}"></div>
          </section>`,
    )
    .join('');
  for (const w of wanted) invalidate(`b-${w}`, `h-${w}`, 's-code');
}

// ─────────────────────────────────────────── header + kpis
function renderHeader(s: MissionState) {
  setHtml('sub', `${esc(s.workspace)}${s.git.branch ? ` <span class="sep">//</span> <span class="branch">⎇ ${esc(s.git.branch)}</span>` : ''}`);
  const unread = s.inbox.filter((i) => !i.read).length;
  const board = MODE === 'full' && isBoard();
  const deck = MODE === 'full' && !board; // buttons that only make sense on the full dashboard
  setHtml(
    'actions',
    [
      cmd('<i class="codicon codicon-add"></i> Agent', 'agent36.newAgent', [], 'primary', 'Launch an agent (Ctrl+Alt+N)'),
      deck ? `<button class="btn" data-pop="tools" id="t-tools" title="Open Claude Code, Copilot, Codex… beside the dashboard"><i class="codicon codicon-layout-sidebar-right"></i> Agents <i class="codicon codicon-chevron-down"></i></button>` : '',
      deck ? cmd(s.agentMode ? '<i class="codicon codicon-layout"></i> Agent Mode: On' : '<i class="codicon codicon-layout"></i> Agent Mode', 'agent36.toggleAgentMode', [], s.agentMode ? 'on' : '', 'Dashboard · agent · terminal layout (Ctrl+Alt+A)') : '',
      deck ? `<button class="btn ${ui.pv ? 'on' : ''}" data-pv="1" title="Preview your app while agents work (the browser takes the screen)"><i class="codicon codicon-browser"></i> Preview</button>` : '',
      MODE === 'full' ? `<button class="btn ${board ? 'on' : ''}" data-board="1" title="${board ? 'Back to the full dashboard' : 'Sessions board: only how each session is doing (what the dashboard becomes beside a Claude tab)'}"><i class="codicon codicon-${board ? 'dashboard' : 'list-flat'}"></i> ${board ? 'Dashboard' : 'Sessions'}</button>` : '',
      deck ? `<button class="btn icon ${isEditing() ? 'on' : ''}" data-layout-edit="${isEditing() ? '0' : '1'}" title="Customize layout: hide, show and move widgets"><i class="codicon codicon-layout-panel"></i></button>` : '',
      MODE === 'compact' ? cmd('<i class="codicon codicon-dashboard"></i> Mission Control', 'agent36.openDashboard', [], 'primary', 'Open the full dashboard (Ctrl+Alt+M)') : '',
      MODE === 'full'
        ? `<button class="btn icon bell" data-notif-pop="1" title="Notifications">${unread ? '<i class="codicon codicon-bell-dot"></i>' : '<i class="codicon codicon-bell"></i>'}${unread ? `<b class="bubble">${unread}</b>` : ''}</button>`
        : cmd(`${unread ? '<i class="codicon codicon-bell-dot"></i>' : '<i class="codicon codicon-bell"></i>'}${unread ? `<b class="bubble">${unread}</b>` : ''}`, 'agent36.openNotifications', [], 'icon bell', 'Notifications (Ctrl+Alt+I)'),
      deck ? `<span class="swatches" title="Theme">${THEMES.map(([id, name]) => `<a class="sw sw-${id} ${s.theme === id ? 'on' : ''}" data-theme-set="${id}" title="${name}"></a>`).join('')}</span>` : '',
      MODE === 'full' ? workButton(s) : '',
      MODE === 'full'
        ? s.work
          ? '' // the work clock above opens the same popover
          : `<button class="btn brk-btn" data-brk-open="1" title="Take a break (B)${s.nextBreakIn ? ` — next one suggested in ${s.nextBreakIn} min` : ''}"><i class="codicon codicon-coffee"></i> Break${s.nextBreakIn ? `<small>${s.nextBreakIn}m</small>` : ''}</button>`
        : cmd('<i class="codicon codicon-coffee"></i>', 'agent36.takeBreak', [], 'icon', 'Take a break'),
      cmd('<i class="codicon codicon-refresh"></i>', 'agent36.refresh', [], 'icon', 'Refresh everything'),
      deck ? `<button class="btn icon" data-help="1" title="Keyboard shortcuts (?)"><i class="codicon codicon-question"></i></button>` : '',
      cmd('<i class="codicon codicon-gear"></i>', 'agent36.openConfig', [], 'icon', 'Workspace config (.mission-control.json)'),
    ].join(''),
  );

  const ss = s.agents.sessions;
  const working = ss.filter((x) => x.status === 'working').length;
  const waiting = ss.filter((x) => x.status === 'waiting').length;
  const prs = s.git.prs;
  const failing = prs.filter((p) => p.ci === 'fail').length;
  const all = s.deploys.flatMap((d) => d.deployments).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const dep = all.find((d) => d.isProduction) ?? all[0];
  const add = s.files.reduce((a, f) => a + f.added, 0);
  const del = s.files.reduce((a, f) => a + f.removed, 0);
  const agentFiles = s.files.filter((f) => f.byAgent).length;
  const unreadErr = s.inbox.filter((i) => !i.read && i.severity === 'error').length;

  if (MODE === 'full') return; // the deck draws its own tiles
  const kpi = (label: string, value: string, sub: string, tone: string, attrs = '') =>
    `<div class="kpi ${tone}" ${attrs}><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`;
  setHtml(
    'kpis',
    [
      kpi('Agents', `${working}<small>/${ss.filter((x) => x.status !== 'done').length}</small>`, waiting ? `<b class="warn">${waiting} need you</b>` : working ? 'working now' : 'standing by', waiting ? 'warn' : working ? 'live' : ''),
      kpi('Pull requests', `${prs.length}`, s.git.connected ? (failing ? `<b class="bad">${failing} failing CI</b>` : 'all checks clear') : s.git.provider === 'none' ? 'no provider' : 'not connected', failing ? 'bad' : ''),
      kpi('Deploy', dep ? `${dot(dep.status)}${esc(dep.statusText || dep.status)}` : '—', dep ? `${esc(dep.env)} · ${agoEl(dep.createdAt, 'ago', ' ago')}` : s.deploys.length ? 'no data' : 'not configured', dep?.status === 'fail' ? 'bad' : dep?.status === 'running' ? 'live' : ''),
      kpi('Inbox', `${unread}`, unreadErr ? `<b class="bad">${unreadErr} failure${unreadErr > 1 ? 's' : ''}</b> · ${s.files.length} files changed` : `<span class="add">+${add}</span> <span class="del">−${del}</span>${agentFiles ? ` · ${agentFiles} by agents` : ''}`, unreadErr ? 'bad' : unread ? 'live' : '', 'data-open-notifs="1"'),
    ].join(''),
  );
}

// ─────────────────────────────────────────── render loop
// State arrives as patches of top-level slices. Between frames we remember which slices moved, so a
// draw only rebuilds the widgets that read them; a draw after a UI interaction rebuilds everything.
let dirty = new Set<string>();
let dirtyAll = true;
let booted = false;

/** Draw the UI. `force` (the default for direct calls) redraws every widget; the frame loop passes false. */
// a celebration ended: redraw the agents (the robot goes back to idle, or leaves the stage)
setCelebrateRedraw(() => {
  dirty.add('agents');
  scheduleRender();
});

function render(force = true) {
  if (!S) return;
  const changed: ReadonlySet<string> | null = force || dirtyAll ? null : dirty;
  dirty = new Set();
  dirtyAll = false;
  document.body.dataset.theme = S.theme || 'vscode';
  syncNative(document.body.dataset.theme === 'vscode');
  if (MODE === 'notifications') {
    renderNotifCenter(S);
    syncBreak(S);
    firstPaint();
    return;
  }
  if (!S.hasWorkspace) {
    app.innerHTML = `<div class="empty big">Open a folder to start Mission Control.</div>`;
    invalidateAll();
    firstPaint();
    return;
  }
  if (!document.getElementById(MODE === 'full' ? 'kpis' : 'grid')) shell();
  if (MODE === 'full') syncBoard(); // the narrow panel shows the sessions board instead of the deck
  const sel = document.getElementById('cb-mode') as HTMLSelectElement | null;
  if (sel && !sel.dataset.init) {
    sel.dataset.init = '1';
    sel.value = S.claudeInstalled ? ui.cbMode : ui.cbMode === 'tab' ? 'terminal' : ui.cbMode;
  }
  if (MODE === 'full') {
    renderHeader(S);
    if (isBoard()) renderBoard(S);
    else {
      renderDeck(S, changed);
      renderCode(S);
      syncLayout(S.deckLayout);
      renderPreview(S);
      applyHeights();
    }
    if (!document.getElementById('npop')?.classList.contains('hidden')) renderNotifPop(S);
  } else {
    ensureWidgets(S.layout);
    renderHeader(S);
    for (const w of S.layout) if (RENDER[w] && document.getElementById(`b-${w}`)) RENDER[w](S);
  }
  syncBreak(S);
  setHtml(
    'foot',
    `<span class="dot ok"></span> telemetry <span data-ago="${esc(S.updatedAt)}" data-ago-now="live"></span> · ${S.agents.hooksInstalled ? (S.agents.hooksLive ? 'live hooks' : 'hooks installed') : 'transcript mode'} · theme ${esc(S.theme)} · press ? for shortcuts`,
  );
  firstPaint();
}

// ───────── resizable widgets: the browser writes an inline height when a card body's corner is dragged
function applyHeights() {
  for (const [id, h] of Object.entries(ui.h ?? {})) {
    const el = document.getElementById(id);
    if (el && el.style.height !== h) el.style.height = h;
  }
}
function saveHeights() {
  let changed = false;
  for (const el of document.querySelectorAll<HTMLElement>('.deck3 [style*="height"][id]')) {
    const h = el.style.height;
    if (!h || h === 'auto') continue;
    if ((ui.h ??= {})[el.id] !== h) {
      ui.h[el.id] = h;
      changed = true;
    }
  }
  if (changed) saveUi();
}
function resetHeights() {
  for (const id of Object.keys(ui.h ?? {})) document.getElementById(id)?.style.removeProperty('height');
  ui.h = {};
  saveUi();
}
document.addEventListener('pointerup', () => setTimeout(saveHeights, 0), { passive: true });

/** The boot screen fades into the first real frame. */
function firstPaint() {
  if (booted) return;
  booted = true;
  app.classList.add('ready');
}

let raf = 0;
const scheduleRender = (force = false) => {
  if (force) dirtyAll = true;
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    render(false);
  });
};

window.addEventListener('message', (e) => {
  const m = e.data;
  if (m?.type === 'focusCmd') {
    (document.getElementById('cb-input') as HTMLInputElement | null)?.focus();
  } else if (m?.type === 'visibility') {
    setVisible(!!m.visible);
  } else if (m?.type === 'previewScan' || m?.type === 'previewUrl') {
    onPreviewMessage(m);
  } else if (m?.type === 'insights' || m?.type === 'disk') {
    onInsights(m, () => {
      invalidate('b-code');
      invalidateCode();
      if (S) renderCode(S);
    });
  } else if (m?.type === 'dir') {
    onDirListing(m, () => {
      invalidate('b-code');
      invalidateCode();
      if (S) renderCode(S);
    });
  } else if (m?.type === 'deployConnect') {
    onConnectReply(m);
    if (S) renderPop(S);
  } else if (m?.type === 'widgetProbe') {
    if (onWidgetProbe(m) && S) renderPop(S);
  } else if (m?.type === 'templateContext') {
    onTemplateContext(m);
  } else if (m?.type === 'sound') {
    hiddenSound(m);
  } else if (m?.type === 'patch') {
    S = (m.full || !S ? { ...(S ?? {}), ...m.patch } : { ...S, ...m.patch }) as MissionState;
    if (MODE === 'full' && m.patch?.agents) observeAgents(S);
    if (m.full) dirtyAll = true;
    else for (const k of Object.keys(m.patch ?? {})) dirty.add(k);
    scheduleRender();
  } else if (m?.type === 'state') {
    S = m.state as MissionState;
    if (MODE === 'full') observeAgents(S);
    scheduleRender(true);
  }
});

// ─────────────────────────────────────────── interactions
const toggleHelp = (show?: boolean) => document.getElementById('help')?.classList.toggle('hidden', show === undefined ? undefined : !show);

/** Template popups anchor to the widget or the command bar, not to a link inside an open popup. */
let tplLastAnchor: HTMLElement | null = null;
function tplAnchor(el: HTMLElement): HTMLElement {
  if (!el.closest('#dpop')) {
    tplLastAnchor = el.closest<HTMLElement>('.cmdbar') ?? el;
    return tplLastAnchor;
  }
  return tplLastAnchor && document.contains(tplLastAnchor) ? tplLastAnchor : (document.getElementById('d-templates') ?? el);
}

document.addEventListener('click', (e) => {
  const el = (e.target as Element).closest<HTMLElement | SVGElement>(
    '[data-cmd],[data-url],[data-file],[data-reveal],[data-term],[data-filter],[data-expand],[data-act],[data-inbox-op],[data-review],[data-toggle],[data-view],[data-tfilter],[data-ifilter],[data-setup-hide],[data-theme-set],[data-help],[data-snooze],[data-open-dash],[data-open-notifs],[data-fopen],[data-sel],[data-todo],[data-todo-agent],[data-todo-focus],[data-scroll],[data-notif-pop],[data-pop],[data-pop-close],[data-pick-session],[data-connect],[data-cn],[data-svc-edit],[data-svc-check],[data-svc-save],[data-svc-remove],[data-tpl-use],[data-tpl-edit],[data-tpl-dup],[data-tpl-new],[data-tpl-put],[data-tpl-launch],[data-tpl-save],[data-tpl-remove],[data-tpl-pick],[data-tpl-save-bar],[data-sound],[data-focus],[data-disk-rescan],[data-w-toggle],[data-layout-edit],[data-layout-reset],[data-board],[data-pv],[data-pv-reload],[data-pv-auto],[data-pv-ext],[data-pv-exit],[data-pv-dev],[data-pv-go],[data-pv-scan],[data-cw-fix],[data-cw-open],[data-cw-approve],[data-cw-refresh],[data-cw-secret],[data-cw-copy],[data-cw-prompt],[data-cw-reload],[data-cw-page],[data-aw-ex],[data-aw]',
  );
  // clicks outside a dropdown / popover close it
  const pop = document.getElementById('npop');
  if (pop && !pop.classList.contains('hidden') && !(e.target as Element).closest('#npop,[data-notif-pop]')) pop.classList.add('hidden');
  const dpop = document.getElementById('dpop');
  if (dpop && !dpop.classList.contains('hidden') && !(e.target as Element).closest('#dpop,[data-pop]')) closePop();
  if (!el) {
    if ((e.target as Element).id === 'help') toggleHelp(false);
    return;
  }
  e.preventDefault();
  const d = el.dataset;
  if (d.cmd) post({ type: 'run', command: d.cmd, args: JSON.parse(d.args || '[]') });
  else if (d.url) post({ type: 'openUrl', url: d.url });
  else if (d.file) post({ type: 'openFile', path: d.file }); // native VS Code editor
  else if (d.svcEdit !== undefined) {
    if (S) {
      startServiceEdit(d.svcEdit, S);
      openPop('svc', el as HTMLElement, S, true);
    }
  }
  else if (d.svcCheck) post({ type: 'services', op: 'check' });
  else if (d.svcSave && S) {
    const r = serviceSave(d.svcSave, S);
    const err = document.getElementById('sv-err');
    if (r.error) {
      if (err) {
        err.textContent = r.error;
        err.hidden = false;
      }
    } else {
      saveServices(r.services!);
      closePop();
    }
  }
  else if (d.svcRemove !== undefined && S) {
    saveServices(serviceRemove(Number(d.svcRemove), S));
    closePop();
  }
  // ───── prompt templates: a popup opened from inside another popup keeps the original anchor
  else if (d.tplUse !== undefined && S) {
    if (startFill(d.tplUse, d.scope, S)) openPop('tpl', tplAnchor(el as HTMLElement), S, true);
  }
  else if (d.tplPick !== undefined && S) openPop('tpl-pick', tplAnchor(el as HTMLElement), S, true);
  else if ((d.tplNew !== undefined || d.tplSaveBar !== undefined) && S) {
    const typed = d.tplSaveBar !== undefined ? (document.getElementById('cb-input') as HTMLInputElement | null)?.value : undefined;
    startEdit('new', undefined, undefined, S, typed);
    openPop('tpl-edit', tplAnchor(el as HTMLElement), S, true);
  }
  else if (d.tplDup !== undefined && S) {
    if (startEdit('dup', d.tplDup, undefined, S)) openPop('tpl-edit', tplAnchor(el as HTMLElement), S, true);
  }
  else if (d.tplEdit !== undefined && S) {
    if (startEdit('edit', d.tplEdit, d.scope, S)) openPop('tpl-edit', tplAnchor(el as HTMLElement), S, true);
  }
  else if (d.tplPut !== undefined) {
    putInTaskBar(fillPrompt());
    closePop();
  }
  else if (d.tplLaunch !== undefined) {
    launchPrompt(fillPrompt());
    closePop();
  }
  else if (d.tplSave !== undefined && S) {
    const r = editSave(S);
    const err = document.getElementById('te-err');
    if (r.error || r.warn) {
      if (err) {
        err.textContent = r.error ?? r.warn ?? '';
        err.classList.toggle('warn', !!r.warn);
        err.hidden = false;
      }
    } else {
      saveTemplate(r.template!, r.previousScope);
      closePop();
    }
  }
  else if (d.tplRemove !== undefined) {
    removeTemplate(d.tplRemove, d.scope === 'project' ? 'project' : 'user');
    closePop();
  }
  else if (d.connect !== undefined) {
    // step-by-step "Connect Netlify / Vercel / Render" popup
    startConnect(d.connect || undefined);
    if (S) openPop('connect', el as HTMLElement, S, true);
  }
  else if (d.cn) {
    if (connectAct(d.cn, d.v) && S) renderPop(S);
  }
  else if (d.sound !== undefined) {
    const on = d.sound === '1';
    post({ type: 'setting', key: 'sound', value: on });
    if (on) chime(); // a preview of the sound
  }
  else if (d.focus) toggleFocus(d.focus);
  else if (d.diskRescan) rescanDisk();
  else if (d.wToggle) toggleWidget(d.wToggle);
  else if (d.layoutEdit !== undefined) {
    toggleEdit(d.layoutEdit === "1");
    render();
  }
  else if (d.layoutReset) {
    resetHeights();
    resetLayout();
  }
  else if (d.board) {
    toggleBoard();
    render();
  }
  else if (d.pv) {
    setPreview(!isPreview());
    render();
  }
  else if (d.pvExit) {
    setPreview(false);
    render();
  }
  else if (d.pvReload) reloadFrame();
  else if (d.pvAuto) {
    ui.pvAuto = ui.pvAuto === false;
    saveUi();
    render();
  }
  else if (d.pvDev) {
    ui.pvDev = d.pvDev;
    saveUi();
    render();
  }
  else if (d.pvGo) pvGo(d.pvGo);
  else if (d.pvScan) pvScan();
  else if (d.pvExt) {
    const u = (document.getElementById('pv-url') as HTMLInputElement | null)?.value || ui.pvUrl;
    if (u) post({ type: 'run', command: 'simpleBrowser.show', args: [u] });
  }
  else if (d.reveal) post({ type: 'reveal', path: d.reveal });
  else if (d.term) post({ type: 'focusTerminal', name: d.term });
  else if (d.act) post({ type: 'inboxAction', id: d.act, index: Number(d.idx) });
  else if (d.inboxOp) post({ type: 'inbox', op: d.inboxOp as 'read', id: d.id });
  else if (d.review) post({ type: 'review', files: JSON.parse(d.review), title: d.title || 'changes' });
  else if (d.themeSet) post({ type: 'setTheme', theme: d.themeSet });
  else if (d.snooze !== undefined) post({ type: 'snooze', minutes: Number(d.snooze) });
  else if (d.openDash) post({ type: 'openDashboard' });
  else if (d.pop) {
    // a popup opened from inside another popup (Agents menu → Add widget) anchors to the menu's button
    const inPop = (el as HTMLElement).closest('#dpop');
    if (d.pop === 'addw') startAddWidget();
    if (S) openPop(d.pop, (inPop && document.getElementById('t-tools')) || (el as HTMLElement), S, !!inPop);
  }
  else if (d.aw !== undefined) {
    // the Add-widget wizard: kind → details → who; the popup is redrawn only when its step or error changed
    const r = wizardAct(d.aw, d.v);
    if (r === 'close') closePop();
    else if (r === 'render' && S) renderPop(S);
  }
  else if (d.cwReload) reloadWidgetFrame(d.cwReload);
  else if (d.cwPage && S) pickPage(d.cwPage, Number(d.i), S);
  // ───── custom widgets: everything goes to the extension by id; it owns the files and the secrets
  else if (d.cwFix) post({ type: 'widgets', op: 'fix', id: d.cwFix });
  else if (d.cwOpen) post({ type: 'widgets', op: 'open', id: d.cwOpen });
  else if (d.cwApprove) post({ type: 'widgets', op: 'approve', id: d.cwApprove });
  else if (d.cwRefresh) post({ type: 'widgets', op: 'refresh', id: d.cwRefresh });
  else if (d.cwSecret) post({ type: 'widgets', op: 'secret', name: d.cwSecret });
  else if (d.cwCopy !== undefined) {
    post({ type: 'widgets', op: 'copy', text: d.cwCopy });
    el.classList.add('sent');
    setTimeout(() => el.classList.remove('sent'), 700);
  }
  else if (d.cwPrompt) post({ type: 'run', command: 'claude-vscode.editor.open', args: [undefined, d.cwPrompt] });
  else if (d.awEx) fillExample(d.awEx);
  else if (d.popClose) closePop();
  else if (d.pickSession) {
    // show it in the agent panel and switch Claude Code to that session
    ui.sel = d.pickSession;
    saveUi();
    post({ type: 'run', command: 'claude-vscode.editor.open', args: [d.pickSession] });
    closePop();
    render();
  }
  else if (d.notifPop) {
    const p = document.getElementById('npop');
    if (p) {
      const show = p.classList.contains('hidden');
      p.classList.toggle('hidden', !show);
      if (show && S) renderNotifPop(S);
    }
  }
  else if (d.openNotifs) {
    const rail = document.getElementById('rail');
    if (MODE === 'full' && rail) {
      rail.scrollIntoView({ behavior: 'smooth', block: 'start' });
      rail.classList.remove('flash');
      void rail.offsetWidth;
      rail.classList.add('flash');
    } else post({ type: 'run', command: 'agent36.openNotifications' });
  }
  else if (d.help !== undefined) toggleHelp(d.help === '1');
  else if (d.todo) post({ type: 'todo', op: d.todo as 'toggle', id: d.id });
  else if (d.todoAgent) post({ type: 'launch', prompt: d.todoAgent, mode: ui.cbMode });
  else if (d.todoFocus) (document.getElementById('todo-input') as HTMLInputElement | null)?.focus();
  else if (d.scroll) document.getElementById(d.scroll)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  else if (d.sel) {
    ui.sel = d.sel;
    saveUi();
    render();
  }
  else {
    if (d.filter) ui.filter = d.filter;
    else if (d.toggle !== undefined) ui.open[d.toggle] = d.open !== '1';
    else if (d.view) {
      ui.view = d.view as typeof ui.view;
      // the Files tree fits the card; the other views get the whole dashboard
      if (MODE === 'full' && d.view !== 'files') setCodeFull(true);
    }
    else if (d.tfilter) ui.tfilter = d.tfilter as typeof ui.tfilter;
    else if (d.ifilter) {
      ui.ifilter = d.ifilter;
      invalidate('npop-list', 'npop-filters');
    }
    else if (d.setupHide) ui.setupHidden = true;
    else if (d.expand) ui.expanded[d.expand] = !ui.expanded[d.expand];
    else if (d.fopen !== undefined) ui.fopen[d.fopen] = d.open !== '1';
    saveUi();
    invalidate('b-code', 'b-prs');
    render();
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (form.id === 'pv-bar') {
    e.preventDefault();
    pvGo((document.getElementById('pv-url') as HTMLInputElement).value);
    return;
  }
  if (form.id === 'todo-form') {
    e.preventDefault();
    const t = document.getElementById('todo-input') as HTMLInputElement;
    if (t.value.trim()) post({ type: 'todo', op: 'add', text: t.value });
    t.value = '';
    return;
  }
  if (form.id === 'aw-form') {
    e.preventDefault();
    if (submitAddWidget()) closePop();
    else if (S) renderPop(S);
    return;
  }
  if (form.id !== 'cmdbar') return;
  e.preventDefault();
  const input = document.getElementById('cb-input') as HTMLInputElement;
  const mode = (document.getElementById('cb-mode') as HTMLSelectElement).value as typeof ui.cbMode;
  ui.cbMode = mode;
  saveUi();
  post({ type: 'launch', prompt: input.value, mode });
  input.value = '';
  form.classList.add('sent');
  setTimeout(() => form.classList.remove('sent'), 700);
});

let qTimer: ReturnType<typeof setTimeout> | undefined;
document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'aw-url') {
    urlInput(t);
    return;
  }
  if (t.id === 'cn-q' || t.id === 'cn-token') {
    connectInput(t);
    return;
  }
  if (t.id === 'sess-q' || t.id === 'sess-q2') {
    setSessionQuery(t.value);
    if (S) {
      renderPop(S);
      renderSessionsCard(S);
    }
    return;
  }
  if (t.id === 'tpl-q' || t.id === 'tpl-q2') {
    setTemplateFilter(t.value);
    if (S) {
      renderTemplates(S);
      renderPop(S);
    }
    return;
  }
  if (t.dataset?.tv !== undefined) {
    fillInput(t);
    return;
  }
  if (t.id === 'te-body') {
    editLive();
    return;
  }
  if (t.id === 'cb-input' && /^\/(t|template)\s$/i.test(t.value)) {
    // "/t " opens the template picker
    t.value = '';
    document.querySelector<HTMLElement>('[data-tpl-pick]')?.click();
    return;
  }
  if (t.id !== 'code-q') return;
  clearTimeout(qTimer);
  qTimer = setTimeout(() => {
    ui.q = t.value;
    saveUi();
    if (S) renderCode(S);
  }, 120);
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLElement;
  if ((t as HTMLInputElement).dataset?.svcPick !== undefined) {
    servicePick(Number((t as HTMLInputElement).dataset.svcPick), (t as HTMLInputElement).checked);
    return;
  }
  if ((t as HTMLSelectElement).dataset?.tv !== undefined) {
    fillPreview();
    return;
  }
  if ((t as HTMLInputElement).name === 'te-scope') {
    for (const o of document.querySelectorAll<HTMLElement>('.tpl-scope-pick .cn-opt')) o.classList.toggle('rec', !!o.querySelector<HTMLInputElement>('input:checked'));
    return;
  }
  if (t.id === 'git-view') {
    touchGit((t as HTMLSelectElement).value);
    render();
    return;
  }
  if (t.id === 'cb-mode') {
    ui.cbMode = (t as HTMLSelectElement).value as typeof ui.cbMode;
    saveUi();
  }
});

document.addEventListener('keydown', (e) => {
  const input = document.getElementById('cb-input') as HTMLInputElement | null;
  const typing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLSelectElement || document.activeElement instanceof HTMLTextAreaElement;
  if (e.key === 'Escape') {
    toggleHelp(false);
    document.getElementById('npop')?.classList.add('hidden');
    closePop();
    if (focusedWidget() && !typing) setFocus(null);
    else if (isEditing()) toggleEdit(false);
    else if (isPreview() && !typing) {
      setPreview(false);
      render();
    }
    (document.activeElement as HTMLElement | null)?.blur();
  } else if (!typing && e.key === '/' && input) {
    e.preventDefault();
    input.focus();
  } else if (!typing && e.key === '?') {
    toggleHelp();
  } else if (!typing && (e.key === 'b' || e.key === 'B') && MODE === 'full' && !S?.breakTime) {
    document.querySelector<HTMLElement>('[data-brk-open]')?.click();
  } else if (!typing && (e.key === 'w' || e.key === 'W') && MODE === 'full' && !S?.breakTime && S?.hasWorkspace) {
    post({ type: 'work', op: S.work ? 'stop' : 'start' });
  }
});

// ─────────────────────────────────────────── timers
// Everything periodic lives here so it can stop while the panel is hidden (the extension tells us)
// or the window is in the background, and resume with one fresh draw when we are visible again.
let timers: ReturnType<typeof setInterval>[] = [];
let visible = true;
function startTimers() {
  if (timers.length) return;
  timers = [
    setInterval(tickAgo, 30000), // relative times, in place
    setInterval(() => render(), 60000), // time-based highlights (fresh / recent) and anything missed
    setInterval(tickClocks, 1000),
    setInterval(tickWork, 1000), // work session: time worked and the countdown to the automatic break
    // the Git card view and the usage tile rotate on their own timers (see tickRotation)
    setInterval(() => {
      if (tickRotation(S)) scheduleRender(true);
    }, 1000),
  ];
}
function stopTimers() {
  timers.forEach(clearInterval);
  timers = [];
}
let panelVisible = true; // the extension reports the panel's tab state
function setVisible(panel: boolean) {
  panelVisible = panel;
  const now = panelVisible && !document.hidden;
  if (now === visible) return;
  visible = now;
  if (visible) {
    startTimers();
    tickAgo();
    scheduleRender(true);
  } else stopTimers();
}
document.addEventListener('visibilitychange', () => setVisible(panelVisible));
// the panel got narrower or wider: switch between the deck and the sessions board
let resizeTimer: ReturnType<typeof setTimeout> | undefined;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (MODE === 'full' && syncBoard()) render();
  }, 150);
});
startTimers();
// interacting with the Git card holds its current view
for (const ev of ['pointerdown', 'wheel', 'keydown'])
  document.addEventListener(ev, (e) => {
    if ((e.target as Element | null)?.closest?.('#d-git')) touchGit();
  }, { passive: true });
post({ type: 'ready' });
