import type { MissionState, WidgetState } from '../../src/shared/types';
import { WIDGET_TONE_CLASS, type WidgetData, type WidgetTone } from '../../src/shared/widgets';
import { agoEl, esc, invalidate, post, setHtml } from '../core';
import { setCustomWidgets, syncLayout } from '../layout';
import { expandBtn } from './deck';

/**
 * Custom widgets: cards drawn from validated JSON specs (see src/shared/widgets.ts). Each one is a normal
 * deck card (`cw-<id>`): movable, hideable, resizable and expandable like the built-ins. Everything that
 * reaches the DOM goes through esc(); the data was validated in the extension, this only draws it.
 */

const tone = (t?: WidgetTone) => (t ? WIDGET_TONE_CLASS[t] : '');
const ico = (name?: string, fallback = 'circle-filled') => `<i class="codicon codicon-${esc(name || fallback)}"></i>`;

/** ISO date-times are shown relative (in 2h / 3m ago); anything else is shown as text. */
function timeHtml(t?: string) {
  if (!t) return '';
  const ms = Date.parse(t);
  if (!/^\d{4}-\d{2}-\d{2}/.test(t) || Number.isNaN(ms)) return `<span class="time">${esc(t)}</span>`;
  if (ms > Date.now() + 60_000) return `<span class="time" title="${esc(new Date(ms).toLocaleString())}">${esc(inText(ms))}</span>`;
  return agoEl(t, 'time', ' ago');
}
function inText(ms: number) {
  const m = Math.round((ms - Date.now()) / 60000);
  if (m < 60) return `in ${m}m`;
  if (m < 1440) return `in ${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`;
  const d = new Date(ms);
  return d.toLocaleDateString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

function dataHtml(w: WidgetState, d: WidgetData): string {
  const empty = `<div class="empty sm">${esc(w.empty || 'Nothing to show')}</div>`;
  switch (d.kind) {
    case 'error':
      return `<div class="cw-note"><i class="codicon codicon-info"></i><span>${esc(d.message)}</span></div>`;
    case 'list':
      if (!d.items.length) return empty;
      return d.items
        .map((it) => {
          const open = it.url ? `data-url="${esc(it.url)}"` : it.file ? `data-file="${esc(it.file)}"` : '';
          return `<div class="mrow cw-item ${it.unread ? 'unread' : ''} ${open ? '' : 'static'}" ${open} title="${esc(it.subtitle ? `${it.title}\n${it.subtitle}` : it.title)}">
            ${it.icon ? `<span class="cw-ic">${ico(it.icon)}</span>` : it.unread ? '<span class="cw-dot"></span>' : ''}
            <span class="mtxt">${esc(it.title)}${it.subtitle ? `<small>${esc(it.subtitle)}</small>` : ''}</span>
            ${it.badge ? `<span class="spill ${tone(it.badge.tone) || 'mute'}">${esc(it.badge.text)}</span>` : ''}
            ${timeHtml(it.time)}
          </div>`;
        })
        .join('');
    case 'stats':
      if (!d.stats.length) return empty;
      return `<div class="cw-stats n${Math.min(4, d.stats.length)}">${d.stats
        .map((s) => `<div class="cw-stat ${tone(s.tone)}"><b>${esc(s.value)}</b><span>${esc(s.label)}</span>${s.delta ? `<small>${esc(s.delta)}</small>` : ''}</div>`)
        .join('')}</div>`;
    case 'table':
      if (!d.rows.length) return empty;
      return `<div class="cw-tablewrap"><table class="cw-table"><thead><tr>${d.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${d.rows
        .map((r) => `<tr>${d.columns.map((_, i) => `<td title="${esc(r[i] ?? '')}">${esc(r[i] ?? '')}</td>`).join('')}</tr>`)
        .join('')}</tbody></table></div>`;
    case 'progress':
      if (!d.bars.length) return empty;
      return d.bars
        .map((b) => {
          const pct = Math.max(0, Math.min(100, (b.value / (b.max || 100)) * 100));
          return `<div class="prow cw-bar ${tone(b.tone)}"><div class="prow-h"><span>${esc(b.label)}</span><b>${esc(fmtNum(b.value))}${b.max !== 100 || b.value > 100 ? ` / ${esc(fmtNum(b.max))}` : '%'}</b></div><span class="ubar"><i style="width:${pct.toFixed(1)}%"></i></span></div>`;
        })
        .join('');
    case 'links':
      if (!d.links.length) return empty;
      return `<div class="cw-links">${d.links.map((l) => `<a class="cw-link" data-url="${esc(l.url)}" title="${esc(l.url)}">${ico(l.icon, 'link')} ${esc(l.label)}</a>`).join('')}</div>`;
    case 'text':
      return d.text.trim() ? `<pre class="cw-text">${esc(d.text)}</pre>` : empty;
  }
  return empty;
}

const fmtNum = (n: unknown) => (typeof n !== 'number' || !Number.isFinite(n) ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(1));

function actionsHtml(w: WidgetState) {
  const a = w.actions ?? [];
  if (!a.length) return '';
  return `<div class="cw-acts">${a
    .map((x) => {
      const label = `${x.icon ? ico(x.icon) + ' ' : ''}${esc(x.label)}`;
      if ('url' in x) return `<a class="btn xs" data-url="${esc(x.url)}">${label}</a>`;
      if ('file' in x) return `<a class="btn xs" data-file="${esc(x.file)}">${label}</a>`;
      if ('copy' in x) return `<a class="btn xs" data-cw-copy="${esc(x.copy)}" title="Copy to clipboard">${label}</a>`;
      return `<a class="btn xs" data-cw-prompt="${esc(x.prompt)}" title="Start a Claude Code session with this prompt">${label}</a>`;
    })
    .join('')}</div>`;
}

const SOURCE_WORD: Record<string, string> = { command: 'command', http: 'https request', file: 'file', agent: 'Claude Code', static: 'file' };

function bodyHtml(w: WidgetState): string {
  const openBtn = `<a class="btn xs" data-cw-open="${esc(w.id)}"><i class="codicon codicon-go-to-file"></i> Open file</a>`;
  if (w.invalid)
    return `<div class="cw-err"><i class="codicon codicon-warning"></i><div><b>This widget's file isn't valid</b><p>${esc(w.invalid)}</p><small class="dim">${esc(w.file)}</small></div></div>
      <div class="cw-acts"><a class="btn xs primary" data-cw-fix="${esc(w.id)}"><i class="codicon codicon-sparkle"></i> Fix with agent</a>${openBtn}</div>`;
  if (w.needsTrust)
    return `<div class="cw-note"><i class="codicon codicon-shield"></i><span>This widget runs ${w.source === 'agent' ? 'Claude Code' : 'a command'}, which only happens in a trusted workspace.</span></div>
      <div class="cw-acts"><a class="btn xs" data-cmd="workbench.trust.manage" data-args="[]">Manage trust</a>${openBtn}</div>`;
  if (w.needsApproval) {
    const what =
      w.source === 'agent'
        ? `<p>Asks Claude Code (headless) every ${fmtEvery(w.every)} while the dashboard is open, using your Claude usage:</p><code class="cw-code">${esc(w.sourceLabel)}</code><p class="dim">It is told to work read-only and gets no Bash, edit or write tools.</p>`
        : `<p>Runs this command every ${fmtEvery(w.every)} in ${w.scope === 'project' ? 'the project folder' : '~/.agent36/widgets'}:</p><code class="cw-code">${esc(w.sourceLabel)}</code>`;
    return `<div class="cw-ask"><b>${esc(w.title)} wants to run ${w.source === 'agent' ? 'Claude Code' : 'a command'}</b>${what}
      <div class="cw-acts"><a class="btn xs primary" data-cw-approve="${esc(w.id)}"><i class="codicon codicon-check"></i> Allow</a>${openBtn}</div></div>`;
  }
  if (w.needsSecrets?.length)
    return `<div class="cw-ask"><b>Needs a secret: ${w.needsSecrets.map((n) => `<code>${esc(n)}</code>`).join(', ')}</b><p>Its value is kept in VS Code's SecretStorage, never in the file.</p>
      <div class="cw-acts">${w.needsSecrets.map((n) => `<a class="btn xs primary" data-cw-secret="${esc(n)}"><i class="codicon codicon-key"></i> Enter ${esc(n)}</a>`).join('')}${openBtn}</div></div>`;
  const parts: string[] = [];
  if (w.error) parts.push(`<div class="err cw-fail"><span><i class="codicon codicon-error"></i> ${esc(w.error)}</span><a class="lnk" data-cw-fix="${esc(w.id)}">Fix with agent</a></div>`);
  if (w.data) parts.push(dataHtml(w, w.data));
  else if (w.loading || !w.error) parts.push(`<div class="empty sm"><div class="scan"></div>${w.loading ? `Asking the ${SOURCE_WORD[w.source] ?? 'source'}…` : 'Waiting for the first run…'}</div>`);
  parts.push(actionsHtml(w));
  return parts.join('');
}

const fmtEvery = (s: number) => (s >= 3600 ? `${Math.round(s / 3600)} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);

function headHtml(w: WidgetState) {
  const bits: string[] = [];
  if (w.fetchedAt && !w.invalid) bits.push(`<span class="dim cw-when" title="last update · refreshes every ${fmtEvery(w.every)}">${w.loading ? '<i class="codicon codicon-sync codicon-modifier-spin"></i>' : agoEl(new Date(w.fetchedAt).toISOString(), 'dim')}</span>`);
  if (w.source !== 'static' && !w.invalid) bits.push(`<button class="btn xs icon" data-cw-refresh="${esc(w.id)}" title="Refresh now"><i class="codicon codicon-refresh"></i></button>`);
  bits.push(`<button class="btn xs icon" data-cw-open="${esc(w.id)}" title="${esc(`Open ${w.file}`)}"><i class="codicon codicon-go-to-file"></i></button>`);
  return bits.join('');
}

/** Make sure every custom widget has a card (and widgets that are gone lose theirs), then draw them. */
export function renderCustomWidgets(s: MissionState) {
  const list = s.widgets ?? [];
  const deck = document.querySelector('.deck3');
  if (!deck) return;
  const want = new Set(list.map((w) => `cw-${w.id}`));
  let changed = false;
  for (const el of deck.querySelectorAll<HTMLElement>('.card.cw')) {
    if (!want.has(el.id)) {
      el.remove();
      invalidate(`h-${el.id}`, `b-${el.id}`);
      changed = true;
    }
  }
  for (const w of list) {
    const id = `cw-${w.id}`;
    const el = document.getElementById(id);
    const title = `<span class="ico"><i class="codicon codicon-${esc(w.icon)}"></i></span><h2>${esc(w.title)}</h2>`;
    if (!el) {
      const sec = document.createElement('section');
      sec.className = `card dk cw ${w.invalid ? 'cw-invalid' : ''}`;
      sec.id = id;
      sec.innerHTML = `<div class="card-head"><span class="cw-title">${title}</span><div class="head-extra" id="h-${id}"></div>${expandBtn(id)}</div><div class="card-body" id="b-${id}"></div>`;
      const host = deck.querySelector(`.col${w.column}`) ?? deck.querySelector('.colL');
      host?.appendChild(sec);
      changed = true;
    } else {
      el.classList.toggle('cw-invalid', !!w.invalid);
      const t = el.querySelector<HTMLElement>('.cw-title');
      if (t && t.innerHTML !== title) t.innerHTML = title;
    }
    // one widget's data can never take the dashboard down: a draw error becomes that widget's error card
    try {
      setHtml(`h-${id}`, headHtml(w));
      setHtml(`b-${id}`, bodyHtml(w));
    } catch (e) {
      setHtml(`b-${id}`, `<div class="cw-err"><i class="codicon codicon-warning"></i><div><b>This widget couldn't be drawn</b><p>${esc(String((e as Error)?.message ?? e))}</p></div></div><div class="cw-acts"><a class="btn xs primary" data-cw-fix="${esc(w.id)}"><i class="codicon codicon-sparkle"></i> Fix with agent</a><a class="btn xs" data-cw-open="${esc(w.id)}">Open file</a></div>`);
    }
  }
  // register with the layout system (Customize layout, saved positions), then place the cards
  if (setCustomWidgets(list.map((w) => ({ id: `cw-${w.id}`, label: w.title, icon: w.icon, col: w.column }))) || changed) syncLayout(s.deckLayout, true);
}

