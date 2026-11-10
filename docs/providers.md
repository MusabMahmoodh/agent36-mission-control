# Providers & integrations

Mission Control is built to be extended. Most integrations take one file and a few dozen lines.

## Add a deployment platform

Implement `TokenDeployProvider` in [`src/providers/deploy.ts`](../src/providers/deploy.ts):

```ts
const fly: TokenDeployProvider = {
  id: 'fly',
  name: 'Fly.io',
  tokenUrl: 'https://fly.io/user/personal_access_tokens',
  consoleUrl: 'https://fly.io/dashboard',
  async listProjects(token) {
    const apps: any[] = await http('https://api.machines.dev/v1/apps?org_slug=personal', { Authorization: `Bearer ${token}` });
    return apps.map((a) => ({ id: a.name, label: a.name }));
  },
  async deployments(token, project) {
    // …fetch releases, then map each one to a Deployment:
    return releases.map((r) => ({
      id: r.id, project, env: 'production', isProduction: true,
      status: toHealth(r.status), statusText: r.status, createdAt: r.createdAt,
      commit: r.sha?.slice(0, 7), message: r.description, url: `https://${project}.fly.dev`,
    }));
  },
};

export const TOKEN_PROVIDERS = { vercel, netlify, render, fly };
```

Then add `"fly"` to the `provider` enums in `package.json` (`agent36.deploy`) and `media/mission-control.schema.json`. The connect flow, token storage, inbox rules (deploy failed / live in production) and UI all work automatically.

`toHealth()` maps most provider vocabularies (`READY`, `build_failed`, `in_progress`, `queued`…) to `ok | fail | running | pending | idle`. Extend it if your platform uses an unusual status.

## Add a git host

Git hosts provide `PullRequest[]` and, optionally, CI runs as `Deployment[]`. See [`github.ts`](../src/providers/github.ts) and [`gitlab.ts`](../src/providers/gitlab.ts), then wire the new host into `refreshPRs()` / `refreshDeploys()` in `src/extension.ts` and into `gitProvider()` detection.

## Add an inbox rule

Rules live in [`src/inbox.ts`](../src/inbox.ts). Each `observe*` method receives the latest snapshot, compares it with the previous one, and calls `push()`:

```ts
this.push({
  id: `stale-pr:${p.id}`,          // stable id → updates instead of stacking
  severity: 'warn',
  source: 'review',
  title: `#${p.number} has waited 3 days for review`,
  actions: [{ label: 'Open PR', kind: 'url', value: p.url }],
});
```

Action kinds: `url`, `fix` (launches an agent with `prompt`), `review` (multi-diff of `files`), `reveal` (folder) and `command` (an `agent36.*` or known agent-extension command). Add a unit test in `test/unit/core.test.ts`.

## Add a coding agent

- **Buttons:** add the extension id to `KNOWN` in [`src/agents/registry.ts`](../src/agents/registry.ts). If you omit `actions`, Mission Control opens the extension's view container.
- **Live activity:** follow `ClaudeWatcher`. Read whatever the agent persists (logs, transcripts, a local API), map it to `AgentSession` / `AgentEvent`, and merge the sessions in `Controller.fire()`. Pull requests that tail transcripts of other agents are very welcome.

## Add a theme

Add a palette to [`scripts/gen-themes.mjs`](../scripts/gen-themes.mjs) (VS Code color theme), a `body[data-theme="…"]` block at the end of `webview/style.css` (dashboard), an entry in `src/themes.ts` and `webview/core.ts`, and register the generated JSON in `package.json` → `contributes.themes`.
