import type { MissionState } from '../src/shared/types';
import { esc, post } from './core';

/**
 * "Connect Netlify / Vercel / Render": a step-by-step popup instead of a chain of VS Code prompts.
 *   how   → reuse the platform CLI's login or a saved token, or make a new token
 *   token → exactly what to click on the token page (with a sketch of it), paste, verify
 *   scope → team / account, when there are several
 *   site  → pick the site this repo deploys to (the one built from this repo is suggested)
 * The token goes from here to the extension only, which keeps it in VS Code's SecretStorage.
 */

type Step = 'pick' | 'how' | 'token' | 'scope' | 'site' | 'done';
interface Site {
  id: string;
  label: string;
  detail?: string;
  repo?: string;
}

const P: Record<string, { name: string; url: string; prefix?: string; page: string; button: string; sketch: string[]; steps: string[] }> = {
  netlify: {
    name: 'Netlify',
    url: 'https://app.netlify.com/user/applications#personal-access-tokens',
    prefix: 'nfp_',
    page: 'User settings → Applications',
    button: 'New access token',
    sketch: ['OAuth applications', 'Personal access tokens', 'Authorized applications'],
    steps: ['Find the <b>Personal access tokens</b> box (not <i>OAuth applications</i>) and click <b>New access token</b>.', 'Description: <code>Mission Control</code>. Expiration: your choice.', 'Click <b>Generate token</b> and copy it. It starts with <code>nfp_</code>.'],
  },
  vercel: {
    name: 'Vercel',
    url: 'https://vercel.com/account/tokens',
    page: 'Account Settings → Tokens',
    button: 'Create Token',
    sketch: ['Create Token'],
    steps: ['Click <b>Create Token</b>.', 'Name: <code>Mission Control</code>. Scope: your account or team. Pick an expiration.', 'Click <b>Create</b> and copy the token.'],
  },
  render: {
    name: 'Render',
    url: 'https://dashboard.render.com/u/settings#api-keys',
    prefix: 'rnd_',
    page: 'Account Settings → API Keys',
    button: 'Create API Key',
    sketch: ['API Keys'],
    steps: ['Find <b>API Keys</b> and click <b>Create API Key</b>.', 'Name: <code>Mission Control</code>.', 'Copy the key. It starts with <code>rnd_</code>.'],
  },
};

let st: {
  provider?: string;
  step: Step;
  busy?: string;
  error?: string;
  scopes: { id: string; label: string; detail?: string }[];
  scope?: string;
  sites: Site[];
  site?: string; // '' = all sites
  q: string;
  repo?: string;
  remote?: string;
  label?: string;
} = { step: 'pick', scopes: [], sites: [], q: '' };

export function startConnect(provider?: string) {
  st = { step: provider && P[provider] ? 'how' : 'pick', provider: provider && P[provider] ? provider : undefined, scopes: [], sites: [], q: '' };
}

export const connectTitle = () => (st.provider ? `Connect ${P[st.provider].name}` : 'Connect a deployment platform');

const dots = () => {
  const order: Step[] = ['how', 'token', 'site', 'done'];
  const at = st.step === 'scope' ? 2 : Math.max(0, order.indexOf(st.step));
  return st.provider ? `<span class="cn-dots">${order.map((_, i) => `<i class="${i < at ? 'done' : i === at ? 'on' : ''}"></i>`).join('')}</span>` : '';
};

export function connectHead() {
  return `<i class="codicon codicon-plug"></i><b>${esc(connectTitle())}</b>${dots()}`;
}

function sketch(p: (typeof P)[string]) {
  return `<div class="cn-sketch" aria-hidden="true"><div class="cn-sk-bar"><i></i><i></i><i></i><span>${esc(p.page)}</span></div>${p.sketch
    .map((title) => {
      const hit = title === 'Personal access tokens' || p.sketch.length === 1;
      return `<div class="cn-sk-box ${hit ? 'hit' : ''}"><b>${esc(title)}</b>${hit ? `<span class="cn-sk-btn">${esc(p.button)}</span><span class="cn-sk-arrow">← click this</span>` : '<span class="cn-sk-dim"></span>'}</div>`;
    })
    .join('')}</div>`;
}

function siteMatches(x: Site) {
  const name = (st.repo ?? '').toLowerCase();
  const remote = (st.remote ?? '').toLowerCase();
  return (!!remote && (x.repo ?? '').toLowerCase().endsWith(remote.split('/').pop() ?? '\0') && (x.repo ?? '').toLowerCase().includes(remote.split('/')[0])) || (!!name && x.label.toLowerCase() === name);
}

