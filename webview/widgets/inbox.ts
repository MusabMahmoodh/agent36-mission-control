import type { InboxItem, MissionState } from '../../src/shared/types';
import { MODE, ago, cmd, esc, setHtml, ui } from '../core';

const SRC_ICON: Record<string, string> = { ci: '⎇', deploy: '▲', agent: '⬡', review: '✓', code: '⌬' };
const FILTERS = ['all', 'unread', 'ci', 'deploy', 'agent', 'code'];

export function setupSteps(s: MissionState) {
  return [
    { done: s.git.connected, label: 'Connect GitHub or GitLab', cmd: 'agent36.connectGit', args: [] as unknown[] },
    { done: s.deploys.some((d) => d.connected && !d.error), label: 'Connect a deployment platform', cmd: 'agent36.connectDeploy', args: [] },
    { done: s.claudeInstalled, label: 'Install Claude Code', cmd: 'workbench.extensions.search', args: ['anthropic.claude-code'] },
    { done: s.agents.hooksInstalled, label: 'Enable live agent alerts', cmd: 'agent36.installClaudeHooks', args: [] },
    { done: s.agents.sessions.length > 0, label: 'Launch your first agent', cmd: 'agent36.newAgent', args: [] },
    { done: s.triedAgentMode, label: 'Try Agent Mode  (Ctrl+Alt+A)', cmd: 'agent36.toggleAgentMode', args: [] },
  ];
}

export function renderSetup(s: MissionState) {
  const steps = setupSteps(s);
  const done = steps.filter((x) => x.done).length;
  if (done === steps.length || ui.setupHidden) return '';
  return `<div class="setup">
    <div class="setup-h"><span>Get started</span><b>${done}/${steps.length}</b><span class="prog"><i style="width:${(done / steps.length) * 100}%"></i></span><a class="dim" data-cmd="agent36.openWalkthrough" data-args="[]">tour</a><a class="dim" data-setup-hide="1">hide</a></div>
    <ul>${steps
      .map((x) => `<li class="${x.done ? 'done' : ''}"><span class="chk">${x.done ? '✓' : ''}</span><span>${esc(x.label)}</span>${x.done ? '' : cmd('Set up', x.cmd, x.args, 'xs')}</li>`)
      .join('')}</ul>
  </div>`;
}

const primaryIdx = (i: InboxItem) => {
  const p = i.actions.findIndex((a) => a.primary);
  return p >= 0 ? p : i.actions.length ? 0 : -1;
};

export function noteHtml(i: InboxItem) {
  return `<div class="note ${i.severity} ${i.read ? 'read' : ''}">
    <span class="sev" title="${esc(i.source)}">${SRC_ICON[i.source] ?? '•'}</span>
    <div class="nbody" data-inbox-op="read" data-id="${esc(i.id)}">
      <div class="ntitle" ${primaryIdx(i) >= 0 ? `data-act="${esc(i.id)}" data-idx="${primaryIdx(i)}" title="${esc(i.actions[primaryIdx(i)].label)}"` : ''}>${esc(i.title)}</div>
      ${i.detail ? `<div class="ndetail" title="${esc(i.detail)}">${esc(i.detail)}</div>` : ''}
      ${i.actions.length ? `<div class="nacts">${i.actions.map((a, k) => `<button class="btn xs ${a.primary ? 'primary' : ''}" data-act="${esc(i.id)}" data-idx="${k}">${a.kind === 'fix' ? '✦ ' : ''}${esc(a.label)}</button>`).join('')}</div>` : ''}
    </div>
    <span class="time">${ago(i.ts)}</span>
    <a class="ndismiss" title="Dismiss" data-inbox-op="dismiss" data-id="${esc(i.id)}">×</a>
  </div>`;
}

function filtered(s: MissionState) {
  const f = ui.ifilter;
  return s.inbox.filter((i) => (f === 'unread' ? !i.read : f === 'all' ? true : f === 'ci' ? i.source === 'ci' || i.source === 'review' : i.source === f));
}

const filterChips = () => `<div class="filters">${FILTERS.map((x) => `<a class="flt ${ui.ifilter === x ? 'on' : ''}" data-ifilter="${x}">${x}</a>`).join('')}</div>`;
const EMPTY = 'All quiet. CI failures, deploy issues, agents that need you and codebase shifts land here — with one-click fixes.';

