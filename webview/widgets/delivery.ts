import type { DeployTarget, MissionState, PullRequest } from '../../src/shared/types';
import { MODE, ago, cmd, dot, esc, link, setHtml, ui } from '../core';

// ─────────────────────────────────────────── pull requests
function prRow(p: PullRequest, compact: boolean) {
  const rv = { approved: 'ok', changes: 'fail', pending: 'pending', none: 'idle' }[p.reviewState];
  return `<li class="pr ${p.ci}">
    <div class="pr-top">${dot(p.ci, p.ciSummary)}<span class="num">#${esc(p.number)}</span>${link(esc(p.title), p.url, 'pr-title')}${p.draft ? '<span class="tag">DRAFT</span>' : ''}${p.isBot ? '<span class="tag bot">AGENT</span>' : ''}<span class="time">${ago(p.updatedAt)}</span></div>
    ${compact ? '' : `<div class="pr-meta"><span class="mono">⎇ ${esc(p.branch)}</span><span>@${esc(p.author)}</span><span class="ci ${p.ci}">CI: ${esc(p.ciSummary)}</span><span class="rv ${rv}">${esc(p.reviews)}</span></div>`}
  </li>`;
}

export function renderPRs(s: MissionState) {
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

// ─────────────────────────────────────────── deployments
export function renderDeploys(s: MissionState) {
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
