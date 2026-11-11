import type { AgentSession, MissionState } from '../src/shared/types';
import { esc, post, saveUi, setHtml, ui } from './core';
import { activeSessions, hue, robotSvg } from './widgets/deck';

/**
 * Preview mode: your app (a local dev server, detected automatically) takes the screen, so you can
 * watch the UI change while agents work. Everything else shrinks into a slim side rail of icons and
 * numbers, with small robots. The page reloads after agents edit files (optional).
 */

let url: string | undefined; // what the user picked
let frameUrl: string | undefined; // forwarded URL the iframe loads (WSL / remote)
let found: { url: string; title?: string }[] | undefined;
let scanning = false;
let lastEdit = '';
let reloadTimer: ReturnType<typeof setTimeout> | undefined;
const DEVICES: [string, string, number][] = [
  ['desktop', 'device-desktop', 0],
  ['tablet', 'window', 820],
  ['mobile', 'device-mobile', 390],
];

export const isPreview = () => !!ui.pv;

export function previewShell() {
  return `<div class="pvmode" id="pvmode">
    <aside class="pv-side" id="pv-side"></aside>
    <main class="pv-main">
      <form class="pv-bar" id="pv-bar" autocomplete="off">
        <a class="btn icon" data-pv-reload="1" title="Reload"><i class="codicon codicon-refresh"></i></a>
        <input id="pv-url" list="pv-found" placeholder="http://localhost:5173  (your dev server)" />
        <datalist id="pv-found"></datalist>
        <button class="btn xs primary" type="submit">Go</button>
        <span class="pv-dev" id="pv-dev"></span>
        <a class="btn xs" data-pv-auto="1" id="pv-auto" title="Reload when agents edit files"></a>
        <a class="btn icon" data-pv-ext="1" title="Open in VS Code's Simple Browser"><i class="codicon codicon-link-external"></i></a>
        <a class="btn xs" data-pv-exit="1" title="Back to the dashboard (Esc)"><i class="codicon codicon-screen-normal"></i> Dashboard</a>
      </form>
      <div class="pv-stage" id="pv-stage"></div>
    </main>
  </div>`;
}

export function setPreview(on: boolean) {
  ui.pv = on;
  saveUi();
  document.body.classList.toggle('pv-on', on);
  if (on && !frameUrl) start();
}

function start() {
  if (ui.pvUrl || url) return go(url ?? ui.pvUrl!);
  scan(true);
}

export function scan(pickFirst = false) {
  if (scanning) return;
  scanning = true;
  post({ type: 'previewScan' });
  (window as any).__pvPick = pickFirst;
  drawStage();
}

export function go(u: string) {
  url = u.trim();
  if (!url) return;
  ui.pvUrl = url;
  saveUi();
  post({ type: 'previewUrl', url });
  drawStage();
}

export function reloadFrame() {
  const f = document.getElementById('pv-frame') as HTMLIFrameElement | null;
  if (f && frameUrl) f.src = frameUrl + (frameUrl.includes('#') ? '' : '');
  if (f && frameUrl) {
    // force a reload even when the URL did not change
    f.src = 'about:blank';
    setTimeout(() => (f.src = frameUrl!), 30);
  }
}

export function onPreviewMessage(m: any) {
  if (m.type === 'previewScan') {
    scanning = false;
    found = m.found ?? [];
    if ((window as any).__pvPick && found!.length && !url) go(found![0].url);
    drawStage();
  } else if (m.type === 'previewUrl') {
    url = m.url;
    frameUrl = m.external || m.url;
    drawStage(true);
  }
}

function drawStage(newFrame = false) {
  const stage = document.getElementById('pv-stage');
  const input = document.getElementById('pv-url') as HTMLInputElement | null;
  if (input && document.activeElement !== input) input.value = url ?? ui.pvUrl ?? '';
  const dl = document.getElementById('pv-found');
  if (dl) dl.innerHTML = (found ?? []).map((f) => `<option value="${esc(f.url)}">${esc(f.title ?? '')}</option>`).join('');
  const auto = document.getElementById('pv-auto');
  if (auto) {
    auto.innerHTML = `<i class="codicon codicon-${ui.pvAuto !== false ? 'sync' : 'sync-ignored'}"></i> Auto-reload ${ui.pvAuto !== false ? 'on' : 'off'}`;
    auto.classList.toggle('on', ui.pvAuto !== false);
  }
  setHtml(
    'pv-dev',
    DEVICES.map(([id, icon]) => `<a class="pvd ${(ui.pvDev ?? 'desktop') === id ? 'on' : ''}" data-pv-dev="${id}" title="${id}"><i class="codicon codicon-${icon}"></i></a>`).join(''),
  );
  if (!stage) return;
  if (frameUrl) {
    const w = DEVICES.find((d) => d[0] === (ui.pvDev ?? 'desktop'))?.[2] ?? 0;
    let f = document.getElementById('pv-frame') as HTMLIFrameElement | null;
    if (!f || newFrame) {
      stage.innerHTML = `<div class="pv-frame-wrap"><iframe id="pv-frame" title="App preview" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" allow="clipboard-read; clipboard-write"></iframe></div>`;
      f = document.getElementById('pv-frame') as HTMLIFrameElement;
      f.src = frameUrl;
    }
    (stage.firstElementChild as HTMLElement).style.setProperty('--pvw', w ? `${w}px` : '100%');
    stage.classList.toggle('device', !!w);
    return;
  }
  stage.innerHTML = `<div class="pv-empty">
    <i class="codicon codicon-browser"></i>
    <b>Preview your app while agents work</b>
    <span>${scanning ? 'Looking for a dev server on common ports…' : found && !found.length ? 'No dev server answered on common ports (3000, 5173, 8000, 8080…). Start one (for example <code>npm run dev</code>) or type its URL above.' : 'Type your dev server URL above, or pick one that is running:'}</span>
    ${(found ?? []).map((f) => `<a class="btn" data-pv-go="${esc(f.url)}"><i class="codicon codicon-globe"></i> ${esc(f.url)}${f.title ? ` · ${esc(f.title)}` : ''}</a>`).join('')}
    <a class="lnk" data-pv-scan="1"><i class="codicon codicon-search"></i> Scan again</a>
  </div>`;
}

