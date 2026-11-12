import type { MissionState, WidgetState } from '../../src/shared/types';
import { embedUrl, slugId, WIDGET_TONE_CLASS, type WidgetData, type WidgetKind, type WidgetTone } from '../../src/shared/widgets';
import { agoEl, esc, invalidate, post, saveUi, setHtml, ui } from '../core';
import { setCustomWidgets, syncLayout } from '../layout';
import { expandBtn } from './deck';

/**
 * Custom widgets: cards drawn from validated JSON specs (see src/shared/widgets.ts). Each one is a normal
 * deck card (`cw-<id>`): movable, hideable, resizable and expandable like the built-ins. Everything that
 * reaches the DOM goes through esc(); the data was validated in the extension, this only draws it.
 *
 * Also the "Add a widget" wizard: kind → details → where/who. Browser apps are written directly (no agent);
 * tool data and custom apps go to an agent with what the wizard already asked.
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

/** A browser app: a sandboxed frame; tabs when the spec lists pages. The markup stays identical between draws so the page never reloads by accident. */
function browserHtml(w: WidgetState, d: Extract<WidgetData, { kind: 'browser' }>) {
  const pages = d.pages.length ? d.pages : [{ label: '', url: d.url }];
  const sel = Math.min(ui.cwPage?.[w.id] ?? 0, pages.length - 1);
  const url = pages[sel]?.url ?? d.url;
  const tabs =
    pages.length > 1
      ? `<div class="cw-tabs">${pages.map((p, i) => `<a class="cw-tab ${i === sel ? 'on' : ''}" data-cw-page="${esc(w.id)}" data-i="${i}" title="${esc(p.url)}">${esc(p.label || `Page ${i + 1}`)}</a>`).join('')}</div>`
      : '';
  return `${tabs}<div class="cw-frame"><iframe id="cwf-${esc(w.id)}" src="${esc(url)}" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation allow-modals" allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write" referrerpolicy="strict-origin-when-cross-origin" loading="lazy" title="${esc(w.title)}"></iframe></div>`;
}

