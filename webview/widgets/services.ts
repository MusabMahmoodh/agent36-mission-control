import type { MissionState, ServiceConfig, ServiceProbe, ServiceState } from '../../src/shared/types';
import { ago, esc, post } from '../core';

/**
 * Services card + editor. Each service answers: did my change ship (deploy), is it up (health URL),
 * plus an optional custom check (a shell command). Everything is editable here and saved to
 * .mission-control.json "services".
 */

const DEPLOY_TYPES: [string, string][] = [
  ['', 'Nothing / not tracked'],
  ['github-workflow', 'GitHub Actions workflow'],
  ['gitlab-pipeline', 'GitLab pipeline'],
  ['netlify', 'Netlify'],
  ['vercel', 'Vercel'],
  ['render', 'Render'],
];

const fmtMs = (ms?: number) => (ms === undefined ? '' : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

function probeChip(label: string, p: ServiceProbe | undefined, title: string) {
  if (!p) return `<span class="svc-chip unknown" title="${esc(title)}"><i></i>${label} …</span>`;
  const txt = p.state === 'up' ? `${p.code ?? 'ok'} · ${fmtMs(p.ms)}` : esc(p.note ?? 'down');
  return `<span class="svc-chip ${p.state}" title="${esc(`${title}\n${p.state === 'up' ? 'up' : 'down'} since ${new Date(p.since).toLocaleString()} · ${p.uptime}% of the last ${p.history.length} checks${p.note ? `\n${p.note}` : ''}`)}"><i></i>${label} ${txt}</span>`;
}

function deployChip(d: ServiceState['deploy'], cfg: ServiceConfig) {
  if (!cfg.deploy) return '';
  if (!d) return '<span class="svc-chip unknown"><i></i>deploy …</span>';
  if (d.error) return `<span class="svc-chip unknown" title="${esc(d.error)}"><i></i>deploy: ${esc(d.label)}</span>`;
  const st = d.state === 'ok' ? 'up' : d.state === 'fail' ? 'down' : d.state === 'running' ? 'run' : 'unknown';
  const behind = d.behind === undefined ? '' : d.behind === 0 ? ' · live = latest' : ` · ${d.behind} behind`;
  return `<a class="svc-chip ${st}" ${d.url ? `data-url="${esc(d.url)}"` : ''} title="${esc(`${cfg.deploy.workflow ?? cfg.deploy.type}${d.branch ? ` on ${d.branch}` : ''}${d.sha ? ` · ${d.sha}` : ''}\n${d.label} ${d.at ? new Date(d.at).toLocaleString() : ''}`)}"><i></i>${d.state === 'running' ? 'deploying' : d.state === 'ok' ? 'deployed' : d.state === 'fail' ? 'deploy failed' : esc(d.label)} ${d.at ? ago(d.at) : ''}${behind}</a>`;
}

function dbChip(v: ServiceState) {
  if (!v.config.db) return '';
  const info = v.dbInfo;
  const p = v.db;
  const label = esc(info?.kind ?? 'database');
  const title = `${v.config.db.env}${info ? ` → ${info.target}` : ''}\n${v.config.db.env} is read from .env; the dashboard never sees the credentials.${p ? `\n${p.state === 'up' ? 'reachable' : 'down'} since ${new Date(p.since).toLocaleString()} · ${p.uptime}% of the last ${p.history.length} checks${p.note ? `\n${p.note}` : ''}` : ''}`;
  if (!p) return `<span class="svc-chip unknown db" title="${esc(title)}"><i></i>${label} …</span>`;
  return `<span class="svc-chip ${p.state} db" title="${esc(title)}"><i></i>${label} ${p.state === 'up' ? fmtMs(p.ms) : esc(p.note ?? 'down')}</span>`;
}

export const SERVICE_KINDS: [NonNullable<ServiceConfig['kind']>, string, string][] = [
  ['api', 'API / backend', 'server'],
  ['web', 'Website / frontend', 'browser'],
  ['mobile', 'Mobile app', 'device-mobile'],
  ['db', 'Database', 'database'],
  ['worker', 'Worker / queue / job', 'gear'],
  ['other', 'Other', 'cloud'],
];

/** What a service is, for its icon: set in the editor, otherwise guessed from its name and checks. */
export function serviceKind(c: ServiceConfig | (ServiceConfig & { why?: string[] })): NonNullable<ServiceConfig['kind']> {
  if (c.kind) return c.kind;
  const n = `${c.name} ${c.health?.url ?? ''}`.toLowerCase();
  if (c.db || /\b(database|db|postgres|mysql|mongo|redis|supabase)\b/.test(n)) return 'db';
  if (/mobile|ios|android|expo|app store|play store/.test(n)) return 'mobile';
  if (/\bapi\b|backend|server|\/health|pm2|\/api/.test(n)) return 'api';
  if (/web|site|frontend|netlify|vercel|www\./.test(n) || c.deploy?.type === 'netlify' || c.deploy?.type === 'vercel') return 'web';
  if (/worker|queue|cron|job/.test(n) || (c.check && !c.health)) return 'worker';
  return c.health ? 'web' : 'other';
}
export const kindIcon = (k: string) => SERVICE_KINDS.find((x) => x[0] === k)?.[2] ?? 'cloud';

/** The one-word status on the right of a row. */
function rowStatus(v: ServiceState): { cls: string; text: string; title: string } {
  const probes = [v.health, v.db, v.check].filter(Boolean) as ServiceProbe[];
  const down = probes.find((p) => p.state === 'down');
  if (down) return { cls: 'down', text: 'Down', title: down.note ?? 'down' };
  if (v.deploy?.state === 'fail') return { cls: 'down', text: 'Deploy failed', title: v.deploy.label };
  if (v.deploy?.state === 'running') return { cls: 'run', text: 'Deploying', title: v.deploy.label };
  const configured = !!(v.config.health || v.config.db || v.config.check || v.config.deploy);
  if (!configured) return { cls: 'unknown', text: 'Not set up', title: 'Nothing to check yet: click to add a URL, database or pipeline' };
  if (probes.length) {
    const ms = Math.max(...probes.map((p) => p.ms ?? 0));
    return { cls: 'up', text: probes.some((p) => p.ms) ? `Up · ${fmtMs(ms)}` : 'Up', title: probes.map((p) => `${p.uptime}% up`).join(' · ') };
  }
  if (v.config.health || v.config.db || v.config.check) return { cls: 'unknown', text: 'Checking…', title: 'first check running' };
  if (v.deploy?.state === 'ok') return { cls: 'up', text: 'Live', title: v.deploy.label };
  return { cls: 'unknown', text: '—', title: v.deploy?.error ?? 'no data yet' };
}

/** Body of the Services card; null = no services or proposals (the caller shows platform deploys instead). */
export function servicesCardHtml(s: MissionState): string | null {
  const list = s.services ?? [];
  if (list.length)
    return `${list
      .map((v) => {
        const st = rowStatus(v);
        const k = serviceKind(v.config);
        const chips = [
          v.config.health ? probeChip('', v.health, v.config.health.url) : '',
          deployChip(v.deploy, v.config),
          dbChip(v),
          v.config.check ? (s.trusted === false ? '<span class="svc-chip unknown" title="Custom checks only run in trusted workspaces"><i></i>check: workspace not trusted</span>' : probeChip('check', v.check, v.config.check.command)) : '',
          ...(v.config.links ?? []).map((l) => `<a class="svc-link" data-url="${esc(l.url)}">${esc(l.label)} ↗</a>`),
        ].filter(Boolean);
        return `<div class="svc ${st.cls}" data-svc-edit="${v.index}" title="Click to see details or edit">
          <span class="svc-ic k-${k}" title="${esc(SERVICE_KINDS.find((x) => x[0] === k)?.[1] ?? '')}"><i class="codicon codicon-${kindIcon(k)}"></i></span>
          <div class="svc-main"><b>${esc(v.name)}</b>${chips.length ? `<div class="svc-chips">${chips.join('')}</div>` : '<small class="dim">click to add a URL, database or pipeline</small>'}</div>
          <span class="svc-st ${st.cls}" title="${esc(st.title)}"><i></i>${esc(st.text)}</span>
        </div>`;
      })
      .join('')}
      <div class="svc-foot"><a class="lnk" data-svc-edit="new"><i class="codicon codicon-add"></i> Add service</a><a class="lnk" data-svc-check="1"><i class="codicon codicon-refresh"></i> Check now</a></div>`;
  const prop = s.servicesProposed ?? [];
  if (prop.length)
    return `<div class="svc-prop"><b>${prop.length} service${prop.length === 1 ? '' : 's'} found in this repo</b>
      ${prop.map((p) => `<div class="svc-prop-row"><i class="codicon codicon-${kindIcon(serviceKind(p))}"></i><span><b>${esc(p.name)}</b><small>${esc([p.deploy?.workflow ? `ships with "${p.deploy.workflow}"` : p.deploy?.type, p.health?.url, p.db ? `from ${p.db.env}` : ''].filter(Boolean).join(' · '))}</small></span></div>`).join('')}
      <div class="svc-foot"><button class="btn xs primary" data-svc-edit="setup">Review &amp; set up</button><a class="lnk" data-svc-edit="new">or add one yourself</a></div></div>`;
  return null;
}

// ───────── editor popup
let editing: { mode: 'one' | 'setup'; index: number | 'new'; draft: ServiceConfig; picks: boolean[] } | undefined;

export function startServiceEdit(which: string, s: MissionState) {
  if (which === 'setup') {
    editing = { mode: 'setup', index: 'new', draft: { name: '' }, picks: (s.servicesProposed ?? []).map(() => true) };
    return;
  }
  const i = which === 'new' ? 'new' : Number(which);
  const cfg = i === 'new' ? { name: '' } : (s.services?.[i]?.config ?? { name: '' });
  editing = { mode: 'one', index: i, draft: JSON.parse(JSON.stringify(cfg)), picks: [] };
}

export const serviceEditTitle = () => (editing?.mode === 'setup' ? 'Set up services' : editing?.index === 'new' ? 'Add a service' : `Service · ${editing?.draft.name ?? ''}`);

const field = (id: string, label: string, value: string | number | undefined, hint = '', type = 'text', ph = '') =>
  `<label class="sv-f"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input id="${id}" type="${type}" value="${esc(value ?? '')}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false" /></label>`;

export function serviceEditBody(s: MissionState): string {
  if (!editing) return '';
  if (editing.mode === 'setup') {
    const prop = s.servicesProposed ?? [];
    return `<p class="cn-lead">Found in this repo. Keep the ones you want; you can edit each one afterwards (click its row).</p>
      ${prop
        .map(
          (p, i) => `<label class="svc-pick"><input type="checkbox" data-svc-pick="${i}" ${editing!.picks[i] ? 'checked' : ''}/><span><b>${esc(p.name)}</b>
          ${p.deploy ? `<small>ships with: ${esc(p.deploy.workflow ? `GitHub workflow "${p.deploy.workflow}"${p.deploy.branch ? ` on ${p.deploy.branch}` : ''}` : p.deploy.type)}</small>` : ''}
          ${p.health ? `<small>lives at: ${esc(p.health.url)}${p.health.contains ? ` (must contain "${esc(p.health.contains)}")` : ''}</small>` : ''}
          ${p.db ? `<small>database: ${esc(s.dbEnvs?.find((x) => x.name === p.db!.env)?.target ?? '')} via ${esc(p.db.env)} (only the variable name is saved)</small>` : ''}
          <small class="dim">found in ${esc(p.why.join(', '))}</small></span></label>`,
        )
        .join('')}
      <div class="cn-foot"><a class="lnk" data-svc-edit="new">+ add a custom one</a><a class="btn primary" data-svc-save="setup">Save services</a></div>`;
  }
  const d = editing.draft;
  const linkText = (d.links ?? []).map((l) => `${l.label} | ${l.url}`).join('\n');
  return `<div id="sv-live" class="sv-live"></div>
    <div class="sv-row">${field('sv-name', 'Name', d.name, '', 'text', 'API server')}
    <label class="sv-f"><span>Type<small>sets the icon</small></span><select id="sv-kind">${SERVICE_KINDS.map(([v, l]) => `<option value="${v}" ${serviceKind(d) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <div class="sv-sec"><b><i class="codicon codicon-rocket"></i> Ships with</b> <small class="dim">did my change ship?</small></div>
    <label class="sv-f"><span>Pipeline</span><select id="sv-dtype">${DEPLOY_TYPES.map(([v, l]) => `<option value="${v}" ${(d.deploy?.type ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${field('sv-wf', 'Workflow name', d.deploy?.workflow, 'as shown in GitHub Actions, or the file name', 'text', 'Deploy via PM2')}
    ${field('sv-branch', 'Branch', d.deploy?.branch, 'optional', 'text', 'main')}
    ${field('sv-proj', 'Site / project id', d.deploy?.project, 'Netlify / Vercel / Render; connect the platform first', 'text', '')}
    <div class="sv-sec"><b><i class="codicon codicon-pulse"></i> Lives at</b> <small class="dim">is it up right now?</small></div>
    ${field('sv-url', 'Health URL', d.health?.url, 'any URL; checked on an interval', 'url', 'https://api.example.com/health')}
    <div class="sv-row">${field('sv-expect', 'Expect status', d.health?.expect ?? 200, '', 'number')}${field('sv-every', 'Every (s)', d.health?.every ?? 60, '', 'number')}</div>
    ${field('sv-contains', 'Response must contain', d.health?.contains, 'optional, e.g. healthy', 'text', '')}
    <div class="sv-sec"><b><i class="codicon codicon-database"></i> Database</b> <small class="dim">can it reach its data?</small></div>
    <label class="sv-f"><span>Connection variable<small>the name in .env; its value (with the password) stays there</small></span><input id="sv-db" list="sv-db-list" value="${esc(d.db?.env ?? '')}" placeholder="${esc(s.dbEnvs?.[0]?.name ?? 'DATABASE_URL')}" autocomplete="off" spellcheck="false" /></label>
    <datalist id="sv-db-list">${(s.dbEnvs ?? []).map((x) => `<option value="${esc(x.name)}">${esc(`${x.kind} · ${x.target} (${x.file})`)}</option>`).join('')}</datalist>
    <p class="sv-note dim">${s.dbEnvs?.length ? `Found: ${s.dbEnvs.map((x) => `<b>${esc(x.name)}</b> (${esc(x.kind)})`).join(', ')}. ` : ''}Any engine: postgres://, mysql://, mongodb(+srv)://, redis://, sqlserver://, a Supabase URL, DB_HOST + DB_PORT, or a SQLite file. Checks the server answers (no login); for a full login test use a custom check like <code>psql "$DATABASE_URL" -c "select 1"</code>.</p>
    <div class="sv-sec"><b><i class="codicon codicon-terminal"></i> Custom check</b> <small class="dim">anything else (exit 0 = up)</small></div>
    ${field('sv-cmd', 'Command', d.check?.command, 'runs in the project folder with its .env loaded; trusted workspaces only', 'text', 'ssh vm "pm2 jlist" | grep online')}
    ${field('sv-cevery', 'Every (s)', d.check?.every ?? 300, '', 'number')}
    <label class="sv-f"><span>Links<small>one per line: Label | https://…</small></span><textarea id="sv-links" rows="2" spellcheck="false">${esc(linkText)}</textarea></label>
    <div class="err sv-err" id="sv-err" hidden></div>
    <div class="cn-foot">${editing.index === 'new' ? '<span></span>' : `<a class="lnk bad" data-svc-remove="${editing.index}">Remove</a>`}<a class="btn primary" data-svc-save="one">Save</a></div>`;
}

/** The live status at the top of the editor, updated without touching the form. */
export function serviceEditLive(s: MissionState) {
  const el = document.getElementById('sv-live');
  if (!el || !editing || editing.mode !== 'one' || editing.index === 'new') return;
  const v = s.services?.[editing.index];
  if (!v) return;
  const spark = (p?: ServiceProbe) =>
    p ? `<span class="sv-hist" title="last ${p.history.length} checks">${p.history.map((x) => `<i class="${x < 0 ? 'down' : ''}" style="height:${x < 0 ? 100 : Math.max(15, Math.min(100, (x / Math.max(...p.history, 1)) * 100))}%"></i>`).join('')}</span>` : '';
  const html = `${v.health ? `<div class="sv-lv">${probeChip('health', v.health, v.config.health!.url)}${spark(v.health)}<span class="dim">${v.health ? `${v.health.uptime}% up · checked ${ago(new Date(v.health.checkedAt).toISOString())}` : ''}</span></div>` : ''}
    ${v.config.deploy ? `<div class="sv-lv">${deployChip(v.deploy, v.config)}${v.deploy?.url ? `<a class="lnk" data-url="${esc(v.deploy.url)}">open run ↗</a>` : ''}</div>` : ''}
    ${v.config.db ? `<div class="sv-lv">${dbChip(v)}${spark(v.db)}<span class="dim">${esc(v.dbInfo?.target ?? '')}</span></div>` : ''}
    ${v.check ? `<div class="sv-lv">${probeChip('check', v.check, v.config.check!.command)}${spark(v.check)}</div>` : ''}`;
  if (el.innerHTML !== html) el.innerHTML = html;
}

function val(id: string) {
  return ((document.getElementById(id) as HTMLInputElement | null)?.value ?? '').trim();
}

/** Save from the editor: returns the full list to store, or an error to show. */
export function serviceSave(kind: string, s: MissionState): { services?: ServiceConfig[]; error?: string } {
  const current = (s.services ?? []).map((x) => x.config);
  if (kind === 'setup') {
    const picked = (s.servicesProposed ?? []).filter((_, i) => editing?.picks[i]).map(({ why, ...cfg }) => cfg);
    return { services: [...current, ...picked] };
  }
  const name = val('sv-name');
  if (!name) return { error: 'Give the service a name.' };
  const type = val('sv-dtype') as NonNullable<ServiceConfig['deploy']>['type'] | '';
  const url = val('sv-url');
  if (url && !/^https?:\/\//.test(url)) return { error: 'The health URL must start with http:// or https://' };
  const cfg: ServiceConfig = { name };
  const svKind = val('sv-kind') as NonNullable<ServiceConfig['kind']>;
  if (svKind) cfg.kind = svKind;
  if (type) cfg.deploy = { type, workflow: val('sv-wf') || undefined, branch: val('sv-branch') || undefined, project: val('sv-proj') || undefined, team: editing?.draft.deploy?.team };
  if (type === 'github-workflow' && !cfg.deploy?.workflow) return { error: 'Which workflow ships it? Use its name in GitHub Actions.' };
  if (url) cfg.health = { url, expect: Number(val('sv-expect')) || 200, contains: val('sv-contains') || undefined, every: Number(val('sv-every')) || 60, headers: editing?.draft.health?.headers };
  const dbEnv = val('sv-db');
  if (dbEnv && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(dbEnv)) return { error: 'Database: enter the variable NAME (e.g. DATABASE_URL), not its value. The connection string stays in .env.' };
  if (dbEnv) cfg.db = { env: dbEnv, every: editing?.draft.db?.every };
  if (val('sv-cmd')) cfg.check = { command: val('sv-cmd'), every: Number(val('sv-cevery')) || 300 };
  const links = val('sv-links')
    .split('\n')
    .map((l) => l.split('|').map((x) => x.trim()))
    .filter(([l, u]) => l && u);
  if (links.length) cfg.links = links.map(([label, url2]) => ({ label, url: url2 }));
  if (!cfg.deploy && !cfg.health && !cfg.check && !cfg.db) return { error: 'Add at least one: a pipeline, a health URL, a database or a custom check.' };
  const next = [...current];
  if (editing?.index === 'new') next.push(cfg);
  else next[editing!.index as number] = cfg;
  return { services: next };
}

export function serviceRemove(i: number, s: MissionState): ServiceConfig[] {
  return (s.services ?? []).map((x) => x.config).filter((_, j) => j !== i);
}

export function servicePick(i: number, on: boolean) {
  if (editing) editing.picks[i] = on;
}

export const saveServices = (services: ServiceConfig[]) => post({ type: 'services', op: 'save', services });
