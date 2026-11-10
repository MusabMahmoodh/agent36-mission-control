import * as vscode from 'vscode';
import type { AgentSession, ArchNode, DeployTarget, FileActivity, Health, InboxAction, InboxItem, PullRequest } from './shared/types';

const KEY = 'agent36.inbox.v1';
const MAX = 150;

/**
 * The attention queue: turns state changes (CI, deploys, agents, codebase) into actionable notifications.
 * Everything is diffed against the previous snapshot so only *transitions* notify.
 */
export class Inbox {
  items: InboxItem[];
  private prCi = new Map<string, Health>();
  private prReview = new Map<string, string>();
  private prSeen = new Set<string>();
  private prLoaded = false;
  private deploy = new Map<string, { id: string; status: Health }>();
  private deployLoaded = new Set<string>();
  private agent = new Map<string, string>();
  private agentLoaded = false;
  private modules?: Set<string>;
  private burst = new Map<string, number>();

  constructor(private memento: vscode.Memento, private onNew: (item: InboxItem) => void) {
    this.items = memento.get<InboxItem[]>(KEY, []);
  }

  get unread() {
    return this.items.filter((i) => !i.read).length;
  }

  private save() {
    void this.memento.update(KEY, this.items);
  }

  push(item: Omit<InboxItem, 'ts' | 'read'>) {
    const full: InboxItem = { ...item, ts: new Date().toISOString(), read: false };
    this.items = [full, ...this.items.filter((i) => i.id !== item.id)].slice(0, MAX);
    this.save();
    this.onNew(full);
  }

  op(op: 'read' | 'dismiss' | 'readAll' | 'clear', id?: string) {
    if (op === 'read') this.items = this.items.map((i) => (i.id === id ? { ...i, read: true } : i));
    if (op === 'dismiss') this.items = this.items.filter((i) => i.id !== id);
    if (op === 'readAll') this.items = this.items.map((i) => ({ ...i, read: true }));
    if (op === 'clear') this.items = [];
    this.save();
  }

  // ─────────────── pull requests / CI
  observePRs(prs: PullRequest[], provider: 'github' | 'gitlab') {
    const cli = provider === 'github';
    for (const p of prs) {
      const prev = this.prCi.get(p.id);
      const open: InboxAction = { label: 'Open PR', kind: 'url', value: p.url };
      if (p.ci === 'fail' && prev !== 'fail') {
        this.push({
          id: `ci:${p.id}`,
          severity: 'error',
          source: 'ci',
          title: `CI failing on #${p.number} ${p.title}`,
          detail: `${p.ciSummary} · ⎇ ${p.branch} · @${p.author}`,
          actions: [
            { label: 'Fix with agent', kind: 'fix', primary: true, prompt: ciPrompt(p, cli) },
            open,
          ],
        });
      } else if (prev === 'fail' && p.ci === 'ok') {
        this.push({ id: `ci:${p.id}`, severity: 'success', source: 'ci', title: `CI green again on #${p.number} ${p.title}`, detail: `⎇ ${p.branch}`, actions: [open] });
      }
      this.prCi.set(p.id, p.ci);

      const prevReview = this.prReview.get(p.id);
      if (p.reviewState === 'changes' && prevReview !== 'changes') {
        this.push({
          id: `review:${p.id}`,
          severity: 'warn',
          source: 'review',
          title: `Changes requested on #${p.number} ${p.title}`,
          detail: `⎇ ${p.branch}`,
          actions: [{ label: 'Address with agent', kind: 'fix', primary: true, prompt: reviewPrompt(p, cli) }, open],
        });
      } else if (p.reviewState === 'approved' && prevReview && prevReview !== 'approved' && this.prLoaded) {
        this.push({ id: `review:${p.id}`, severity: 'success', source: 'review', title: `#${p.number} approved — ready to merge`, detail: p.title, actions: [open] });
      }
      this.prReview.set(p.id, p.reviewState);

      if (this.prLoaded && !this.prSeen.has(p.id) && p.isBot) {
        this.push({ id: `pr:${p.id}`, severity: 'info', source: 'review', title: `Agent opened #${p.number} ${p.title}`, detail: `@${p.author} · ⎇ ${p.branch}`, actions: [{ ...open, label: 'Review PR', primary: true }] });
      }
      this.prSeen.add(p.id);
    }
    this.prLoaded = true;
  }

