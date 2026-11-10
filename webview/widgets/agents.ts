import type { AgentSession, MissionState, Worktree } from '../../src/shared/types';
import { MODE, ago, cmd, dot, esc, fileLink, setHtml, shortPath, ui } from '../core';

const STATUS_LABEL: Record<string, string> = { working: 'WORKING', waiting: 'NEEDS YOU', idle: 'IDLE', done: 'DONE' };
const KIND_ICON: Record<string, string> = { edit: '✎', read: '◎', search: '⌕', run: '›_', web: '◍', task: '◇', other: '·' };

function sessionCard(a: AgentSession, compact: boolean) {
  const open = !!ui.expanded[a.id];
  const ev = a.events.slice(0, compact ? 2 : open ? 12 : 4);
  const status = a.status === 'working' ? 'running' : a.status === 'waiting' ? 'pending' : a.status === 'idle' ? 'ok' : 'idle';
  return `<div class="agent ${a.status}">
    <div class="agent-top">
      ${dot(status, a.status)}
      <div class="agent-title" title="${esc(a.title)}">${esc(a.title)}</div>
      <span class="badge ${a.status}">${STATUS_LABEL[a.status]}</span>
      <span class="time">${ago(a.lastActivity)}</span>
    </div>
    ${a.statusNote && a.status === 'waiting' ? `<div class="agent-note">⚠ ${esc(a.statusNote)} ${cmd('Open', 'claude-vscode.editor.open', [a.id], 'xs')}</div>` : ''}
    ${!compact && a.lastPrompt ? `<div class="agent-prompt"><span>▸</span> ${esc(a.lastPrompt)}</div>` : ''}
    <ul class="events">${ev
      .map((e) => `<li class="ev ${e.kind}"><i>${KIND_ICON[e.kind]}</i><b>${esc(e.tool)}</b>${e.kind === 'edit' || e.kind === 'read' ? fileLink(e.target, shortPath(e.target, 48)) : `<span>${esc(e.target)}</span>`}<em>${ago(e.ts)}</em></li>`)
      .join('')}</ul>
    ${
      !compact
        ? `<div class="agent-foot">
      <span class="meta">${a.branch ? `⎇ ${esc(a.branch)}` : ''}${a.model ? ` · ${esc(a.model.replace(/^claude-/, ''))}` : ''} · ${a.toolCount} actions${a.live ? ' · <b class="live-tag">LIVE</b>' : ''}</span>
      ${a.filesTouched.length ? `<span class="chips">${a.filesTouched.slice(-4).map((f) => fileLink(f, f.split('/').pop())).join('')}${a.filesTouched.length > 4 ? `<span class="chip more">+${a.filesTouched.length - 4}</span>` : ''}</span>` : ''}
      ${a.filesTouched.length ? `<a class="toggle" data-review="${esc(JSON.stringify(a.filesTouched))}" data-title="${esc(a.title)}">review ↗</a>` : ''}
      <a class="toggle" data-expand="${esc(a.id)}">${open ? 'less' : 'more'}</a>
    </div>`
        : ''
    }
  </div>`;
}

/** Worktrees drawn as a branch tree hanging off the main checkout. */
function worktreeTree(list: Worktree[], total: number) {
  const main = list.find((w) => w.isMain) ?? list[0];
  const rest = list.filter((w) => w !== main);
  const stat = (w: Worktree) =>
    w.files ? `<span class="right"><span class="add">+${w.added}</span> <span class="del">−${w.removed}</span> · ${w.files} files</span>` : '<span class="right dim">clean</span>';
  return `<div class="sub-h">Worktrees <span class="dim">· ${list.length} most active of ${total}</span></div>
    <div class="wt-tree">
      <div class="wt main"><span class="wt-node">◆</span><span class="mono">${esc(main.branch)}</span><span class="dim">${esc(main.name)}</span>${stat(main)}</div>
      ${rest
        .map(
          (w, i) => `<div class="wt ${w.files ? 'dirty' : ''}"><span class="wt-branch">${i === rest.length - 1 ? '└─' : '├─'}</span><span class="wt-node">◇</span><span class="mono" title="${esc(w.path)}">${esc(w.branch)}</span><span class="dim">${esc(w.name)}</span>${stat(w)}</div>`,
        )
        .join('')}
    </div>`;
}

export function renderAgents(s: MissionState) {
  const A = s.agents;
  const compact = MODE === 'compact';
  const recent = A.sessions.filter((x) => x.status !== 'done' || Date.now() - Date.parse(x.lastActivity) < 24 * 3600_000);
  const shown = compact ? recent.slice(0, 4) : recent.slice(0, 8);
  const tools = A.tools
    .map(
      (t) => `<div class="tool ${t.installed ? '' : 'missing'}"><span class="tool-name">${esc(t.name)}</span>${t.actions
        .slice(0, compact ? 1 : 4)
        .map((a) => cmd(esc(a.label), a.command, a.args ?? [], 'xs'))
        .join('')}</div>`,
    )
    .join('');
  const terms = A.terminals.length
    ? `<div class="sub-h">Agent terminals</div><div class="chips">${A.terminals.map((t) => `<a class="chip term" data-term="${esc(t)}">›_ ${esc(t)}</a>`).join('')}</div>`
    : '';
  const wts = A.worktrees.length > 1 ? worktreeTree(A.worktrees, A.worktreeTotal) : '';
  const hookHint =
    !A.hooksInstalled && !compact ? `<div class="hint">Live “needs you” alerts: ${cmd('Install Claude Code hooks', 'agent36.installClaudeHooks', [], 'xs')}</div>` : '';
  setHtml('h-agents', `<span class="count">${recent.filter((x) => x.status === 'working').length} active</span>`);
  setHtml(
    'b-agents',
    `<div class="tools">${tools}</div>
     ${shown.length ? `<div class="agents">${shown.map((a) => sessionCard(a, compact)).join('')}</div>` : `<div class="empty">No agent sessions in this workspace yet.<br>${cmd('＋ Launch an agent', 'agent36.newAgent', [], 'primary')}</div>`}
     ${compact ? '' : terms + wts + hookHint}`,
  );
}