/** Reload the page shortly after an agent edits a file (debounced; HMR dev servers update anyway). */
function watchEdits(s: MissionState) {
  let latest = '';
  for (const a of s.agents.sessions) for (const e of a.events) if (e.kind === 'edit' && e.ts > latest) latest = e.ts;
  for (const f of s.files) if (f.lastTouched && f.lastTouched > latest) latest = f.lastTouched;
  if (!lastEdit) lastEdit = latest;
  if (latest && latest !== lastEdit) {
    lastEdit = latest;
    if (ui.pvAuto !== false && frameUrl) {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(reloadFrame, 1500);
      const st = document.getElementById('pv-stage');
      st?.classList.remove('pulse-edit');
      void st?.offsetWidth;
      st?.classList.add('pulse-edit');
    }
  }
}

// ───────── the slim side rail: small robots + icons and numbers
function miniBot(a: AgentSession) {
  const ev = a.events[0];
  const state = a.status === 'working' ? 'work' : a.status === 'waiting' ? 'waiting' : 'sleep';
  const what =
    a.status === 'waiting' ? esc(a.statusNote || 'needs you') : a.bgTasks && a.statusNote ? esc(a.statusNote.replace(/^Waiting on /, '⏳ ')) : a.status === 'working' && ev ? `${esc(ev.tool)} <span class="mono">${esc((ev.target.split('/').pop() || ev.target).slice(0, 28))}</span>` : a.status;
  return `<div class="pv-bot rbt ${a.status}" style="--bot:${hue(a.id)}" data-pick-session="${esc(a.id)}" title="${esc(a.title)}">
    <div class="pv-bot-svg">${robotSvg(state)}</div>
    <div class="pv-bot-t"><b>${esc(a.title)}</b><small>${what}</small></div>
  </div>`;
}

export function renderPreview(s: MissionState) {
  document.body.classList.toggle('pv-on', !!ui.pv);
  if (!ui.pv) return;
  if (!frameUrl && !url && !scanning && found === undefined) start();
  watchEdits(s);
  drawStage();
  const ss = s.agents.sessions;
  const running = ss.filter((x) => (x.alive && x.status !== 'done') || x.status === 'working' || x.status === 'waiting');
  const waiting = ss.filter((x) => x.status === 'waiting').length;
  const failing = s.git.prs.filter((p) => p.ci === 'fail').length;
  const dep = s.deploys.flatMap((d) => d.deployments).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const unread = s.inbox.filter((i) => !i.read).length;
  const lim = s.usage?.plan?.limits[0];
  const stat = (icon: string, value: string | number, label: string, tone = '', attrs = '') =>
    `<div class="pv-stat ${tone}" ${attrs} title="${esc(label)}"><i class="codicon codicon-${icon}"></i><b>${value}</b><span>${esc(label)}</span></div>`;
  setHtml(
    'pv-side',
    `<div class="pv-bots">${activeSessions(s).filter((x) => x.status !== 'done').slice(0, 4).map(miniBot).join('') || '<div class="dim pv-none">No agents running</div>'}</div>
    <div class="pv-stats">
      ${stat('robot', running.length, waiting ? `running · ${waiting} need you` : 'running', waiting ? 'warn' : '', 'data-pop="sessions" id="t-sessions"')}
      ${stat('git-pull-request', s.git.prs.length, failing ? `PRs · ${failing} failing` : 'pull requests', failing ? 'bad' : '')}
      ${stat('rocket', dep ? (dep.status === 'ok' ? '✓' : dep.status === 'fail' ? '✕' : '…') : '—', dep ? `${dep.env} ${dep.statusText || dep.status}` : 'deploy', dep?.status === 'fail' ? 'bad' : '')}
      ${stat('bell', unread, 'unread', unread ? 'warn' : '', 'data-notif-pop="1"')}
      ${stat('source-control', s.files.length, `changes · +${s.files.reduce((a, f) => a + f.added, 0)}`)}
      ${lim ? stat('dashboard', `${Math.round(lim.percent)}%`, lim.label, lim.percent >= 85 ? 'bad' : lim.percent >= 60 ? 'warn' : '', 'data-pop="usage" id="t-usage"') : ''}
      ${s.system ? stat('pulse', `${s.system.cpu}%`, `CPU · mem ${s.system.memPct}%`, s.system.cpu >= 90 ? 'bad' : '') : ''}
      ${s.mcp ? stat('plug', s.mcp.active, `MCP in use / ${s.mcp.configured}`, '', 'data-pop="mcp" id="t-mcp"') : ''}
    </div>`,
  );
}