/** Inbox card on the dashboard. */
export function renderInbox(s: MissionState) {
  const compact = MODE === 'compact';
  const unread = s.inbox.filter((i) => !i.read).length;
  setHtml(
    'h-inbox',
    `<span class="count">${unread ? `<b class="unread">${unread}</b> unread` : 'all read'}</span>${
      compact ? '' : Date.now() < s.snoozedUntil ? `<a class="pill warn-pill" data-snooze="0" title="Resume pop-ups">snoozed ✕</a>` : `<a class="lnk xs-l" data-snooze="60" title="Mute pop-ups for an hour">snooze</a>`
    }${
      s.inbox.length ? `<a class="lnk xs-l" data-inbox-op="readAll">mark read</a><a class="lnk xs-l" data-inbox-op="clear">clear</a>` : ''
    }`,
  );
  const list = filtered(s);
  setHtml(
    'b-inbox',
    `${renderSetup(s)}
    ${!compact && s.inbox.length ? filterChips() : ''}
    ${(compact ? list.slice(0, 6) : list.slice(0, 60)).map(noteHtml).join('') || `<div class="empty sm">${s.inbox.length ? 'Nothing here for this filter.' : EMPTY}</div>`}`,
  );
}

/** Dropdown under the header bell (full dashboard). */
export function renderNotifPop(s: MissionState) {
  const unread = s.inbox.filter((i) => !i.read).length;
  const snoozed = Date.now() < s.snoozedUntil;
  setHtml(
    'npop-head',
    `<b>Notifications</b>${unread ? `<span class="nbub">${unread}</span>` : ''}
     <span class="npop-acts">
       ${snoozed ? `<a class="lnk xs-l" data-snooze="0" title="Resume pop-ups">snoozed ✕</a>` : `<a class="lnk xs-l" data-snooze="60" title="Mute pop-ups for an hour"><i class="codicon codicon-bell-slash"></i></a>`}
       ${s.inbox.length ? '<a class="lnk xs-l" data-inbox-op="readAll" title="Mark all read"><i class="codicon codicon-check-all"></i></a><a class="lnk xs-l" data-inbox-op="clear" title="Clear all"><i class="codicon codicon-clear-all"></i></a>' : ''}
       <a class="lnk xs-l" data-cmd="agent36.openNotifications" data-args="[]" title="Open the notification center"><i class="codicon codicon-link-external"></i></a>
     </span>`,
  );
  setHtml('npop-filters', s.inbox.length ? filterChips() : '');
  const list = filtered(s);
  setHtml('npop-list', list.slice(0, 40).map(noteHtml).join('') || `<div class="empty sm">${s.inbox.length ? 'Nothing here for this filter.' : EMPTY}</div>`);
}

/** Dedicated notification center (its own sidebar view). */
export function renderNotifCenter(s: MissionState) {
  const app = document.getElementById('app')!;
  if (!document.getElementById('nc-list')) {
    app.innerHTML = `<div class="nc">
      <div class="nc-head" id="nc-head"></div>
      <div id="nc-setup"></div>
      <div id="nc-filters"></div>
      <div class="nc-list" id="nc-list"></div>
      <div class="nc-foot" id="nc-foot"></div>
    </div>`;
  }
  const unread = s.inbox.filter((i) => !i.read).length;
  const snoozed = Date.now() < s.snoozedUntil;
  setHtml(
    'nc-head',
    `<div class="nc-title"><span class="nc-bell ${unread ? 'ring' : ''}">🔔</span><b>${unread}</b><span>unread</span></div>
     <div class="nc-actions">
       ${snoozed ? `<a class="pill warn-pill" data-snooze="0" title="Resume pop-ups">snoozed · ${new Date(s.snoozedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ✕</a>` : `<a class="lnk xs-l" data-snooze="60" title="Mute pop-ups for an hour">snooze 1h</a>`}
       ${s.inbox.length ? '<a class="lnk xs-l" data-inbox-op="readAll">mark read</a><a class="lnk xs-l" data-inbox-op="clear">clear</a>' : ''}
     </div>`,
  );
  setHtml('nc-setup', renderSetup(s));
  setHtml('nc-filters', s.inbox.length ? filterChips() : '');
  const list = filtered(s);
  const now = Date.now();
  const groups: [string, InboxItem[]][] = [
    ['New', list.filter((i) => !i.read)],
    ['Today', list.filter((i) => i.read && now - Date.parse(i.ts) < 24 * 3600_000)],
    ['Earlier', list.filter((i) => i.read && now - Date.parse(i.ts) >= 24 * 3600_000)],
  ];
  const html = groups
    .filter(([, items]) => items.length)
    .map(([name, items]) => `<div class="nc-group"><div class="sub-h">${name} <span class="dim">· ${items.length}</span></div>${items.slice(0, 80).map(noteHtml).join('')}</div>`)
    .join('');
  setHtml('nc-list', html || `<div class="empty">${s.inbox.length ? 'Nothing here for this filter.' : `<div class="nc-empty-orb"></div>${EMPTY}`}</div>`);
  setHtml('nc-foot', `<a class="btn xs" data-open-dash="1">⤢ Open Mission Control</a><span class="dim">${s.workspace}</span>`);
}
