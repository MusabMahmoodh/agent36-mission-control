import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { http, mapLimit, toHealth } from '../util';
import type { Deployment } from '../shared/types';

export interface Choice {
  id: string;
  label: string;
  detail?: string;
  /** linked Git repository (owner/name), when the platform reports it */
  repo?: string;
}

export interface TokenDeployProvider {
  id: 'vercel' | 'netlify' | 'render';
  name: string;
  tokenUrl: string;
  consoleUrl: string;
  /** Exactly what to click on the token page (shown before the token prompt). */
  tokenSteps: string;
  /** Tokens look like this (validation hint), e.g. "nfp_". */
  tokenPrefix?: string;
  /** A token the platform's own CLI already saved (`netlify login`, `vercel login`), so no web page is needed. */
  cliToken?(): string | undefined;
  /** optional scope selection (e.g. Vercel teams) */
  listScopes?(token: string): Promise<Choice[]>;
  listProjects(token: string, scope?: string): Promise<Choice[]>;
  deployments(token: string, project?: string, scope?: string): Promise<Deployment[]>;
}

const PROD = /^(prod|production|main|master|live)$/i;

function readJson(files: string[]): any {
  for (const f of files) {
    try {
      if (f && fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      /* unreadable */
    }
  }
  return undefined;
}

// ───────────────────────── Vercel
const vercel: TokenDeployProvider = {
  id: 'vercel',
  name: 'Vercel',
  tokenUrl: 'https://vercel.com/account/tokens',
  consoleUrl: 'https://vercel.com/dashboard',
  tokenSteps: '1. On the Tokens page, click "Create Token".\n2. Name it "Mission Control", pick the account or team, choose an expiration.\n3. Click Create, copy the token and paste it in the next box.',
  cliToken: () => readJson([path.join(process.env.APPDATA ?? '', 'com.vercel.cli', 'Data', 'auth.json'), path.join(os.homedir(), '.local', 'share', 'com.vercel.cli', 'auth.json'), path.join(os.homedir(), 'Library', 'Application Support', 'com.vercel.cli', 'auth.json')])?.token,
  async listScopes(token) {
    const j: any = await http('https://api.vercel.com/v2/teams?limit=50', { Authorization: `Bearer ${token}` });
    return [{ id: '', label: 'Personal account' }, ...(j.teams || []).map((t: any) => ({ id: t.id, label: t.name || t.slug, detail: t.slug }))];
  },
  async listProjects(token, team) {
    const q = new URLSearchParams({ limit: '100' });
    if (team) q.set('teamId', team);
    const j: any = await http(`https://api.vercel.com/v9/projects?${q}`, { Authorization: `Bearer ${token}` });
    return (j.projects || []).map((p: any) => ({ id: p.id, label: p.name, detail: p.framework || '' }));
  },
  async deployments(token, project, team) {
    const q = new URLSearchParams({ limit: '12' });
    if (project) q.set('projectId', project);
    if (team) q.set('teamId', team);
    const j: any = await http(`https://api.vercel.com/v6/deployments?${q}`, { Authorization: `Bearer ${token}` });
    return (j.deployments || []).map((d: any): Deployment => {
      const state = d.state || d.readyState;
      return {
        id: d.uid,
        project: d.name,
        env: d.target || 'preview',
        isProduction: d.target === 'production',
        status: toHealth(state),
        statusText: String(state || '').toLowerCase(),
        createdAt: new Date(d.created || d.createdAt).toISOString(),
        commit: d.meta?.githubCommitSha?.slice(0, 7) || d.meta?.gitlabCommitSha?.slice(0, 7),
        message: d.meta?.githubCommitMessage || d.meta?.gitlabCommitMessage,
        url: d.url ? `https://${d.url}` : undefined,
        inspectUrl: d.inspectorUrl,
      };
    });
  },
};

// ───────────────────────── Netlify
const netlifyDeploy = (d: any): Deployment => ({
  id: d.id,
  project: d.name || d.site_id,
  env: d.context || d.branch || 'deploy',
  isProduction: d.context === 'production',
  status: toHealth(d.state),
  statusText: d.state,
  createdAt: d.created_at,
  commit: d.commit_ref?.slice(0, 7),
  message: d.title || d.error_message,
  url: d.deploy_ssl_url || d.ssl_url,
  inspectUrl: d.admin_url ? `${d.admin_url}/deploys/${d.id}` : undefined,
});

const netlify: TokenDeployProvider = {
  id: 'netlify',
  name: 'Netlify',
  tokenUrl: 'https://app.netlify.com/user/applications#personal-access-tokens',
  tokenSteps: '1. On the page that opens, find "Personal access tokens" (not "OAuth applications") and click "New access token".\n2. Description: "Mission Control". Expiration: your choice.\n3. Click "Generate token", copy it (it starts with nfp_) and paste it in the next box.',
  tokenPrefix: 'nfp_',
  cliToken() {
    const j = readJson([path.join(process.env.APPDATA ?? '', 'netlify', 'Config', 'config.json'), path.join(os.homedir(), '.config', 'netlify', 'config.json'), path.join(os.homedir(), 'Library', 'Preferences', 'netlify', 'config.json'), path.join(os.homedir(), '.netlify', 'config.json')]);
    const u = j?.users?.[j?.userId];
    return u?.auth?.token || undefined;
  },
  consoleUrl: 'https://app.netlify.com',
  async listProjects(token) {
    const sites: any[] = await http('https://api.netlify.com/api/v1/sites?per_page=100', { Authorization: `Bearer ${token}` });
    return sites.map((s) => ({ id: s.id, label: s.name, detail: s.ssl_url || s.url, repo: String(s.build_settings?.repo_path || s.build_settings?.repo_url || '').replace(/^https?:\/\/[^/]+\//, '').replace(/\.git$/, '') || undefined }));
  },
  async deployments(token, project) {
    const H = { Authorization: `Bearer ${token}` };
    if (project) {
      const d: any[] = await http(`https://api.netlify.com/api/v1/sites/${project}/deploys?per_page=12`, H);
      return d.map(netlifyDeploy);
    }
    const sites: any[] = await http('https://api.netlify.com/api/v1/sites?per_page=6&sort_by=updated_at', H);
    const all = await mapLimit(sites.slice(0, 6), 3, (s) =>
      http<any[]>(`https://api.netlify.com/api/v1/sites/${s.id}/deploys?per_page=3`, H).catch(() => []),
    );
    return all.flat().map(netlifyDeploy).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12);
  },
};

// ───────────────────────── Render
const render: TokenDeployProvider = {
  id: 'render',
  name: 'Render',
  tokenUrl: 'https://dashboard.render.com/u/settings#api-keys',
  tokenSteps: '1. On Account Settings, find "API Keys" and click "Create API Key".\n2. Name it "Mission Control".\n3. Copy the key (it starts with rnd_) and paste it in the next box.',
  tokenPrefix: 'rnd_',
  consoleUrl: 'https://dashboard.render.com',
  async listProjects(token) {
    const j: any[] = await http('https://api.render.com/v1/services?limit=100', { Authorization: `Bearer ${token}`, Accept: 'application/json' });
    return j.map((x) => x.service).map((s: any) => ({ id: s.id, label: s.name, detail: s.type }));
  },
  async deployments(token, project) {
    const H = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    let services: { id: string; name: string; url?: string }[];
    if (project) {
      const s: any = await http(`https://api.render.com/v1/services/${project}`, H);
      services = [{ id: s.id, name: s.name, url: s.dashboardUrl }];
    } else {
      const j: any[] = await http('https://api.render.com/v1/services?limit=6', H);
      services = j.map((x) => ({ id: x.service.id, name: x.service.name, url: x.service.dashboardUrl }));
    }
    const per = await mapLimit(services, 3, async (s) => {
      const ds: any[] = await http(`https://api.render.com/v1/services/${s.id}/deploys?limit=${project ? 12 : 3}`, H).catch(() => []);
      return ds.map((x) => x.deploy).map(
        (d: any): Deployment => ({
          id: d.id,
          project: s.name,
          env: d.trigger || 'deploy',
          isProduction: true,
          status: toHealth(d.status),
          statusText: d.status,
          createdAt: d.createdAt,
          commit: d.commit?.id?.slice(0, 7),
          message: d.commit?.message?.split('\n')[0],
          inspectUrl: s.url ? `${s.url}/deploys/${d.id}` : undefined,
        }),
      );
    });
    return per.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12);
  },
};

export const TOKEN_PROVIDERS: Record<string, TokenDeployProvider> = { vercel, netlify, render };
export { PROD };
