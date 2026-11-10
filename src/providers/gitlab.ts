import { http, mapLimit, toHealth } from '../util';
import type { Deployment, PullRequest } from '../shared/types';

const BOT_RE = /bot|copilot|claude|devin|codex|duo|agent/i;

function h(token: string) {
  return { 'PRIVATE-TOKEN': token, 'User-Agent': 'agent36-mission-control' };
}

export async function gitlabMRs(host: string, token: string, project: string): Promise<PullRequest[]> {
  const base = `${host}/api/v4/projects/${encodeURIComponent(project)}`;
  const mrs: any[] = await http(`${base}/merge_requests?state=opened&per_page=15&order_by=updated_at`, h(token));
  return mapLimit(mrs.slice(0, 12), 4, async (m): Promise<PullRequest> => {
    const [pipes, approvals] = await Promise.all([
      http<any[]>(`${base}/merge_requests/${m.iid}/pipelines?per_page=1`, h(token)).catch(() => []),
      http<any>(`${base}/merge_requests/${m.iid}/approvals`, h(token)).catch(() => undefined),
    ]);
    const pipe = pipes[0];
    const approved = (approvals?.approved_by || []).length;
    const reviewers = (m.reviewers || []).length;
    const author = m.author?.username ?? '?';
    return {
      id: String(m.id),
      number: m.iid,
      title: m.title,
      author,
      isBot: m.author?.bot === true || BOT_RE.test(author),
      url: m.web_url,
      branch: m.source_branch,
      draft: !!(m.draft || m.work_in_progress),
      ci: pipe ? toHealth(pipe.status) : 'unknown',
      ciSummary: pipe ? `pipeline ${pipe.status}` : 'no pipeline',
      reviews: approved ? `${approved} approved` : reviewers ? `${reviewers} reviewers` : 'no reviews',
      reviewState: approved ? 'approved' : reviewers ? 'pending' : 'none',
      updatedAt: m.updated_at,
    };
  });
}

export async function gitlabPipelines(host: string, token: string, project: string): Promise<Deployment[]> {
  const base = `${host}/api/v4/projects/${encodeURIComponent(project)}`;
  const pipes: any[] = await http(`${base}/pipelines?per_page=12`, h(token));
  return pipes.map((p) => ({
    id: String(p.id),
    project: `pipeline #${p.id}`,
    env: p.ref,
    isProduction: ['main', 'master', 'production', 'prod'].includes(p.ref),
    status: toHealth(p.status),
    statusText: p.status,
    createdAt: p.created_at,
    commit: p.sha?.slice(0, 7),
    message: p.source,
    inspectUrl: p.web_url,
  }));
}

export async function gitlabValidate(host: string, token: string): Promise<string> {
  const u: any = await http(`${host}/api/v4/user`, h(token));
  return u.username;
}
