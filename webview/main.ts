import type { AgentSession, ArchEdge, ArchNode, DeployTarget, FileActivity, Health, MissionState, PullRequest } from '../src/shared/types';

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): any; setState(s: any): void };

const vscode = acquireVsCodeApi();
const MODE = (document.body.dataset.mode as 'full' | 'compact') || 'full';
const app = document.getElementById('app')!;
let S: MissionState | undefined;
const htmlCache = new Map<string, string>();
const ui: {
  filter: string;
  expanded: Record<string, boolean>;
  open: Record<string, boolean>;
  view: 'tree' | 'graph';
  tfilter: 'auto' | 'active' | 'all';
  ifilter: string;
  cbMode: 'tab' | 'terminal' | 'worktree';
  setupHidden: boolean;
} = { filter: 'all', expanded: {}, open: {}, view: 'tree', tfilter: 'auto', ifilter: 'all', cbMode: 'tab', setupHidden: false, ...(vscode.getState() || {}) };
const saveUi = () => vscode.setState(ui);

// ─────────────────────────────────────────── helpers
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ago(iso?: string): string {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

const dot = (h: Health | string, title = '') => `<span class="dot ${esc(h)}" title="${esc(title || h)}"></span>`;

function cmd(label: string, command: string, args: unknown[] = [], cls = '') {
  return `<button class="btn ${cls}" data-cmd="${esc(command)}" data-args="${esc(JSON.stringify(args))}">${label}</button>`;
}
const link = (label: string, url?: string, cls = '') => (url ? `<a class="lnk ${cls}" data-url="${esc(url)}" title="${esc(url)}">${label}</a>` : label);
const fileLink = (p: string, label = p) => `<a class="file" data-file="${esc(p)}" title="${esc(p)}">${esc(label)}</a>`;

const ICON: Record<string, string> = {
  inbox: '◈', agents: '⬡', prs: '⎇', deploys: '▲', code: '⌬',
};
const TITLE: Record<string, string> = {
  inbox: 'Inbox', agents: 'Agents', prs: 'Pull Requests', deploys: 'Deployments', code: 'Codebase',
};

function shortPath(p: string, max = 52) {
  if (p.length <= max) return p;
  const parts = p.split('/');
  const file = parts.pop()!;
  let out = file;
  while (parts.length && out.length + parts[parts.length - 1].length + 4 < max) out = parts.pop() + '/' + out;
  return '…/' + out;
}

// ─────────────────────────────────────────── shell
function shell() {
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
    <form class="cmdbar" id="cmdbar" autocomplete="off">
      <span class="cb-spark">✦</span>
      <input id="cb-input" placeholder="${MODE === 'compact' ? 'Ask an agent…' : 'Describe a task — an agent takes it from here…   ( / to focus )'}" />
      <select id="cb-mode" title="Where the agent runs">
        <option value="tab">Claude tab</option><option value="terminal">Terminal</option><option value="worktree">Worktree</option>
      </select>
      <button class="btn primary" type="submit">Launch ⏎</button>
    </form>
    <section class="kpis" id="kpis"></section>
    <main class="grid ${MODE}" id="grid"></main>
    <footer class="foot" id="foot"></footer>`;
}

function setHtml(id: string, html: string) {
  if (htmlCache.get(id) === html) return;
  htmlCache.set(id, html);
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

function ensureWidgets(layout: string[]) {
  const grid = document.getElementById('grid')!;
  const wanted = (MODE === 'compact' ? layout.filter((w) => w !== 'arch') : layout).filter((w) => TITLE[w]);
  const current = [...grid.children].map((c) => c.id.replace('w-', ''));
  if (current.join() === wanted.join()) return;
  grid.innerHTML = wanted
    .map(
      (w) => `<section class="card w-${w}" id="w-${w}">
        <div class="card-head"><span class="ico">${ICON[w]}</span><h2>${TITLE[w]}</h2><div class="head-extra" id="h-${w}"></div></div>
        <div class="card-body" id="b-${w}"></div>
      </section>`,
    )
    .join('');
  for (const w of wanted) {
    htmlCache.delete(`b-${w}`);
    htmlCache.delete(`h-${w}`);
  }
}

// ─────────────────────────────────────────── header + kpis
function renderHeader(s: MissionState) {
  setHtml(
    'sub',
    `${esc(s.workspace)}${s.git.branch ? ` <span class="sep">//</span> <span class="branch">⎇ ${esc(s.git.branch)}</span>` : ''}`,
  );
  setHtml(
    'actions',
    [
      cmd('<span>＋</span> Agent', 'agent36.newAgent', [], 'primary'),
      MODE === 'full' ? cmd(s.agentMode ? '◧ Agent Mode: ON' : '◧ Agent Mode', 'agent36.toggleAgentMode', [], s.agentMode ? 'on' : '') : '',
      MODE === 'compact' ? cmd('⤢', 'agent36.openDashboard', [], 'icon') : '',
      cmd('↻', 'agent36.refresh', [], 'icon'),
      cmd('⚙', 'agent36.openConfig', [], 'icon'),
    ].join(''),
  );

  const ss = s.agents.sessions;
  const working = ss.filter((x) => x.status === 'working').length;
  const waiting = ss.filter((x) => x.status === 'waiting').length;
  const prs = s.git.prs;
  const failing = prs.filter((p) => p.ci === 'fail').length;
  const prod = s.deploys.flatMap((d) => d.deployments).filter((d) => d.isProduction).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const latest = s.deploys.flatMap((d) => d.deployments).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const dep = prod ?? latest;
  const add = s.files.reduce((a, f) => a + f.added, 0);
  const del = s.files.reduce((a, f) => a + f.removed, 0);
  const agentFiles = s.files.filter((f) => f.byAgent).length;
  const unreadN = s.inbox.filter((i) => !i.read).length;
  const unreadErr = s.inbox.filter((i) => !i.read && i.severity === 'error').length;

  const kpi = (label: string, value: string, sub: string, tone: string) =>
    `<div class="kpi ${tone}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-sub">${sub}</div></div>`;
  setHtml(
    'kpis',
    [
      kpi('Agents', `${working}<small>/${ss.filter((x) => x.status !== 'done').length}</small>`, waiting ? `<b class="warn">${waiting} need you</b>` : working ? 'working now' : 'standing by', waiting ? 'warn' : working ? 'live' : ''),
      kpi('Pull requests', `${prs.length}`, s.git.connected ? (failing ? `<b class="bad">${failing} failing CI</b>` : 'all checks clear') : s.git.provider === 'none' ? 'no provider' : 'not connected', failing ? 'bad' : ''),
      kpi('Deploy', dep ? `${dot(dep.status)}${esc(dep.statusText || dep.status)}` : '—', dep ? `${esc(dep.env)} · ${ago(dep.createdAt)} ago` : s.deploys.length ? 'no data' : 'not configured', dep?.status === 'fail' ? 'bad' : dep?.status === 'running' ? 'live' : ''),
      kpi('Inbox', `${unreadN}`, unreadErr ? `<b class="bad">${unreadErr} failure${unreadErr > 1 ? 's' : ''}</b> · ${s.files.length} files changed` : `<span class="add">+${add}</span> <span class="del">−${del}</span>${agentFiles ? ` · ${agentFiles} by agents` : ''}`, unreadErr ? 'bad' : unreadN ? 'live' : ''),
    ].join(''),
  );
}

// ─────────────────────────────────────────── agents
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
    ${a.statusNote && a.status === 'waiting' ? `<div class="agent-note">⚠ ${esc(a.statusNote)}</div>` : ''}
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

function renderAgents(s: MissionState) {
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
  const wts =
    A.worktrees.length > 1
      ? `<div class="sub-h">Worktrees <span class="dim">· ${A.worktrees.length} most active of ${A.worktreeTotal}</span></div><ul class="rows">${A.worktrees
          .map(
            (w) => `<li class="row"><span class="mono">${w.isMain ? '◆' : '◇'} ${esc(w.branch)}</span><span class="dim">${esc(w.name)}</span><span class="right"><span class="add">+${w.added}</span> <span class="del">−${w.removed}</span> · ${w.files} files</span></li>`,
          )
          .join('')}</ul>`
      : '';
  const hookHint =
    !A.hooksInstalled && !compact
      ? `<div class="hint">Live “needs you” alerts: ${cmd('Install Claude Code hooks', 'agent36.installClaudeHooks', [], 'xs')}</div>`
      : '';
  setHtml('h-agents', `<span class="count">${recent.filter((x) => x.status === 'working').length} active</span>`);
  setHtml(
    'b-agents',
    `<div class="tools">${tools}</div>
     ${shown.length ? `<div class="agents">${shown.map((a) => sessionCard(a, compact)).join('')}</div>` : `<div class="empty">No agent sessions in this workspace yet.<br>${cmd('＋ Launch an agent', 'agent36.newAgent', [], 'primary')}</div>`}
     ${compact ? '' : terms + wts + hookHint}`,
  );
}

// ─────────────────────────────────────────── PRs
function prRow(p: PullRequest, compact: boolean) {
  const rv = { approved: 'ok', changes: 'fail', pending: 'pending', none: 'idle' }[p.reviewState];
  return `<li class="pr ${p.ci}">
    <div class="pr-top">${dot(p.ci, p.ciSummary)}<span class="num">#${esc(p.number)}</span>${link(esc(p.title), p.url, 'pr-title')}${p.draft ? '<span class="tag">DRAFT</span>' : ''}${p.isBot ? '<span class="tag bot">AGENT</span>' : ''}<span class="time">${ago(p.updatedAt)}</span></div>
    ${compact ? '' : `<div class="pr-meta"><span class="mono">⎇ ${esc(p.branch)}</span><span>@${esc(p.author)}</span><span class="ci ${p.ci}">CI: ${esc(p.ciSummary)}</span><span class="rv ${rv}">${esc(p.reviews)}</span></div>`}
  </li>`;
}

function renderPRs(s: MissionState) {
  const g = s.git;
  const compact = MODE === 'compact';
  const prov = g.provider === 'github' ? 'GitHub' : g.provider === 'gitlab' ? 'GitLab' : 'No provider';
  setHtml('h-prs', `<span class="pill">${prov}</span>${g.repo ? link(esc(g.repo), g.repoUrl, 'repo') : ''}`);
  let body = '';
  if (g.loading) body = `<div class="empty"><div class="scan"></div>Scanning…</div>`;
  else if (g.provider === 'none') body = `<div class="empty">${esc(g.error || 'No GitHub/GitLab remote detected.')}<br>${cmd('Choose provider', 'agent36.connectGit', [], 'primary')}</div>`;
  else if (g.needsAuth) body = `<div class="empty">Connect ${prov} to see pull requests &amp; CI.<br>${cmd(`Connect ${prov}`, 'agent36.connectGit', [], 'primary')}</div>`;
  else if (g.error) body = `<div class="err">⚠ ${esc(g.error)}</div>`;
  else if (!g.prs.length) body = `<div class="empty">No open pull requests. Clear skies. ✦</div>`;
  else {
    const filters = ['all', 'agent', 'failing', 'review'];
    const list = g.prs.filter((p) => (ui.filter === 'agent' ? p.isBot : ui.filter === 'failing' ? p.ci === 'fail' : ui.filter === 'review' ? p.reviewState === 'pending' || p.reviewState === 'none' : true));
    body = `${compact ? '' : `<div class="filters">${filters.map((f) => `<a class="flt ${ui.filter === f ? 'on' : ''}" data-filter="${f}">${f}</a>`).join('')}</div>`}
      <ul class="prs">${(compact ? g.prs.slice(0, 5) : list).map((p) => prRow(p, compact)).join('') || '<li class="empty">Nothing matches this filter.</li>'}</ul>`;
  }
  setHtml('b-prs', body);
}

// ─────────────────────────────────────────── deploys
function renderDeploys(s: MissionState) {
  const compact = MODE === 'compact';
  setHtml('h-deploys', compact ? '' : cmd('＋ Platform', 'agent36.connectDeploy', [], 'xs'));
  if (!s.deploys.length) {
    setHtml('b-deploys', `<div class="empty">No deployment platform connected.<br>${cmd('Connect Vercel / Netlify / Render / CI', 'agent36.connectDeploy', [], 'primary')}</div>`);
    return;
  }
  const target = (t: DeployTarget) => {
    const ds = t.deployments.slice(0, compact ? 3 : 7);
    const head = `<div class="dt-head"><span class="dt-name">${esc(t.label)}</span>${t.consoleUrl ? link('console ↗', t.consoleUrl, 'dim') : ''}</div>`;
    if (t.error)
      return `${head}<div class="err">⚠ ${esc(t.error)} ${/connect|sign in/i.test(t.error) ? cmd('Connect', /GitHub/i.test(t.error) ? 'agent36.connectGit' : 'agent36.connectDeploy', [], 'xs') : ''}</div>`;
    if (!ds.length) return `${head}<div class="empty sm">No deployments yet.</div>`;
    return `${head}<ul class="deploys">${ds
      .map(
        (d) => `<li class="dep ${d.status}">
        ${dot(d.status, d.statusText)}
        <span class="env ${d.isProduction ? 'prod' : ''}">${esc(d.env)}</span>
        <span class="dep-msg" title="${esc(d.message || d.project)}">${esc(d.message || d.project)}</span>
        ${d.commit ? `<span class="mono dim">${esc(d.commit)}</span>` : ''}
        <span class="time">${ago(d.createdAt)}</span>
        <span class="dep-links">${d.url ? link('↗', d.url) : ''}${d.inspectUrl ? link('⌕', d.inspectUrl) : ''}</span>
      </li>`,
      )
      .join('')}</ul>`;
  };
  setHtml('b-deploys', s.deploys.map((t) => `<div class="dt">${target(t)}</div>`).join(''));
}

// ─────────────────────────────────────────── architecture
type P = { x: number; y: number; vx: number; vy: number };
const pos = new Map<string, P>();
let archTopo = '';
const W = 1000, H = 520;

function layout(nodes: ArchNode[], edges: ArchEdge[]) {
  const ids = nodes.map((n) => n.id);
  // seed new nodes around the parent folder or on a circle
  nodes.forEach((n, i) => {
    if (pos.has(n.id)) return;
    const a = (i / nodes.length) * Math.PI * 2;
    pos.set(n.id, { x: W / 2 + Math.cos(a) * 220 + (Math.random() - 0.5) * 20, y: H / 2 + Math.sin(a) * 160 + (Math.random() - 0.5) * 20, vx: 0, vy: 0 });
  });
  for (const k of [...pos.keys()]) if (!ids.includes(k)) pos.delete(k);
  const P = ids.map((id) => pos.get(id)!);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const k = Math.sqrt((W * H) / Math.max(nodes.length, 1)) * 0.62;
  for (let it = 0; it < 320; it++) {
    const t = 1 - it / 320;
    for (let i = 0; i < P.length; i++) {
      for (let j = i + 1; j < P.length; j++) {
        const dx = P[i].x - P[j].x, dy = P[i].y - P[j].y;
        const d2 = Math.max(dx * dx + dy * dy, 25);
        const f = (k * k) / d2;
        P[i].vx += dx * f * 0.02; P[i].vy += dy * f * 0.02;
        P[j].vx -= dx * f * 0.02; P[j].vy -= dy * f * 0.02;
      }
    }
    for (const e of edges) {
      const a = P[idx.get(e.from)!], b = P[idx.get(e.to)!];
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - k) / d) * 0.04 * Math.min(3, 1 + Math.log(e.weight));
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const p of P) {
      p.vx += (W / 2 - p.x) * 0.004; p.vy += (H / 2 - p.y) * 0.006;
      const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const max = 18 * t + 1;
      if (sp > max) { p.vx = (p.vx / sp) * max; p.vy = (p.vy / sp) * max; }
      p.x = Math.min(W - 70, Math.max(70, p.x + p.vx)); p.y = Math.min(H - 40, Math.max(40, p.y + p.vy));
      p.vx *= 0.6; p.vy *= 0.6;
    }
  }
}

const LANG_COLOR: Record<string, string> = { ts: '#3b82f6', js: '#facc15', py: '#22c55e', go: '#06b6d4', rs: '#f97316', vue: '#10b981', svelte: '#f43f5e', java: '#ef4444', kt: '#a855f7', cs: '#8b5cf6', rb: '#dc2626', php: '#818cf8', swift: '#fb923c', dart: '#38bdf8' };

function renderArch(s: MissionState) {
  const a = s.arch;
  if (!a.nodes.length) {
    setHtml('b-code', `<div class="empty">${a.building ? '<div class="scan"></div>Mapping the codebase…' : 'No source files found to map yet.'}</div>`);
    return;
  }
  const topo = a.nodes.map((n) => n.id).join('|') + '#' + a.edges.map((e) => e.from + '>' + e.to).join('|');
  if (topo !== archTopo) {
    layout(a.nodes, a.edges);
    archTopo = topo;
  }
  // fit the layout into the viewport (padding leaves room for labels)
  const xs = a.nodes.map((n) => pos.get(n.id)!.x), ys = a.nodes.map((n) => pos.get(n.id)!.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const padX = 110, padY = 60;
  const sx = maxX - minX > 1 ? (W - 2 * padX) / (maxX - minX) : 0, sy = maxY - minY > 1 ? (H - 2 * padY) / (maxY - minY) : 0;
  const sc = Math.min(sx || sy || 1, sy || sx || 1, 2.2);
  const fit = new Map<string, { x: number; y: number }>();
  for (const n of a.nodes) {
    const p = pos.get(n.id)!;
    fit.set(n.id, { x: W / 2 + (p.x - (minX + maxX) / 2) * sc, y: H / 2 + (p.y - (minY + maxY) / 2) * sc });
  }
  const maxFiles = Math.max(...a.nodes.map((n) => n.files), 1);
  const maxW = Math.max(...a.edges.map((e) => e.weight), 1);
  const r = (n: ArchNode) => 9 + Math.sqrt(n.files / maxFiles) * 22;
  const edges = a.edges
    .map((e) => {
      const p = fit.get(e.from), q = fit.get(e.to);
      if (!p || !q) return '';
      const nf = a.nodes.find((n) => n.id === e.from), nt = a.nodes.find((n) => n.id === e.to);
      const hot = (nf?.hot ?? 0) > 0 || (nt?.hot ?? 0) > 0;
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
      const r1 = nf ? r(nf) + 4 : 0, r2 = nt ? r(nt) + 6 : 0;
      const p1 = { x: p.x + (dx / len) * r1, y: p.y + (dy / len) * r1 }, q1 = { x: q.x - (dx / len) * r2, y: q.y - (dy / len) * r2 };
      const mx = (p1.x + q1.x) / 2 + dy * 0.1, my = (p1.y + q1.y) / 2 - dx * 0.1;
      return `<path class="edge ${hot ? 'hot' : ''}" d="M${p1.x.toFixed(1)},${p1.y.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${q1.x.toFixed(1)},${q1.y.toFixed(1)}" style="stroke-width:${(0.6 + (e.weight / maxW) * 2.4).toFixed(2)}" marker-end="url(#arrow)"/>`;
    })
    .join('');
  const nodes = a.nodes
    .map((n) => {
      const p = fit.get(n.id)!;
      const rr = r(n);
      const col = LANG_COLOR[n.lang] ?? '#94a3b8';
      const label = n.label.length > 22 ? '…' + n.label.slice(-21) : n.label;
      return `<g class="node ${n.hot > 0 ? 'hot' : ''} ${n.agent ? 'ag' : ''}" data-reveal="${esc(n.id)}" transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})">
        <title>${esc(n.id)} — ${n.files} files, ${n.lines.toLocaleString()} lines${n.hot ? `, activity ${n.hot}` : ''}${n.agent ? ', agent editing' : ''}</title>
        ${n.agent ? `<circle class="halo" r="${(rr + 10).toFixed(1)}"/>` : n.hot > 0 ? `<circle class="halo warm" r="${(rr + 7).toFixed(1)}"/>` : ''}
        <circle class="core" r="${rr.toFixed(1)}" style="--c:${col}"/>
        <circle class="ring" r="${(rr + 3).toFixed(1)}" style="--c:${col}"/>
        <text class="nlabel" y="${(rr + 14).toFixed(1)}">${esc(label)}</text>
        <text class="ncount" y="4">${n.files}</text>
      </g>`;
    })
    .join('');
  const langs = [...new Set(a.nodes.map((n) => n.lang))].filter(Boolean).slice(0, 6);
  setHtml(
    'b-code',
    `<svg class="arch" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrowhead"/></marker>
        <radialGradient id="glow"><stop offset="0" stop-color="#22d3ee" stop-opacity=".35"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/></radialGradient>
      </defs>
      <g class="edges">${edges}</g><g class="nodes">${nodes}</g>
    </svg>
    <div class="legend">${langs.map((l) => `<span><i style="background:${LANG_COLOR[l] ?? '#94a3b8'}"></i>${esc(l)}</span>`).join('')}<span><i class="lg-hot"></i>recent activity</span><span><i class="lg-agent"></i>agent editing</span><span class="dim">click a module to reveal it</span></div>`,
  );
}

// ─────────────────────────────────────────── inbox
const SRC_ICON: Record<string, string> = { ci: '⎇', deploy: '▲', agent: '⬡', review: '✓', code: '⌬' };
const SEV_ICON: Record<string, string> = { error: '✕', warn: '!', info: 'i', success: '✓' };

function setupSteps(s: MissionState) {
  return [
    { done: s.git.connected, label: 'Connect GitHub or GitLab', cmd: 'agent36.connectGit', args: [] as unknown[] },
    { done: s.deploys.some((d) => d.connected && !d.error), label: 'Connect a deployment platform', cmd: 'agent36.connectDeploy', args: [] },
    { done: s.claudeInstalled, label: 'Install Claude Code', cmd: 'workbench.extensions.search', args: ['anthropic.claude-code'] },
    { done: s.agents.hooksInstalled, label: 'Enable live agent alerts', cmd: 'agent36.installClaudeHooks', args: [] },
    { done: s.agents.sessions.length > 0, label: 'Launch your first agent', cmd: 'agent36.newAgent', args: [] },
    { done: s.triedAgentMode, label: 'Try Agent Mode  (Ctrl+Alt+A)', cmd: 'agent36.toggleAgentMode', args: [] },
  ];
}

function renderSetup(s: MissionState) {
  const steps = setupSteps(s);
  const done = steps.filter((x) => x.done).length;
  if (done === steps.length || ui.setupHidden) return '';
  return `<div class="setup">
    <div class="setup-h"><span>Get started</span><b>${done}/${steps.length}</b><span class="prog"><i style="width:${(done / steps.length) * 100}%"></i></span><a class="dim" data-setup-hide="1">hide</a></div>
    <ul>${steps
      .map((x) => `<li class="${x.done ? 'done' : ''}"><span class="chk">${x.done ? '✓' : ''}</span><span>${esc(x.label)}</span>${x.done ? '' : cmd('Set up', x.cmd, x.args, 'xs')}</li>`)
      .join('')}</ul>
  </div>`;
}

function renderInbox(s: MissionState) {
  const compact = MODE === 'compact';
  const unread = s.inbox.filter((i) => !i.read).length;
  setHtml(
    'h-inbox',
    `<span class="count">${unread ? `<b class="unread">${unread}</b> unread` : 'all read'}</span>${
      s.inbox.length ? `<a class="lnk xs-l" data-inbox-op="readAll">mark read</a><a class="lnk xs-l" data-inbox-op="clear">clear</a>` : ''
    }`,
  );
  const f = ui.ifilter;
  const list = s.inbox.filter((i) => (f === 'unread' ? !i.read : f === 'all' ? true : f === 'agent' ? i.source === 'agent' : f === 'ci' ? i.source === 'ci' || i.source === 'review' : i.source === f));
  const filters = ['all', 'unread', 'ci', 'deploy', 'agent', 'code'];
  const items = (compact ? list.slice(0, 6) : list.slice(0, 60))
    .map(
      (i) => `<div class="note ${i.severity} ${i.read ? 'read' : ''}">
        <span class="sev" title="${esc(i.source)}">${SRC_ICON[i.source] ?? SEV_ICON[i.severity]}</span>
        <div class="nbody" data-inbox-op="read" data-id="${esc(i.id)}">
          <div class="ntitle">${esc(i.title)}</div>
          ${i.detail ? `<div class="ndetail">${esc(i.detail)}</div>` : ''}
          ${i.actions.length ? `<div class="nacts">${i.actions.map((a, k) => `<button class="btn xs ${a.primary ? 'primary' : ''}" data-act="${esc(i.id)}" data-idx="${k}">${a.kind === 'fix' ? '✦ ' : ''}${esc(a.label)}</button>`).join('')}</div>` : ''}
        </div>
        <span class="time">${ago(i.ts)}</span>
        <a class="ndismiss" title="Dismiss" data-inbox-op="dismiss" data-id="${esc(i.id)}">×</a>
      </div>`,
    )
    .join('');
  setHtml(
    'b-inbox',
    `${renderSetup(s)}
    ${!compact && s.inbox.length ? `<div class="filters">${filters.map((x) => `<a class="flt ${f === x ? 'on' : ''}" data-ifilter="${x}">${x}</a>`).join('')}</div>` : ''}
    ${items || `<div class="empty sm">${s.inbox.length ? 'Nothing here for this filter.' : 'All quiet. CI failures, deploy issues, agents that need you and codebase shifts land here — with one-click fixes.'}</div>`}`,
  );
}

// ─────────────────────────────────────────── code (architecture tree + activity)
interface TN {
  path: string;
  name: string;
  depth: number;
  files: number;
  lines: number;
  module?: string;
  parent?: TN;
  kids: Map<string, TN>;
  leaves: FileActivity[];
  ch: { n: number; add: number; del: number; agent: boolean; recent: number; score: number };
}

function buildTree(s: MissionState): TN {
  const mk = (p: string, name: string, depth: number, parent?: TN): TN => ({ path: p, name, depth, files: 0, lines: 0, parent, kids: new Map(), leaves: [], ch: { n: 0, add: 0, del: 0, agent: false, recent: 0, score: 0 } });
  const root = mk('', '', -1);
  const get = (p: string): TN => {
    if (!p) return root;
    let node = root;
    let cur = '';
    p.split('/').forEach((part, i) => {
      cur = cur ? `${cur}/${part}` : part;
      let k = node.kids.get(part);
      if (!k) {
        k = mk(cur, part, i, node);
        node.kids.set(part, k);
      }
      node = k;
    });
    return node;
  };
  for (const d of s.arch.dirs) {
    const n = get(d.path);
    n.files = d.files;
    n.lines = d.lines;
    n.module = d.module;
  }
  const now = Date.now();
  for (const f of s.files) {
    const i = f.path.lastIndexOf('/');
    const n = get(i > 0 ? f.path.slice(0, i) : '');
    n.leaves.push(f);
    const recent = f.lastTouched && now - Date.parse(f.lastTouched) < 15 * 60_000 ? 1 : 0;
    for (let c: TN | undefined = n; c; c = c.parent) {
      c.ch.n++;
      c.ch.add += f.added;
      c.ch.del += f.removed;
      c.ch.agent ||= !!f.byAgent;
      c.ch.recent += recent;
      c.ch.score += f.added + f.removed + f.events * 3 + 1 + recent * 10;
    }
  }
  return root;
}

function renderTree(s: MissionState): string {
  const root = buildTree(s);
  const mode: 'active' | 'all' = ui.tfilter === 'auto' ? (root.ch.n ? 'active' : 'all') : (ui.tfilter as 'active' | 'all');
  const out = new Map<string, string[]>();
  const inn = new Map<string, string[]>();
  for (const e of s.arch.edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    inn.set(e.to, [...(inn.get(e.to) ?? []), e.from]);
  }
  const topMax = Math.max(1, ...[...root.kids.values()].map((k) => (mode === 'active' ? k.ch.score : k.files)));
  const rows: string[] = [];
  const LIMIT = 500;
  const now = Date.now();

  const leafRow = (f: FileActivity, depth: number) => {
    const name = f.path.split('/').pop()!;
    const fresh = f.lastTouched && now - Date.parse(f.lastTouched) < 120_000;
    return `<div class="tr leaf ${fresh ? 'fresh' : ''}" style="--d:${depth}">
      <span class="st st-${f.status === '?' ? 'u' : f.status}">${f.status === '?' ? 'U' : f.status}</span>
      ${fileLink(f.path, name)}
      ${f.byAgent ? `<span class="tag bot" title="${esc(f.byAgent)}">AGENT</span>` : ''}
      <span class="tfill"></span>
      <span class="tdelta">${f.added || f.removed ? `<span class="add">+${f.added}</span> <span class="del">−${f.removed}</span>` : ''}</span>
      <span class="time">${ago(f.lastTouched)}</span>
    </div>`;
  };

  const walk = (node: TN, depth: number) => {
    const kids = [...node.kids.values()]
      .filter((k) => (mode === 'all' ? k.files > 0 || k.ch.n > 0 : k.ch.n > 0))
      .sort((a, b) => (mode === 'active' ? b.ch.score - a.ch.score : 0) || b.files - a.files || a.name.localeCompare(b.name));
    for (let k of kids) {
      if (rows.length > LIMIT) return;
      // compact single-child folder chains (a/b/c) like VS Code's compact folders
      let label = k.name;
      for (;;) {
        const only = [...k.kids.values()].filter((x) => (mode === 'all' ? x.files > 0 || x.ch.n > 0 : x.ch.n > 0));
        if (only.length !== 1 || k.leaves.length || out.has(k.path) || inn.has(k.path)) break;
        k = only[0];
        label += '/' + k.name;
      }
      const hasKids = k.kids.size > 0 || k.leaves.length > 0;
      const open = ui.open[k.path] ?? (mode === 'active' ? true : depth < 1 && kids.length <= 6);
      const isModule = k.module === k.path;
      const o = out.get(k.path)?.length ?? 0, i = inn.get(k.path)?.length ?? 0;
      const deps = isModule && (o || i) ? `<span class="tdeps" title="imports: ${esc((out.get(k.path) ?? []).join(', ') || '—')}\nused by: ${esc((inn.get(k.path) ?? []).join(', ') || '—')}">${o ? `→${o}` : ''}${o && i ? ' ' : ''}${i ? `←${i}` : ''}</span>` : '';
      const width = depth === 0 ? ((mode === 'active' ? k.ch.score : k.files) / topMax) * 100 : 0;
      rows.push(`<div class="tr dir ${k.ch.n ? 'chg' : ''} ${k.ch.agent ? 'ag' : ''} ${k.ch.recent ? 'recent' : ''}" style="--d:${depth}" data-toggle="${esc(k.path)}" data-open="${open ? 1 : 0}">
        <span class="caret">${hasKids ? (open ? '▾' : '▸') : '·'}</span>
        <span class="tn">${esc(label)}</span>
        ${k.ch.agent ? '<span class="tag bot">AGENT</span>' : ''}
        ${deps}
        <span class="tfill"></span>
        ${depth === 0 ? `<span class="tbar"><i class="${k.ch.agent ? 'ag' : ''}" style="width:${Math.max(3, width).toFixed(0)}%"></i></span>` : ''}
        <span class="tcount" title="${k.lines.toLocaleString()} lines">${k.files ? `${k.files}<small> files</small>` : ''}</span>
        <span class="tdelta">${k.ch.n ? `<span class="add">+${k.ch.add}</span> <span class="del">−${k.ch.del}</span>` : ''}</span>
        <a class="treveal" title="Reveal in Explorer" data-reveal="${esc(k.path)}">↗</a>
      </div>`);
      if (open) {
        walk(k, depth + 1);
        for (const f of k.leaves.sort((a, b) => (b.lastTouched ?? '').localeCompare(a.lastTouched ?? ''))) rows.push(leafRow(f, depth + 1));
      }
    }
  };
  walk(root, 0);
  for (const f of root.leaves) rows.push(leafRow(f, 0));

  const changed = s.files.length, byAgent = s.files.filter((f) => f.byAgent).length;
  const summary = `<div class="tsum"><span>${s.arch.nodes.length} modules</span><span>${s.arch.fileCount.toLocaleString()} source files</span><span class="${changed ? 'hl' : ''}">${changed} changed</span>${byAgent ? `<span class="ag">${byAgent} by agents</span>` : ''}${
    root.ch.n && byAgent ? `<a class="lnk" data-review="${esc(JSON.stringify(s.files.filter((f) => f.byAgent).map((f) => f.path)))}" data-title="agent changes">review agent changes ↗</a>` : ''
  }</div>`;
  if (!rows.length)
    return `${summary}<div class="empty">${s.arch.building ? '<div class="scan"></div>Mapping the codebase…' : mode === 'active' ? 'Working tree clean — nothing in flight. <a class="lnk" data-tfilter="all">Browse architecture</a>' : 'No source files found.'}</div>`;
  return `${summary}<div class="tree">${rows.join('')}</div>${rows.length > LIMIT ? '<div class="dim more-n">Tree truncated — collapse folders or use filters.</div>' : ''}`;
}

function renderCode(s: MissionState) {
  const compact = MODE === 'compact';
  const add = s.files.reduce((a, f) => a + f.added, 0), del = s.files.reduce((a, f) => a + f.removed, 0);
  const view = compact ? 'tree' : ui.view;
  const seg = (key: string, vals: [string, string][], cur: string) => `<span class="seg">${vals.map(([v, l]) => `<a class="${cur === v ? 'on' : ''}" data-${key}="${v}">${l}</a>`).join('')}</span>`;
  const tf = ui.tfilter === 'auto' ? (s.files.length ? 'active' : 'all') : ui.tfilter;
  setHtml(
    'h-code',
    `${s.arch.building ? '<span class="count pulse">indexing…</span>' : `<span class="add">+${add}</span> <span class="del">−${del}</span>`}${view === 'tree' ? seg('tfilter', [['active', 'Active'], ['all', 'All']], tf) : ''}${compact ? '' : seg('view', [['tree', '⊟ Tree'], ['graph', '⌬ Graph']], view)}${cmd('↻', 'agent36.rebuildArchitecture', [], 'xs icon')}`,
  );
  if (view === 'graph') renderArch(s);
  else setHtml('b-code', renderTree(s));
}

// ─────────────────────────────────────────── render loop
function render() {
  if (!S) return;
  if (!document.getElementById('grid')) shell();
  if (!S.hasWorkspace) {
    app.innerHTML = `<div class="empty big">Open a folder to start Mission Control.</div>`;
    htmlCache.clear();
    return;
  }
  const sel = document.getElementById('cb-mode') as HTMLSelectElement | null;
  if (sel && !sel.dataset.init) {
    sel.dataset.init = '1';
    sel.value = S.claudeInstalled ? ui.cbMode : ui.cbMode === 'tab' ? 'terminal' : ui.cbMode;
  }
  ensureWidgets(S.layout);
  renderHeader(S);
  const R: Record<string, (s: MissionState) => void> = { inbox: renderInbox, agents: renderAgents, prs: renderPRs, deploys: renderDeploys, code: renderCode };
  for (const w of S.layout) if (R[w] && document.getElementById(`b-${w}`)) R[w](S);
  setHtml('foot', `<span class="dot ok"></span> telemetry ${ago(S.updatedAt) === 'now' ? 'live' : ago(S.updatedAt)} · ${S.agents.hooksInstalled ? (S.agents.hooksLive ? 'live hooks' : 'hooks installed') : 'transcript mode'}`);
}

window.addEventListener('message', (e) => {
  if (e.data?.type === 'focusCmd') {
    (document.getElementById('cb-input') as HTMLInputElement | null)?.focus();
    return;
  }
  if (e.data?.type === 'state') {
    S = e.data.state as MissionState;
    render();
  }
});

document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd],[data-url],[data-file],[data-reveal],[data-term],[data-filter],[data-expand],[data-act],[data-inbox-op],[data-review],[data-toggle],[data-view],[data-tfilter],[data-ifilter],[data-setup-hide]');
  if (!el) return;
  e.preventDefault();
  const d = el.dataset;
  if (d.cmd) vscode.postMessage({ type: 'run', command: d.cmd, args: JSON.parse(d.args || '[]') });
  else if (d.url) vscode.postMessage({ type: 'openUrl', url: d.url });
  else if (d.file) vscode.postMessage({ type: 'openFile', path: d.file });
  else if (d.reveal) vscode.postMessage({ type: 'reveal', path: d.reveal });
  else if (d.term) vscode.postMessage({ type: 'focusTerminal', name: d.term });
  else if (d.filter) {
    ui.filter = d.filter;
    saveUi();
    htmlCache.delete('b-prs');
    render();
  } else if (d.act) {
    vscode.postMessage({ type: 'inboxAction', id: d.act, index: Number(d.idx) });
  } else if (d.inboxOp) {
    vscode.postMessage({ type: 'inbox', op: d.inboxOp, id: d.id });
  } else if (d.review) {
    vscode.postMessage({ type: 'review', files: JSON.parse(d.review), title: d.title || 'changes' });
  } else if (d.toggle !== undefined) {
    ui.open[d.toggle] = d.open !== '1';
    saveUi();
    htmlCache.delete('b-code');
    render();
  } else if (d.view) {
    ui.view = d.view as 'tree' | 'graph';
    saveUi();
    htmlCache.delete('b-code');
    render();
  } else if (d.tfilter) {
    ui.tfilter = d.tfilter as 'active' | 'all';
    saveUi();
    render();
  } else if (d.ifilter) {
    ui.ifilter = d.ifilter;
    saveUi();
    render();
  } else if (d.setupHide) {
    ui.setupHidden = true;
    saveUi();
    render();
  } else if (d.expand) {
    ui.expanded[d.expand] = !ui.expanded[d.expand];
    saveUi();
    render();
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  if (form.id !== 'cmdbar') return;
  e.preventDefault();
  const input = document.getElementById('cb-input') as HTMLInputElement;
  const mode = (document.getElementById('cb-mode') as HTMLSelectElement).value as typeof ui.cbMode;
  ui.cbMode = mode;
  saveUi();
  vscode.postMessage({ type: 'launch', prompt: input.value, mode });
  input.value = '';
  form.classList.add('sent');
  setTimeout(() => form.classList.remove('sent'), 700);
});

document.addEventListener('change', (e) => {
  const t = e.target as HTMLElement;
  if (t.id === 'cb-mode') {
    ui.cbMode = (t as HTMLSelectElement).value as typeof ui.cbMode;
    saveUi();
  }
});

document.addEventListener('keydown', (e) => {
  const input = document.getElementById('cb-input') as HTMLInputElement | null;
  if (e.key === '/' && input && document.activeElement !== input && !(document.activeElement instanceof HTMLInputElement)) {
    e.preventDefault();
    input.focus();
  } else if (e.key === 'Escape' && document.activeElement === input) input?.blur();
});

setInterval(render, 20000);
vscode.postMessage({ type: 'ready' });