// ───────── the "+ Add widget" popup
const EXAMPLES = ['my unread email', 'my next 5 meetings', 'open TODOs in this repo', 'outdated npm packages', 'open GitHub issues assigned to me', 'latest Sentry errors'];
let awScope: 'project' | 'user' = 'project';
let awAgent: 'claude' | 'copilot' = 'claude';

export const addWidgetHead = () => '<i class="codicon codicon-add"></i><b>Add a widget</b><span class="dim tiny-h">an agent writes it</span>';

export function addWidgetBody(s: MissionState) {
  const copilot = s.agents.tools.some((t) => t.id === 'github.copilot-chat' && t.installed);
  const claude = s.claudeInstalled;
  if (!claude && !copilot) awAgent = 'claude';
  const opt = (name: string, v: string, on: boolean, label: string, sub: string, off = false) =>
    `<label class="cn-opt aw-opt ${on ? 'on' : ''} ${off ? 'off' : ''}"><input type="radio" name="${name}" value="${v}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}/><span><b>${label}</b><small>${sub}</small></span></label>`;
  return `<form id="aw-form" autocomplete="off">
    <p class="cn-lead">Say what it should show. An agent writes a small JSON widget file (never extension code), the dashboard checks it against strict rules and shows it in its column.</p>
    <label class="sv-f"><span>What should it show?</span><input id="aw-q" placeholder="my unread email · next 5 meetings · open Sentry issues" maxlength="300" /></label>
    <div class="aw-ex">${EXAMPLES.map((e) => `<a class="chip" data-aw-ex="${esc(e)}">${esc(e)}</a>`).join('')}</div>
    <div class="tpl-scope-pick aw-pick">
      ${opt('aw-scope', 'project', awScope === 'project', 'This project', '.mission-control/widgets, shared with the repo')}
      ${opt('aw-scope', 'user', awScope === 'user', 'Every project', '~/.agent36/widgets, personal (email, calendar)')}
    </div>
    <div class="tpl-scope-pick aw-pick">
      ${opt('aw-agent', 'claude', awAgent === 'claude', 'Claude Code', claude ? 'opens a session beside the dashboard' : 'not installed', !claude)}
      ${opt('aw-agent', 'copilot', awAgent === 'copilot', 'Copilot', copilot ? 'opens Copilot Chat with the request' : 'not installed', !copilot)}
    </div>
    <p class="sv-note dim">Email, calendar and other claude.ai connectors work through Claude Code (an <b>agent</b> widget): it runs read-only on an interval while the dashboard is open and uses your Claude usage. You approve each such widget once.</p>
    <div class="cn-foot"><span class="dim tiny-h">Also: <code>Agent36: Add Custom Widget</code></span><button class="btn primary" type="submit" data-aw-go="1"><i class="codicon codicon-sparkle"></i> Ask the agent</button></div>
  </form>`;
}

export function fillExample(text: string) {
  const q = document.getElementById('aw-q') as HTMLInputElement | null;
  if (!q) return;
  q.value = text;
  q.focus();
}

/** Read the form and send the request. Returns false when there is nothing to send. */
export function submitAddWidget(): boolean {
  const q = (document.getElementById('aw-q') as HTMLInputElement | null)?.value.trim() ?? '';
  const scope = (document.querySelector('input[name="aw-scope"]:checked') as HTMLInputElement | null)?.value as 'project' | 'user' | undefined;
  const agent = (document.querySelector('input[name="aw-agent"]:checked') as HTMLInputElement | null)?.value as 'claude' | 'copilot' | undefined;
  if (scope) awScope = scope;
  if (agent) awAgent = agent;
  if (!q) {
    (document.getElementById('aw-q') as HTMLInputElement | null)?.focus();
    return false;
  }
  post({ type: 'widgets', op: 'add', ask: q, agent: awAgent, scope: awScope });
  return true;
}

export function focusAddWidget() {
  const q = document.getElementById('aw-q') as HTMLInputElement | null;
  q?.focus();
}