export function connectBody(s: MissionState) {
  const p = st.provider ? P[st.provider] : undefined;
  const err = st.error ? `<div class="err">⚠ ${esc(st.error)}</div>` : '';
  const busy = (label: string) => (st.busy === label ? '<span class="cn-spin"></span>' : '');
  if (!p || st.step === 'pick')
    return `<p class="cn-lead">Where does this project deploy?</p><div class="cn-grid">${Object.entries(P)
      .map(([id, x]) => `<a class="cn-card" data-cn="provider" data-v="${id}"><b>${esc(x.name)}</b><small>${s.deploySuggest?.id === id ? `<span class="ok">● this repo has ${esc(s.deploySuggest.file)}</span>` : 'API token'}</small></a>`)
      .join('')}<a class="cn-card" data-cmd="agent36.connectDeploy" data-args='["github-actions"]'><b>GitHub Actions</b><small>uses your GitHub sign-in</small></a><a class="cn-card" data-cmd="agent36.connectDeploy" data-args='["gitlab-ci"]'><b>GitLab CI</b><small>uses your GitLab token</small></a></div>`;
  const auth = s.deployAuth?.[st.provider!] ?? { saved: false, cli: false };
  if (st.step === 'how')
    return `${err}<p class="cn-lead">Mission Control reads your ${esc(p.name)} deploys (status, commit, links) with a personal access token. Pick the quickest way:</p>
      ${auth.cli ? `<a class="cn-opt rec" data-cn="use" data-v="cli"><i class="codicon codicon-terminal"></i><span><b>Use your ${esc(p.name)} CLI login</b><small>You are already signed in on this machine. Nothing to copy.</small></span>${busy('cli')}</a>` : ''}
      ${auth.saved ? `<a class="cn-opt ${auth.cli ? '' : 'rec'}" data-cn="use" data-v="saved"><i class="codicon codicon-key"></i><span><b>Use the token you saved earlier</b><small>From another project on this machine.</small></span>${busy('saved')}</a>` : ''}
      <a class="cn-opt ${auth.cli || auth.saved ? '' : 'rec'}" data-cn="step" data-v="token"><i class="codicon codicon-add"></i><span><b>Create a token</b><small>About a minute, on ${esc(p.name)}'s website. We'll guide you.</small></span></a>`;
  if (st.step === 'token')
    return `${err}<ol class="cn-steps">
        <li><b>Open the token page.</b> ${`<a class="btn xs primary" data-cn="open">Open ${esc(p.name)} token page ↗</a>`}<div class="dim">${esc(p.page)}</div></li>
        ${p.steps.map((x) => `<li>${x}</li>`).join('')}
        <li><b>Paste it here</b> and click Verify:
          <div class="cn-row"><input id="cn-token" type="password" autocomplete="off" spellcheck="false" placeholder="${p.prefix ? `${p.prefix}…` : 'token'}" /><a class="btn xs primary" data-cn="verify">Verify ${busy('verify')}</a></div>
          <div class="cn-warn dim" id="cn-warn"></div>
        </li>
      </ol>
      ${sketch(p)}
      <div class="cn-foot"><a class="lnk" data-cn="step" data-v="how">← back</a><span class="dim"><i class="codicon codicon-lock"></i> Stored in VS Code's secure storage, never in a file.</span></div>`;
  if (st.step === 'scope')
    return `${err}<p class="cn-lead">Which ${esc(p.name)} team or account?</p>${st.scopes
      .map((x) => `<a class="cn-opt" data-cn="scope" data-v="${esc(x.id)}"><i class="codicon codicon-organization"></i><span><b>${esc(x.label)}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</span>${st.busy === `scope:${x.id}` ? '<span class="cn-spin"></span>' : ''}</a>`)
      .join('')}`;
  if (st.step === 'site') {
    const sorted = [...st.sites].sort((a, b) => Number(siteMatches(b)) - Number(siteMatches(a)) || a.label.localeCompare(b.label));
    const pick = st.site ?? sorted.find(siteMatches)?.id ?? '';
    return `${err}<p class="cn-lead">✓ Token works. Which site does <b>${esc(st.repo ?? 'this repo')}</b> deploy to?</p>
      <input id="cn-q" class="sess-q cn-q" placeholder="Search ${st.sites.length} sites…" autocomplete="off" />
      <div class="cn-sites" id="cn-sites">
        ${sorted
          .map(
            (x) => `<a class="cn-site ${x.id === pick ? 'on' : ''}" data-cn="site" data-v="${esc(x.id)}" data-name="${esc(`${x.label} ${x.detail ?? ''} ${x.repo ?? ''}`.toLowerCase())}"><i class="codicon codicon-${x.id === pick ? 'pass-filled' : 'circle-large-outline'}"></i><span><b>${esc(x.label)}${siteMatches(x) ? ' <span class="spill ok">this repo</span>' : ''}</b><small>${esc(x.repo ?? x.detail ?? '')}</small></span></a>`,
          )
          .join('')}
        <a class="cn-site ${pick === '' ? 'on' : ''}" data-cn="site" data-v="" data-name="all"><i class="codicon codicon-${pick === '' ? 'pass-filled' : 'circle-large-outline'}"></i><span><b>All sites</b><small>Show deploys from every site</small></span></a>
      </div>
      <div class="cn-foot"><a class="lnk" data-cn="step" data-v="how">← back</a><a class="btn primary" data-cn="save" data-v="${esc(pick)}">Connect ${busy('save')}</a></div>`;
  }
  return `<div class="cn-done"><i class="codicon codicon-pass-filled"></i><b>${esc(st.label ?? p.name)} connected</b><span class="dim">Deploys appear in the Deployments card: building, live or failed, with links to the site and the log. Failed deploys also land in Notifications.</span><a class="btn xs" data-pop-close="1">Done</a></div>`;
}

