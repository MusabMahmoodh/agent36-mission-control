# Agent36 Mission Control

**The agent-first cockpit for VS Code.** You run the agents, and Mission Control shows you what needs your attention.

When coding agents write most of the code, your job changes from typing to supervising. You need to know which agent is stuck, which PR is red, whether production is healthy, and which part of the codebase is changing. Mission Control puts all of that on one screen, and most problems can be handed back to an agent with one click.

```
┌──────────────────────────────┬─────────────────────┐
│  ✦ Describe a task…   Launch │                     │
│  ◈ INBOX                     │   Claude Code       │
│   ✕ CI failing on #142       │   (your agent)      │
│     [✦ Fix with agent]       │                     │
│   ! Docs refresh needs you   │                     │
│  ⬡ AGENTS   ⎇ PRs   ▲ DEPLOY ├─────────────────────┤
│  ⌬ CODEBASE (tree / graph)   │   terminal          │
└──────────────────────────────┴─────────────────────┘
               Agent Mode  ·  Ctrl+Alt+A
```

## Features

| | |
|---|---|
| **◈ Inbox** | One feed for everything that needs you: CI failures, failed deploys, production releases, agents waiting for permission, agents that finished, new modules, and bursts of agent edits. Important items also pop up as VS Code notifications. |
| **✦ Fix with agent** | One click on a CI failure, failed deploy, or "changes requested" review opens Claude Code with a prompt that already contains the PR, branch, logs and the `gh` commands it needs. |
| **✓ Review changes** | Opens every file an agent touched in one multi-file diff view, with nothing to hunt for. |
| **✦ Command bar** | Type a task and press Enter. Choose whether the agent runs in a Claude tab, a terminal, or its own **git worktree** so it doesn't touch your current checkout. Press `/` to focus it. |
| **⬡ Agents** | Every Claude Code session for this workspace, live: WORKING, NEEDS YOU or IDLE, plus last prompt, tool calls, files touched, model and branch. Also has launch buttons for Copilot, Codex, Cline, Roo, Continue and others, plus agent terminals and your most active worktrees. |
| **⎇ Pull requests** | GitHub or GitLab (self-hosted works too): CI state, reviews, an AGENT badge on bot-authored PRs, and filters. |
| **▲ Deployments** | Vercel, Netlify, Render, GitHub Actions and GitLab CI. Production is highlighted and links go to the live site and logs. |
| **⌬ Codebase** | The architecture as a **tree**, merged with live activity. Folders show size, churn, `→ imports ← used-by` badges and agent markers. Switch to **Graph** for the module dependency map. **Active** shows only what's changing; **All** browses everything. |
| **Agent Mode** | `Ctrl+Alt+A` switches to a layout built for supervising: dashboard on the left, agent at the top right, terminal below it (⅓ height), clutter hidden, and the Neon theme on. Press again to restore your layout and settings. |
| **Agent36 Neon** | A dark, futuristic color theme to match. |

What it borrows from other tools: the inbox of agent tasks (Antigravity's Agent Manager), multi-file diff review (Zed), "fix it" agents on CI failures (Copilot coding agent, Conductor), parallel agents in separate worktrees (Conductor, Cursor background agents), and a single prompt box to start work (Cursor, Warp).

## Install

```bash
npm install
npm run package
code --install-extension agent36-mission-control.vsix
```

**WSL / Remote:** install it into the remote extension host. From a terminal *inside* a VS Code Remote window, run `code --install-extension agent36-mission-control.vsix`. Or run `~/.vscode-server/bin/<commit>/bin/code-server --install-extension <path>` from WSL.

On first open, the **Get started** checklist in the Inbox walks you through setup (about 2 minutes).

## Shortcuts

| Keys | Action |
|---|---|
| `Ctrl+Alt+M` | Open Mission Control |
| `Ctrl+Alt+K` / `/` | Focus the command bar (ask an agent) |
| `Ctrl+Alt+N` | Launch an agent (Claude tab, CLI, worktree, Codex, any CLI) |
| `Ctrl+Alt+A` | Toggle Agent Mode |

## Connect your stack

- **Git:** `Agent36: Connect Git Provider`. GitHub uses your VS Code account; GitLab takes a URL and a `read_api` token.
- **Deployments:** `Agent36: Connect Deployment Platform`, then pick a team and project. If nothing is configured, GitHub Actions or GitLab CI is used automatically.
- **Live agent alerts:** `Agent36: Install Claude Code Live Hooks`. Each agent event is appended to `~/.claude/agent36-events.jsonl`, and every VS Code window (Windows or WSL) reads it and keeps only the events for its own workspace. No ports are opened and nothing leaves your machine. Without hooks, Mission Control reads Claude Code's session transcripts every 2 seconds.

Tokens live in VS Code SecretStorage. Per-repo config lives in `.mission-control.json`, which is safe to commit:

```json
{
  "git": { "provider": "auto" },
  "deploy": [{ "provider": "vercel", "project": "prj_123", "label": "Vercel · web" }],
  "layout": ["inbox", "agents", "prs", "deploys", "code"]
}
```

| Setting | Default | |
|---|---|---|
| `agent36.notifications.toasts` | `important` | `important` (failures + agents that need you), `all`, or `off` |
| `agent36.fixWith` | `tab` | Where "Fix with agent" runs: Claude `tab`, `terminal`, or `worktree` |
| `agent36.openOnStartup` | `true` | Open the dashboard when a workspace opens |
| `agent36.refreshSeconds` | `60` | How often to poll PRs, CI and deployments |

## Develop

```bash
npm run watch       # rebuild on change, then F5 → Extension Development Host
npm run typecheck
npm test            # integration test in a throwaway VS Code
```

| Path | |
|---|---|
| `src/extension.ts` | controller: state, layout, commands |
| `src/inbox.ts` | notification engine (turns state changes into actionable items) |
| `src/agents/` | Claude transcript watcher, hook feed, agent-extension registry |
| `src/providers/` | GitHub, GitLab, Vercel, Netlify, Render |
| `src/workspace/` | git, file activity, architecture and tree indexer |
| `webview/` | dashboard UI (no framework, about 20 KB) |

**Add a deployment platform:** implement `TokenDeployProvider` (`listProjects` and `deployments`) in `src/providers/deploy.ts` and register it in `TOKEN_PROVIDERS`.

## Roadmap

- Railway, Fly.io, Cloudflare Pages and AWS Amplify
- MCP server so agents can query CI, deploy and inbox state
- PR actions: merge, re-run CI, and checkout into a worktree
- Activity details for Copilot, Codex and Cline sessions
- Publish to the VS Code Marketplace and Open VSX

## License

MIT