  // ─────────────── deployments
  observeDeploys(targets: DeployTarget[]) {
    for (const t of targets) {
      const d = t.deployments[0];
      if (!d) continue;
      const prev = this.deploy.get(t.key);
      const first = !this.deployLoaded.has(t.key);
      const changed = !prev || prev.id !== d.id || prev.status !== d.status;
      if (changed && d.status === 'fail') {
        this.push({
          id: `deploy:${t.key}:${d.id}`,
          severity: 'error',
          source: 'deploy',
          title: `Deploy failed — ${t.label}`,
          detail: `${d.env}${d.commit ? ` · ${d.commit}` : ''}${d.message ? ` · ${d.message}` : ''}`,
          actions: [
            { label: 'Fix with agent', kind: 'fix', primary: true, prompt: deployPrompt(t, d) },
            ...(d.inspectUrl ? [{ label: 'Open logs', kind: 'url' as const, value: d.inspectUrl }] : []),
          ],
        });
      } else if (!first && changed && d.status === 'ok' && d.isProduction) {
        this.push({
          id: `deploy:${t.key}:${d.id}`,
          severity: 'success',
          source: 'deploy',
          title: `Live in production — ${t.label}`,
          detail: `${d.commit ? `${d.commit} · ` : ''}${d.message ?? ''}`,
          actions: [...(d.url ? [{ label: 'Open site', kind: 'url' as const, value: d.url, primary: true }] : []), ...(d.inspectUrl ? [{ label: 'Details', kind: 'url' as const, value: d.inspectUrl }] : [])],
        });
      }
      this.deploy.set(t.key, { id: d.id, status: d.status });
      this.deployLoaded.add(t.key);
    }
  }

  // ─────────────── agents
  observeAgents(sessions: AgentSession[]) {
    for (const s of sessions) {
      const prev = this.agent.get(s.id);
      if (this.agentLoaded && prev !== undefined && prev !== s.status) {
        const openAgent: InboxAction = { label: 'Open session', kind: 'command', value: 'claude-vscode.editor.open', args: [s.id] };
        if (s.status === 'waiting') {
          this.push({ id: `agent:${s.id}`, severity: 'warn', source: 'agent', title: `${s.title} needs you`, detail: s.statusNote, actions: [{ ...openAgent, primary: true }] });
        } else if (prev === 'working' && s.status === 'idle') {
          this.push({
            id: `agent:${s.id}`,
            severity: 'success',
            source: 'agent',
            title: `Agent finished — ${s.title}`,
            detail: s.lastMessage ?? `${s.toolCount} actions · ${s.filesTouched.length} files changed`,
            actions: [...(s.filesTouched.length ? [{ label: `Review ${s.filesTouched.length} files`, kind: 'review' as const, files: s.filesTouched, value: s.title, primary: true }] : []), openAgent],
          });
        }
      }
      this.agent.set(s.id, s.status);
    }
    this.agentLoaded = true;
  }

  // ─────────────── codebase
  observeArch(nodes: ArchNode[]) {
    const ids = new Set(nodes.map((n) => n.id));
    if (this.modules) {
      const added = [...ids].filter((i) => !this.modules!.has(i));
      if (added.length && added.length <= 5) {
        for (const m of added)
          this.push({ id: `module:${m}`, severity: 'info', source: 'code', title: `New module: ${m}`, detail: 'Architecture changed', actions: [{ label: 'Reveal', kind: 'reveal', value: m, primary: true }] });
      }
    }
    if (nodes.length) this.modules = ids;
  }

  observeFiles(files: FileActivity[], moduleOf: (p: string) => string) {
    const cutoff = Date.now() - 10 * 60_000;
    const per = new Map<string, FileActivity[]>();
    for (const f of files) {
      if (!f.byAgent || !f.lastTouched || Date.parse(f.lastTouched) < cutoff) continue;
      const m = moduleOf(f.path);
      per.set(m, [...(per.get(m) ?? []), f]);
    }
    for (const [m, list] of per) {
      if (list.length < 5 || Date.now() - (this.burst.get(m) ?? 0) < 30 * 60_000) continue;
      this.burst.set(m, Date.now());
      const add = list.reduce((a, f) => a + f.added, 0), del = list.reduce((a, f) => a + f.removed, 0);
      this.push({
        id: `burst:${m}`,
        severity: 'info',
        source: 'code',
        title: `Agent reshaping ${m} — ${list.length} files`,
        detail: `+${add} −${del} by ${list[0].byAgent}`,
        actions: [{ label: 'Review changes', kind: 'review', files: list.map((f) => f.path), value: m, primary: true }, { label: 'Reveal', kind: 'reveal', value: m }],
      });
    }
  }
}

function ciPrompt(p: PullRequest, gh: boolean) {
  const how = gh ? `\`gh pr checks ${p.number}\` and \`gh run view --log-failed\`` : '`glab ci view` / the pipeline job logs';
  return `CI is failing on PR #${p.number} "${p.title}" (branch ${p.branch}). Inspect the failing checks (${how}), find the root cause, fix it on branch ${p.branch} (use a separate git worktree if the current checkout has other work), run the relevant tests locally, and push the fix.`;
}

function reviewPrompt(p: PullRequest, gh: boolean) {
  const how = gh ? `\`gh pr view ${p.number} --comments\`` : '`glab mr view --comments`';
  return `Reviewers requested changes on PR #${p.number} "${p.title}" (branch ${p.branch}). Read every review comment (${how}), address each one on branch ${p.branch} (use a separate git worktree if needed), run the tests, push, and summarise what you changed per comment.`;
}

function deployPrompt(t: DeployTarget, d: DeployTarget['deployments'][0]) {
  return `The latest ${t.label} deployment failed (${d.env}${d.commit ? `, commit ${d.commit}` : ''}${d.message ? `, "${d.message}"` : ''}).${d.inspectUrl ? ` Build logs: ${d.inspectUrl}` : ''} Reproduce the build locally, find the cause of the failure, fix it, and verify the production build succeeds.`;
}