/** Keep the site search box and filter as they were after a redraw. */
export function afterConnectRender() {
  const q = document.getElementById('cn-q') as HTMLInputElement | null;
  if (q && q.value !== st.q) q.value = st.q;
  filterSites();
}

function filterSites() {
  const q = st.q.trim().toLowerCase();
  for (const el of document.querySelectorAll<HTMLElement>('#cn-sites .cn-site')) el.hidden = !!q && !(el.dataset.name ?? '').includes(q);
}

export function connectInput(t: HTMLInputElement) {
  if (t.id === 'cn-q') {
    st.q = t.value;
    filterSites();
  } else if (t.id === 'cn-token') {
    const p = st.provider ? P[st.provider] : undefined;
    const v = t.value.trim();
    const w = document.getElementById('cn-warn');
    if (w) w.textContent = p?.prefix && v && !v.startsWith(p.prefix) ? `${p.name} tokens start with ${p.prefix}. Check you copied the token itself.` : '';
  }
}

/** Clicks inside the popup. Returns true when the popup should redraw. */
export function connectAct(action: string, v: string | undefined): boolean {
  const p = st.provider ? P[st.provider] : undefined;
  st.error = undefined;
  switch (action) {
    case 'provider':
      startConnect(v);
      return true;
    case 'step':
      st.step = v as Step;
      return true;
    case 'open':
      if (p) post({ type: 'openUrl', url: p.url });
      return false;
    case 'use':
      st.busy = v;
      post({ type: 'deployConnect', op: 'verify', provider: st.provider!, use: v as 'cli' | 'saved' });
      return true;
    case 'verify': {
      const token = (document.getElementById('cn-token') as HTMLInputElement | null)?.value.trim();
      if (!token) {
        st.error = 'Paste the token first.';
        return true;
      }
      st.busy = 'verify';
      post({ type: 'deployConnect', op: 'verify', provider: st.provider!, token });
      return true;
    }
    case 'scope':
      st.scope = v || undefined;
      st.busy = `scope:${v}`;
      post({ type: 'deployConnect', op: 'projects', provider: st.provider!, scope: v });
      return true;
    case 'site':
      st.site = v ?? '';
      return true;
    case 'save': {
      const site = st.sites.find((x) => x.id === v);
      st.busy = 'save';
      post({ type: 'deployConnect', op: 'save', provider: st.provider!, project: v || undefined, projectLabel: site?.label, scope: st.scope });
      return true;
    }
  }
  return false;
}

/** Replies from the extension. */
export function onConnectReply(m: any) {
  if (m.provider !== st.provider) return;
  st.busy = undefined;
  if (!m.ok) {
    st.error = m.error || 'Something went wrong.';
    return;
  }
  if (m.op === 'verify') {
    st.repo = m.repo;
    st.remote = m.remote;
    if (m.scopes?.length) {
      st.scopes = m.scopes;
      st.step = 'scope';
    } else {
      st.sites = m.projects ?? [];
      st.step = 'site';
    }
  } else if (m.op === 'projects') {
    st.sites = m.projects ?? [];
    st.step = 'site';
  } else if (m.op === 'save') {
    st.label = m.label;
    st.step = 'done';
  }
}
