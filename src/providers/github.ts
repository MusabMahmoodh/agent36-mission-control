import * as vscode from 'vscode';
import { http, mapLimit, toHealth } from '../util';
import type { Deployment, Health, PullRequest } from '../shared/types';

const API = 'https://api.github.com';
const BOT_RE = /\[bot\]|copilot|claude|devin|codex|cursor|sweep|jules|agent/i;

export async function githubToken(interactive: boolean): Promise<string | undefined> {
  try {
    const s = interactive
      ? await vscode.authentication.getSession('github', ['repo'], { createIfNone: true })
      : await vscode.authentication.getSession('github', ['repo'], { silent: true });
    return s?.accessToken;
  } catch {
    return undefined;
  }
}

function headers(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'agent36-mission-control',
  };
}

function summarizeChecks(runs: any[]): { ci: Health; summary: string } {
  if (!runs.length) return { ci: 'unknown', summary: 'no checks' };
  let fail = 0, running = 0, ok = 0;
  for (const r of runs) {
    if (r.status !== 'completed') running++;
    else if (['failure', 'timed_out', 'action_required', 'startup_failure'].includes(r.conclusion)) fail++;
    else ok++;
  }
  if (fail) return { ci: 'fail', summary: `${fail} failing / ${runs.length}` };
  if (running) return { ci: 'running', summary: `${running} running / ${runs.length}` };
  return { ci: 'ok', summary: `${ok} passed` };
}

const loginCache = new Map<string, string>();
async function viewer(token: string): Promise<string | undefined> {
  if (loginCache.has(token)) return loginCache.get(token);
  try {
    const u: any = await http(`${API}/user`, headers(token));
    if (u?.login) loginCache.set(token, u.login);
    return u?.login;
  } catch {
    return undefined;
  }
}

const parentCache = new Map<string, string>();
/** The repository PRs are opened against: a fork's parent, else the repo itself, by its current (canonical) name. */
export async function githubParent(token: string, repo: string): Promise<string> {
  if (parentCache.has(repo)) return parentCache.get(repo)!;
  let out = repo;
  try {
    const r: any = await http(`${API}/repos/${repo}`, headers(token));
    // a fork resolves to its parent; any repo resolves to its current name (renamed repos redirect, but search does not)
    if (r?.fork && r.parent?.full_name) out = r.parent.full_name;
    else if (r?.full_name) out = r.full_name;
  } catch {
    /* keep */
  }
  parentCache.set(repo, out);
  return out;
}

/**
 * Open PRs. On your own repository: all of them. On a repository you don't own (an upstream
 * project with many contributors): yours and the ones waiting for your review, like GitHub's filters.
 */
export async function githubPRs(token: string, repo: string): Promise<PullRequest[]> {
  const h = headers(token);
  const me = await viewer(token);
  const owner = repo.split('/')[0];
  let prs: any[];
  if (me && owner.toLowerCase() !== me.toLowerCase()) {
    const q = (extra: string) => http<any>(`${API}/search/issues?q=${encodeURIComponent(`repo:${repo} is:pr is:open ${extra}`)}&sort=updated&order=desc&per_page=15`, h).then((r) => r.items ?? [], () => []);
    const [mine, review] = await Promise.all([q(`author:${me}`), q(`review-requested:${me}`)]);
    const seen = new Set<number>();
    const items = [...mine, ...review].filter((i: any) => !seen.has(i.number) && seen.add(i.number)).slice(0, 12);
    // search results lack the head commit: fetch each PR
    prs = (await mapLimit(items, 4, (i: any) => http<any>(`${API}/repos/${repo}/pulls/${i.number}`, h).catch(() => undefined))).filter(Boolean) as any[];
  } else {
    prs = await http(`${API}/repos/${repo}/pulls?state=open&per_page=15&sort=updated&direction=desc`, h);
  }
  return mapLimit(prs.slice(0, 12), 4, async (p): Promise<PullRequest> => {
    const [checks, reviews] = await Promise.all([
      http<any>(`${API}/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=60`, h).catch(() => ({ check_runs: [] })),
      http<any[]>(`${API}/repos/${repo}/pulls/${p.number}/reviews?per_page=50`, h).catch(() => []),
    ]);
    const { ci, summary } = summarizeChecks(checks.check_runs || []);
    const latest = new Map<string, string>();
    for (const r of reviews) if (r.state !== 'COMMENTED') latest.set(r.user?.login, r.state);
    const states = [...latest.values()];
    const requested = (p.requested_reviewers || []).length;
    let reviewState: PullRequest['reviewState'] = 'none';
    let reviewText = 'no reviews';
    if (states.includes('CHANGES_REQUESTED')) {
      reviewState = 'changes';
      reviewText = 'changes requested';
    } else if (states.includes('APPROVED')) {
      reviewState = 'approved';
      reviewText = `${states.filter((s) => s === 'APPROVED').length} approved`;
    } else if (requested) {
      reviewState = 'pending';
      reviewText = `${requested} requested`;
    }
    const author = p.user?.login ?? '?';
    return {
      id: String(p.id),
      number: p.number,
      title: p.title,
      author,
      isBot: p.user?.type === 'Bot' || BOT_RE.test(author) || /^(claude|copilot|codex|agent|cursor|devin)[/-]/i.test(p.head.ref),
      url: p.html_url,
      branch: p.head.ref,
      draft: !!p.draft,
      ci,
      ciSummary: summary,
      reviews: reviewText,
      reviewState,
      updatedAt: p.updated_at,
    };
  });
}

/** Runs of one workflow (by name or file name), newest first. */
export async function githubWorkflowRuns(token: string, repo: string, workflow: string, branch?: string): Promise<any[]> {
  const h = headers(token);
  const wf: any = await http(`${API}/repos/${repo}/actions/workflows?per_page=100`, h);
  const w = (wf.workflows || []).find((x: any) => x.name === workflow || String(x.path).endsWith(`/${workflow}`));
  if (!w) throw new Error(`Workflow "${workflow}" not found on GitHub`);
  const runs: any = await http(`${API}/repos/${repo}/actions/workflows/${w.id}/runs?per_page=10${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`, h);
  return runs.workflow_runs || [];
}

export async function githubActions(token: string, repo: string): Promise<Deployment[]> {
  const j: any = await http(`${API}/repos/${repo}/actions/runs?per_page=12`, headers(token));
  return (j.workflow_runs || []).map((r: any): Deployment => {
    const status: Health = r.status === 'completed' ? toHealth(r.conclusion) : toHealth(r.status);
    return {
      id: String(r.id),
      project: r.name,
      env: r.head_branch,
      isProduction: ['main', 'master', 'production', 'prod'].includes(r.head_branch),
      status,
      statusText: r.status === 'completed' ? r.conclusion : r.status,
      createdAt: r.created_at,
      commit: r.head_sha?.slice(0, 7),
      message: r.display_title,
      inspectUrl: r.html_url,
    };
  });
}
