# Architecture

Mission Control is a regular VS Code extension: a TypeScript **controller** in the extension host and three **webviews** (dashboard, compact sidebar, notification center) that share one UI bundle. There is no server and no telemetry.

```
                         ┌──────────────────────────── extension host ────────────────────────────┐
 ~/.claude/projects/*.jsonl ──► ClaudeWatcher ─┐                                                     │
 ~/.claude/agent36-events.jsonl ─► HookFeed ───┤                                                     │
 git status / worktrees ─────► gitLocal ───────┤                                                     │
 file system events ─────────► ActivityTracker ┼──► Controller ──► MissionState ──► StateSync ──┐   │
 git ls-files + imports ─────► Architecture ───┤        │               │                       │   │
 GitHub / GitLab REST ───────► providers ──────┤        │               └──► Inbox (rules) ─────┤   │
 Vercel / Netlify / Render ──► providers ──────┘        └──► launcher · review · Agent Mode     │   │
                         └───────────────────────────────────────────────────────────────────────┼───┘
                                                                                     postMessage │ (patches)
                                                     webviews: dashboard · sidebar · notifications
```

## Source layout

| Path | Responsibility |
|---|---|
| `src/extension.ts` | Controller: lifecycle, polling loops, commands, Agent Mode, launching and review |
| `src/inbox.ts` | Inbox rule engine: diffs snapshots and emits actionable items |
| `src/agents/claude.ts` | Rebuilds Claude Code sessions from transcript JSONL (incremental tail) |
| `src/agents/hooks.ts` | Hook installer and the shared, append-only event feed reader |
| `src/agents/registry.ts` | Known coding-agent extensions and how to open them |
| `src/providers/*` | GitHub, GitLab, Vercel, Netlify, Render clients |
| `src/workspace/*` | git helpers, file-activity tracker, architecture indexer |
| `src/ui/webviews.ts` | Webview hosts + `StateSync` (diffed state patches) |
| `src/themes.ts`, `scripts/gen-themes.mjs` | Theme registry; generator for the five VS Code color themes |
| `webview/` | Framework-free UI: `core.ts` (store, cached rendering), `widgets/*`, `style.css` |

## Agent sessions without an API

Claude Code writes every session to `~/.claude/projects/<encoded-cwd>/<session>.jsonl`, where the encoded cwd replaces every non-alphanumeric character with `-`. `ClaudeWatcher`:

1. Finds folders whose encoded name starts with the workspace's, which covers the workspace and worktrees under it.
2. Tails each file from its last byte offset. The first read takes only the last 400 KB, and partial lines are buffered.
3. Folds records into sessions: `ai-title` gives the title; user text gives the last prompt; assistant `tool_use` blocks give events and edited files; `stop_reason` gives working or idle.

Hooks add what transcripts can't show, mainly the **permission prompt** ("needs you"). They're delivered through a file rather than a socket, so any number of windows (Windows and WSL included) can read them with no port conflicts. Each window filters by `cwd`.

## Inbox rules

`Inbox` keeps the previous value of each signal (CI state per PR, review state, latest deployment per target, agent status, the module set) and emits an item only on a **transition**. Item ids are stable (`ci:<pr>`, `deploy:<target>:<id>`, `agent:<session>`), so repeated events update one item rather than stacking. First loads are a baseline: existing failures are reported, but existing successes are not.

## Staying fast

- **Diffed state sync:** `StateSync` serialises each top-level slice of state and posts only the slices that changed. Big slices (architecture) cross the bridge only when they're rebuilt.
- **Cached rendering:** each widget region is re-rendered to a string, and the DOM is touched only if the markup differs. Renders are coalesced to one per animation frame, so hidden panels do no work.
- **Indexer:** `git ls-files` (gitignore-aware) lists up to 60k files for the folder tree without reading them. Import analysis reads at most 5,000 source files under 250 KB each, yielding to the event loop between files. A shared top-level prefix (monorepos) is skipped when choosing module depth, and dotted imports resolve through a path-suffix index. Measured on an 8.5k-file monorepo: about 0.7 s and a 54 KB payload.
- **Worktrees:** in repos with hundreds of worktrees, only the 10 most recently active (by git index mtime) are diffed, at most once a minute.
- **Polling budget:** local git every 10 s, transcripts every 2 s (incremental), hooks every 1 s (incremental), remote APIs every `refreshSeconds`. PR detail calls are limited to 12 PRs with 4 concurrent requests.

## Security model

- Webviews run with a strict CSP (nonce-based scripts, no remote code).
- Webviews can only ask the controller to run `agent36.*` commands or commands of known agent extensions. Anything else is refused and logged.
- File opens are restricted to paths inside the workspace; URLs must be `https://`.
- Tokens live in SecretStorage; nothing is sent anywhere except the provider APIs you connect.