function dataHtml(w: WidgetState, d: WidgetData): string {
  const empty = `<div class="empty sm">${esc(w.empty || 'Nothing to show')}</div>`;
  switch (d.kind) {
    case 'error':
      return `<div class="cw-note"><i class="codicon codicon-info"></i><span>${esc(d.message)}</span></div>${
        w.view === 'browser' && w.sourceLabel ? `<div class="cw-acts"><a class="btn xs" data-url="${esc(w.sourceLabel)}"><i class="codicon codicon-link-external"></i> Open in browser</a></div>` : ''
      }`;
    case 'browser':
      return browserHtml(w, d);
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
          const max = typeof b.max === 'number' && b.max > 0 ? b.max : 100;
          const pct = Math.max(0, Math.min(100, (b.value / max) * 100));
          return `<div class="prow cw-bar ${tone(b.tone)}"><div class="prow-h"><span>${esc(b.label)}</span><b>${esc(fmtNum(b.value))}${max !== 100 || b.value > 100 ? ` / ${esc(fmtNum(max))}` : '%'}</b></div><span class="ubar"><i style="width:${pct.toFixed(1)}%"></i></span></div>`;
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

const SOURCE_WORD: Record<string, string> = { command: 'command', http: 'https request', file: 'file', agent: 'Claude Code', static: 'file', browser: 'site' };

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
  else if (w.loading || !w.error) parts.push(`<div class="empty sm"><div class="scan"></div>${w.loading ? `${w.view === 'browser' ? 'Checking the' : 'Asking the'} ${SOURCE_WORD[w.source] ?? 'source'}…` : 'Waiting for the first run…'}</div>`);
  if (w.data?.kind !== 'browser' || w.actions?.length) parts.push(actionsHtml(w));
  return parts.join('');
}

const fmtEvery = (s: number) => (s >= 3600 ? `${Math.round(s / 3600)} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`);

function headHtml(w: WidgetState) {
  const bits: string[] = [];
  if (w.view === 'browser') {
    if (w.data?.kind === 'browser') bits.push(`<button class="btn xs icon" data-cw-reload="${esc(w.id)}" title="Reload the page"><i class="codicon codicon-refresh"></i></button>`);
    if (w.sourceLabel) bits.push(`<button class="btn xs icon" data-url="${esc(w.sourceLabel)}" title="Open in your browser"><i class="codicon codicon-link-external"></i></button>`);
  } else {
    if (w.fetchedAt && !w.invalid) bits.push(`<span class="dim cw-when" title="last update · refreshes every ${fmtEvery(w.every)}">${w.loading ? '<i class="codicon codicon-sync codicon-modifier-spin"></i>' : agoEl(new Date(w.fetchedAt).toISOString(), 'dim')}</span>`);
    if (w.source !== 'static' && !w.invalid) bits.push(`<button class="btn xs icon" data-cw-refresh="${esc(w.id)}" title="Refresh now"><i class="codicon codicon-refresh"></i></button>`);
  }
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
    const cls = `card dk cw ${w.invalid ? 'cw-invalid' : ''} cw-view-${w.view}`;
    if (!el) {
      const sec = document.createElement('section');
      sec.className = cls;
      sec.id = id;
      sec.innerHTML = `<div class="card-head"><span class="cw-title">${title}</span><div class="head-extra" id="h-${id}"></div>${expandBtn(id)}</div><div class="card-body" id="b-${id}"></div>`;
      const host = deck.querySelector(`.col${w.column}`) ?? deck.querySelector('.colL');
      host?.appendChild(sec);
      changed = true;
    } else {
      if (el.className !== cls) el.className = cls;
      const t = el.querySelector<HTMLElement>('.cw-title');
      if (t && t.innerHTML !== title) t.innerHTML = title;
    }
    if (w.data?.kind === 'browser' && w.data.height) {
      const body = document.getElementById(`b-${id}`);
      if (body && !body.style.height) body.style.setProperty('--cw-h', `${w.data.height}px`);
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

/** Reload a browser app's frame (same URL). */
export function reloadFrame(id: string) {
  const f = document.getElementById(`cwf-${id}`) as HTMLIFrameElement | null;
  if (f) f.src = f.src;
}

/** Switch a browser app to another of its pages; the markup changes, so the frame loads the new URL. */
export function pickPage(id: string, i: number, s: MissionState) {
  (ui.cwPage ??= {})[id] = i;
  saveUi();
  invalidate(`b-cw-${id}`);
  renderCustomWidgets(s);
}

// ───────────────────────── the "Add a widget" wizard
type Step = 'kind' | 'details' | 'who';
interface Wizard {
  step: Step;
  kind?: WidgetKind;
  // browser app
  title: string;
  url: string;
  pages: string;
  height: string;
  column: 'L' | 'C' | 'R';
  // tool data / custom
  ask: string;
  toolSource: 'auto' | 'api' | 'cli' | 'connector';
  apiUrl: string;
  command: string;
  every: string;
  view: string;
  interview: boolean;
  needs: string[];
  // who / where
  scope: 'project' | 'user';
  agent: 'claude' | 'copilot';
  error?: string;
}
const fresh = (): Wizard => ({ step: 'kind', title: '', url: '', pages: '', height: '340', column: 'R', ask: '', toolSource: 'auto', apiUrl: '', command: '', every: '300', view: 'auto', interview: true, needs: [], scope: aw?.scope ?? 'project', agent: aw?.agent ?? 'claude' });
let aw: Wizard | undefined;

const KINDS: { id: WidgetKind; icon: string; title: string; sub: string; ex: string[] }[] = [
  { id: 'browser', icon: 'browser', title: 'Browser app', sub: 'A website inside the dashboard: YouTube, docs, a status page, your app. Added instantly, no agent.', ex: ['YouTube playlist', 'Notion page', 'Grafana board', 'Figma file'] },
  { id: 'tool', icon: 'graph', title: 'Tool data', sub: 'Numbers or lists from an API, a CLI or a script: issues, builds, packages, errors. An agent wires it up.', ex: ['open GitHub issues', 'outdated npm packages', 'latest Sentry errors', 'CI matrix'] },
  { id: 'custom', icon: 'sparkle', title: 'Custom app', sub: 'Anything else, including email and calendar. The agent interviews you first, then builds it.', ex: ['my unread email', 'next 5 meetings', 'standup notes', 'team on-call'] },
];

export function startAddWidget(kind?: WidgetKind) {
  aw = fresh();
  if (kind) {
    aw.kind = kind;
    aw.step = 'details';
  }
}

const dots = () => {
  const order: Step[] = ['kind', 'details', 'who'];
  const at = order.indexOf(aw?.step ?? 'kind');
  const n = aw?.kind === 'browser' ? 2 : 3;
  return `<span class="cn-dots">${order.slice(0, n).map((_, i) => `<i class="${i < at ? 'done' : i === at ? 'on' : ''}"></i>`).join('')}</span>`;
};

export const addWidgetHead = () => `<i class="codicon codicon-add"></i><b>Add a widget</b>${dots()}`;

const field = (id: string, label: string, value: string, hint = '', ph = '', type = 'text') =>
  `<label class="sv-f"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input id="${id}" type="${type}" value="${esc(value)}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false" /></label>`;
const opt = (name: string, v: string, on: boolean, label: string, sub: string, off = false) =>
  `<label class="cn-opt aw-opt ${on ? 'on' : ''} ${off ? 'off' : ''}"><input type="radio" name="${name}" value="${v}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}/><span><b>${label}</b><small>${sub}</small></span></label>`;
const back = '<a class="lnk" data-aw="back"><i class="codicon codicon-arrow-left"></i> Back</a>';

export function addWidgetBody(s: MissionState) {
  aw ??= fresh();
  const w = aw;
  if (w.step === 'kind')
    return `<p class="cn-lead">What kind of widget? It becomes a small JSON file the dashboard draws; the extension checks it against strict rules, so it can't break anything.</p>
      <div class="aw-kinds">${KINDS.map(
        (k) => `<a class="cn-opt aw-kind" data-aw="kind" data-v="${k.id}"><i class="codicon codicon-${k.icon}"></i><span><b>${k.title}</b><small>${k.sub}</small><em>${k.ex.map((e) => esc(e)).join(' · ')}</em></span><i class="codicon codicon-chevron-right"></i></a>`,
      ).join('')}</div>
      <p class="sv-note dim">Project widgets live in <code>.mission-control/widgets</code>, personal ones in <code>~/.agent36/widgets</code>. Also: <code>Agent36: Add Custom Widget</code>.</p>`;
  if (w.step === 'details' && w.kind === 'browser') {
    const e = embedUrl(w.url);
    return `<form id="aw-form" autocomplete="off">
      <p class="cn-lead">The page is shown inside the card, sandboxed. It must allow embedding: YouTube links are turned into embed URLs for you; sites that refuse frames (most login pages) are reported in the card.</p>
      ${field('aw-title', 'Title', w.title, '', 'Focus music')}
      ${field('aw-url', 'Page URL', w.url, 'https only', 'https://www.youtube.com/watch?v=…  or any https page', 'url')}
      <div class="aw-note dim" id="aw-url-note">${esc(e.note ?? (w.url ? '' : 'Tip: a YouTube video or playlist link works; youtube.com\'s home page does not.'))}</div>
      <label class="sv-f"><span>More pages<small>optional tabs, one per line: Label | https://…</small></span><textarea id="aw-pages" rows="2" spellcheck="false" placeholder="Piano | https://www.youtube.com/embed/videoseries?list=…">${esc(w.pages)}</textarea></label>
      <div class="sv-row">
        <label class="sv-f"><span>Height</span><select id="aw-height">${[['240', 'Small (240 px)'], ['340', 'Medium (340 px)'], ['480', 'Large (480 px)'], ['640', 'Tall (640 px)']].map(([v, l]) => `<option value="${v}" ${w.height === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="sv-f"><span>Column</span><select id="aw-col">${[['L', 'Left'], ['C', 'Centre'], ['R', 'Right']].map(([v, l]) => `<option value="${v}" ${w.column === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <div class="tpl-scope-pick aw-pick">
        ${opt('aw-scope', 'project', w.scope === 'project', 'This project', '.mission-control/widgets, shared with the repo')}
        ${opt('aw-scope', 'user', w.scope === 'user', 'Every project', '~/.agent36/widgets, personal')}
      </div>
      ${w.error ? `<div class="err" id="aw-err">${esc(w.error)}</div>` : ''}
      <div class="cn-foot">${back}<span class="aw-foot-r"><a class="lnk" data-aw="agent" title="Hand it to Claude Code or Copilot instead">Let an agent do it</a><button class="btn primary" type="submit" data-aw="go"><i class="codicon codicon-add"></i> Add widget</button></span></div>
    </form>`;
  }
  if (w.step === 'details' && w.kind === 'tool')
    return `<form id="aw-form" autocomplete="off">
      <p class="cn-lead">An agent writes the widget and, if needed, a small script. The more you say here, the fewer questions it asks.</p>
      <label class="sv-f"><span>What should it show?</span><input id="aw-ask" value="${esc(w.ask)}" placeholder="open GitHub issues assigned to me, newest first" maxlength="300" autocomplete="off" /></label>
      <div class="aw-ex">${KINDS[1].ex.map((e) => `<a class="chip" data-aw-ex="${esc(e)}">${esc(e)}</a>`).join('')}</div>
      <div class="sv-sec"><b><i class="codicon codicon-plug"></i> Where does the data come from?</b></div>
      <div class="tpl-scope-pick aw-pick aw-pick-4">
        ${opt('aw-src', 'auto', w.toolSource === 'auto', 'Agent decides', 'from your description')}
        ${opt('aw-src', 'api', w.toolSource === 'api', 'An API', 'https JSON, secrets by name')}
        ${opt('aw-src', 'cli', w.toolSource === 'cli', 'A CLI or script', 'runs in the repo with .env')}
        ${opt('aw-src', 'connector', w.toolSource === 'connector', 'A claude.ai connector', 'Gmail, Calendar, Drive… via Claude')}
      </div>
      ${field('aw-api', 'API URL (if you know it)', w.apiUrl, 'https://… · leave empty to let the agent find it', 'https://api.github.com/…', 'url')}
      ${field('aw-cmd', 'Command (if you know it)', w.command, 'e.g. gh issue list --json title,url · npm outdated --json', '')}
      <div class="sv-row">
        <label class="sv-f"><span>Refresh</span><select id="aw-every">${[['60', 'Every minute'], ['300', 'Every 5 min'], ['900', 'Every 15 min'], ['3600', 'Hourly']].map(([v, l]) => `<option value="${v}" ${w.every === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="sv-f"><span>Show as</span><select id="aw-view">${[['auto', 'Agent decides'], ['list', 'List'], ['stats', 'Stats'], ['table', 'Table'], ['progress', 'Progress bars'], ['links', 'Links'], ['text', 'Text']].map(([v, l]) => `<option value="${v}" ${w.view === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      ${w.error ? `<div class="err" id="aw-err">${esc(w.error)}</div>` : ''}
      <div class="cn-foot">${back}<button class="btn primary" type="submit" data-aw="next">Next <i class="codicon codicon-arrow-right"></i></button></div>
    </form>`;
  if (w.step === 'details')
    return `<form id="aw-form" autocomplete="off">
      <p class="cn-lead">Describe it in your own words. The agent asks you a few questions first (what to show, where the data lives, how it should look, how fresh, what a click does), agrees a short plan, then builds it.</p>
      <label class="sv-f"><span>What do you want?</span><textarea id="aw-ask" rows="3" placeholder="A card with my unread email: sender, subject, how long ago; clicking opens the message. Only the inbox, not promotions." maxlength="500">${esc(w.ask)}</textarea></label>
      <div class="aw-ex">${KINDS[2].ex.map((e) => `<a class="chip" data-aw-ex="${esc(e)}">${esc(e)}</a>`).join('')}</div>
      <div class="sv-sec"><b><i class="codicon codicon-checklist"></i> It may need</b> <small class="dim">tick what you know</small></div>
      <div class="aw-checks">${[
        ['connectors', 'Email, calendar or another claude.ai connector (through Claude Code)'],
        ['repo', 'Files or git history in this repo'],
        ['api', 'A web API or a CLI tool'],
        ['site', 'A website shown inside the card'],
      ].map(([v, l]) => `<label class="aw-check"><input type="checkbox" name="aw-need" value="${v}" ${w.needs.includes(v) ? 'checked' : ''}/> ${l}</label>`).join('')}</div>
      <label class="aw-check aw-interview"><input type="checkbox" id="aw-interview" ${w.interview ? 'checked' : ''}/> Ask me questions before building <small class="dim">(recommended; untick to build straight away)</small></label>
      ${w.error ? `<div class="err" id="aw-err">${esc(w.error)}</div>` : ''}
      <div class="cn-foot">${back}<button class="btn primary" type="submit" data-aw="next">Next <i class="codicon codicon-arrow-right"></i></button></div>
    </form>`;
  // who / where
  const copilot = s.agents.tools.some((t) => t.id === 'github.copilot-chat' && t.installed);
  const claude = s.claudeInstalled;
  if (w.agent === 'copilot' && !copilot) w.agent = 'claude';
  const summary =
    w.kind === 'browser'
      ? `${esc(w.title || 'Browser app')} · ${esc(w.url)}`
      : `${esc(w.ask)}${w.kind === 'tool' ? ` · ${{ auto: 'source: agent decides', api: `API${w.apiUrl ? `: ${w.apiUrl}` : ''}`, cli: `CLI${w.command ? `: ${w.command}` : ''}`, connector: 'a claude.ai connector' }[w.toolSource]} · every ${fmtEvery(Number(w.every))}` : w.interview ? ' · the agent asks first' : ''}`;
  return `<form id="aw-form" autocomplete="off">
      <div class="aw-sum"><b>${KINDS.find((k) => k.id === w.kind)?.title ?? 'Widget'}</b><span>${summary}</span></div>
      <div class="tpl-scope-pick aw-pick">
        ${opt('aw-scope', 'project', w.scope === 'project', 'This project', '.mission-control/widgets, shared with the repo')}
        ${opt('aw-scope', 'user', w.scope === 'user', 'Every project', '~/.agent36/widgets, personal (email, calendar)')}
      </div>
      <div class="tpl-scope-pick aw-pick">
        ${opt('aw-agent', 'claude', w.agent === 'claude', 'Claude Code', claude ? 'opens a session beside the dashboard' : 'not installed', !claude)}
        ${opt('aw-agent', 'copilot', w.agent === 'copilot', 'Copilot', copilot ? 'opens Copilot Chat with the request' : 'not installed', !copilot)}
      </div>
      <p class="sv-note dim">${w.toolSource === 'connector' || w.needs.includes('connectors') ? 'Connector data (email, calendar…) runs through Claude Code on an interval while the dashboard is open and uses your Claude usage; you approve that widget once. ' : ''}The agent gets the full authoring guide with your answers and validates the file before it finishes.</p>
      <div class="cn-foot">${back}<button class="btn primary" type="submit" data-aw="go"><i class="codicon codicon-sparkle"></i> Ask the agent</button></div>
    </form>`;
}

const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null)?.value ?? '').trim();
const radio = (name: string) => (document.querySelector(`input[name="${name}"]:checked`) as HTMLInputElement | null)?.value;

/** Read whatever inputs the current step shows into the wizard state (before the markup changes). */
function collect() {
  if (!aw) return;
  if (document.getElementById('aw-title')) aw.title = val('aw-title');
  if (document.getElementById('aw-url')) aw.url = val('aw-url');
  if (document.getElementById('aw-pages')) aw.pages = val('aw-pages');
  if (document.getElementById('aw-height')) aw.height = val('aw-height');
  if (document.getElementById('aw-col')) aw.column = (val('aw-col') as 'L' | 'C' | 'R') || 'R';
  if (document.getElementById('aw-ask')) aw.ask = val('aw-ask');
  if (document.getElementById('aw-api')) aw.apiUrl = val('aw-api');
  if (document.getElementById('aw-cmd')) aw.command = val('aw-cmd');
  if (document.getElementById('aw-every')) aw.every = val('aw-every');
  if (document.getElementById('aw-view')) aw.view = val('aw-view');
  const src = radio('aw-src');
  if (src) aw.toolSource = src as Wizard['toolSource'];
  const scope = radio('aw-scope');
  if (scope) aw.scope = scope as 'project' | 'user';
  const agent = radio('aw-agent');
  if (agent) aw.agent = agent as 'claude' | 'copilot';
  const iv = document.getElementById('aw-interview') as HTMLInputElement | null;
  if (iv) aw.interview = iv.checked;
  const needs = [...document.querySelectorAll<HTMLInputElement>('input[name="aw-need"]:checked')].map((x) => x.value);
  if (document.querySelector('input[name="aw-need"]')) aw.needs = needs;
}

/** Live hint under the URL field (no re-render, the caret stays). */
export function urlInput(t: HTMLInputElement) {
  const n = document.getElementById('aw-url-note');
  if (!n) return;
  const e = embedUrl(t.value.trim());
  n.textContent = e.note ?? (e.changed ? '' : t.value.trim() && !/^https:\/\//i.test(t.value.trim()) ? 'The URL must start with https://' : '');
}

/** Fill the active text field from an example chip. */
export function fillExample(text: string) {
  const q = (document.getElementById('aw-ask') ?? document.getElementById('aw-title')) as HTMLInputElement | null;
  if (!q) return;
  q.value = text;
  q.focus();
}

/**
 * A wizard click or submit. Returns 'render' when the popup must be redrawn, 'close' when it is done,
 * or '' when nothing changed.
 */
export function wizardAct(action: string, value?: string): 'render' | 'close' | '' {
  aw ??= fresh();
  const w = aw;
  collect();
  w.error = undefined;
  switch (action) {
    case 'kind':
      w.kind = value as WidgetKind;
      w.step = 'details';
      return 'render';
    case 'back':
      w.step = w.step === 'who' ? 'details' : 'kind';
      return 'render';
    case 'agent':
      // browser app handed to an agent instead of written here
      w.step = 'who';
      return 'render';
    case 'next':
      if (!w.ask) {
        w.error = 'Say what it should show.';
        return 'render';
      }
      if (w.apiUrl && !/^https:\/\//i.test(w.apiUrl)) {
        w.error = 'The API URL must start with https://';
        return 'render';
      }
      w.step = 'who';
      return 'render';
    case 'go':
      return finish() ? 'close' : 'render';
  }
  return '';
}

function finish(): boolean {
  const w = aw!;
  if (w.kind === 'browser' && w.step === 'details') {
    const e = embedUrl(w.url);
    if (!/^https:\/\//i.test(e.url)) {
      w.error = 'The page URL must start with https://';
      return false;
    }
    const title = (w.title || hostTitle(e.url)).slice(0, 60);
    const pages = w.pages
      .split('\n')
      .map((l) => l.split('|').map((x) => x.trim()))
      .filter(([l, u]) => l && u)
      .map(([label, u]) => ({ label: label.slice(0, 40), url: embedUrl(u).url }));
    if (pages.length && !pages.some((p) => p.url === e.url)) pages.unshift({ label: title.slice(0, 40), url: e.url });
    const yt = /youtube\.com\/embed/.test(e.url);
    const spec: Record<string, unknown> = {
      $schema: 'agent36-widget/v1',
      id: slugId(title),
      title,
      icon: yt ? 'play' : 'browser',
      column: w.column,
      view: 'browser',
      source: { type: 'browser', url: e.url, ...(pages.length > 1 ? { pages } : {}), height: Number(w.height) || 340 },
      actions: [{ label: 'Open in browser', icon: 'link-external', url: w.url.trim() }],
    };
    post({ type: 'widgets', op: 'create', spec, scope: w.scope });
    return true;
  }
  // everything else goes to an agent with what we already know
  const ask = w.kind === 'browser' ? `${w.title ? `${w.title}: ` : ''}${w.url || 'a website inside the dashboard'}` : w.ask;
  if (!ask) {
    w.error = 'Say what it should show.';
    return false;
  }
  const details: Record<string, string> =
    w.kind === 'browser'
      ? { title: w.title, url: w.url, 'more pages': w.pages.replace(/\n/g, '; '), height: `${w.height}px`, column: w.column }
      : w.kind === 'tool'
        ? { 'data source': { auto: 'you decide', api: 'an https API', cli: 'a CLI or script', connector: 'a claude.ai connector through Claude (agent source)' }[w.toolSource], 'API URL': w.apiUrl, command: w.command, refresh: `every ${w.every} s`, view: w.view === 'auto' ? 'you decide' : w.view }
        : { 'may need': w.needs.join(', '), interview: w.interview ? 'yes' : 'no' };
  post({ type: 'widgets', op: 'add', ask, agent: w.agent, scope: w.scope, kind: w.kind ?? 'custom', details });
  return true;
}

function hostTitle(url: string) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    if (/youtube/.test(h)) return 'YouTube';
    return h.split('.')[0].replace(/^\w/, (c) => c.toUpperCase());
  } catch {
    return 'Browser app';
  }
}

/** Enter in the form = the primary button of the step. */
export function submitAddWidget(): boolean {
  const step = aw?.step ?? 'kind';
  const action = step === 'details' && aw?.kind !== 'browser' ? 'next' : 'go';
  return wizardAct(action) === 'close';
}

export function focusAddWidget() {
  (document.getElementById('aw-title') ?? document.getElementById('aw-ask') ?? document.querySelector<HTMLElement>('.aw-kind'))?.focus();
}
