# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

## 0.5.0 — 2026-11-11

### Added
- **Three-column deck**: workflow on the left (Git, pull requests, deployments, notifications, todo), agents in the center (robots, KPI tiles, command bar, Claude usage), agent work and files on the right (the selected agent, codebase). Two columns below 1320px (Agent Mode), one on narrow windows.
- **Match VS Code** look, now the default: the dashboard uses your color theme, fonts and codicons, and follows theme switches live. The Agent36 looks are still one click away.
- **Agents**: each active agent is an animated robot with toasts showing what it is doing (current and previous action); it waves when it needs you.
- **Agent detail**: a live view of the current action (editor, terminal, search), the agent's own plan from TodoWrite / TaskCreate with progress and current step, elapsed time for the current prompt, last edited file with `+/−`, and tool calls per minute.
- **Git card**: branch switcher, ahead/behind with Pull / Push / Sync, changes (and how many came from agents), stashes, Commit, and a dropdown that switches between **changes, commits and pull requests** (rotating every 30 s).
- **Agents card tiles**: running sessions (click to pick one: it opens in the agent panel and in Claude Code), **MCP servers** (configured, in use now; click for each server's scope, transport, target, env/header names and most used tools), and **Claude usage** rotating between session, weekly and per-model limits (click for the full breakdown).
- **Editor**: the **Editor** button on the Codebase card (or clicking a file, or Map / List / Deps) expands the Codebase to the whole dashboard with an editor next to the tree. Ctrl+S saves through VS Code (undo and format-on-save apply); the save is refused if an agent changed the file meanwhile, with a Reload button. Also Open (in a VS Code editor) and Diff. The blinking icon or Esc shrinks it back; unsaved edits are kept.
- **Notifications dropdown** under the 🔔.
- **Claude usage**: the same session / weekly / per-model limits as `/usage`, read from Claude Code's cache, plus token counts and a 7-day chart from local transcripts.
- **Todo** list per workspace; ✦ hands a todo to an agent.

### Fixed
- The Files tree could stay on "loading…": folder listings were never sent back to the dashboard.

### Changed
- Agent Mode no longer switches the VS Code color theme unless `agent36.agentMode.applyTheme` is on.

## 0.4.0 — 2026-11-11

### Added
- **Files tree**: the Codebase card opens on an explorer-style tree of every tracked file, loaded one folder at a time from the extension (scales to very large repos), with changes, agent edits and per-folder change badges overlaid; the filter searches every path. Also in the sidebar.
- **Notification rail**: notifications are always visible on the dashboard, on the right (or on top on narrow windows and in Agent Mode). The 🔔 jumps to it.
- **Breaks**: ☕ in the header, the status bar or <kbd>B</kbd>. Pick a length and an exit effect (**Black hole**, **Shatter**, **Warp**, or random). A countdown takes over, pop-ups are held, and a *Welcome back* summary shows what happened. Reminders every `agent36.break.remindEvery` minutes (default 50). New settings `agent36.break.minutes`, `agent36.break.animation`, `agent36.break.remindEvery`.
- `npm run preview`: renders every view with mock data and captures screenshots and real-time GIFs into `preview/`.

### Changed
- Dev tooling: TypeScript 7, esbuild 0.28, @vscode/vsce 4, @types/node 26; GitHub Actions checkout/setup-node/upload-artifact v7.

## 0.3.0 — 2026-11-11

### Added
- **Notification center**: a dedicated sidebar view with an unread badge, *New · Today · Earlier* grouping, filters, mark-all-read, clear and **snooze**; a status-bar 🔔 bell; <kbd>Ctrl+Alt+I</kbd>.
- **Codebase Map**: a visual tree of the repository merged with live activity (changed, active now, agent editing), plus the **List** and **Deps** views and a path filter.
- **Five themes**: Neon, Aurora, Ember, Matrix and Daylight, each with a matching VS Code color theme; header swatches and **Select Theme…**; `agent36.theme` (`auto` follows your editor).
- **Worktree tree**: worktrees drawn as branches of the main checkout.
- **Keyboard help** overlay (<kbd>?</kbd>).
- **Get Started walkthrough** (native VS Code walkthrough with six self-completing steps).
- **Status-bar quick menu** with every action; clicking a notification title runs its main action.
- Agent Mode runs the Claude CLI in the agent slot when the Claude Code extension isn't installed.
- **Jac** and C/C++/Scala/Elixir/Lua/Zig awareness in the indexer; dotted imports resolve from any package root.
- `CLAUDE_CONFIG_DIR` is honoured when locating Claude Code transcripts.
- Unit tests, a cross-platform CI with a real-VS Code integration test, and a tag-driven release workflow.

### Changed
- The webview is split into modules and receives **diffed state patches** instead of full snapshots.
- The indexer uses `git ls-files` (gitignore-aware) for a folder tree of every tracked file and detects monorepo prefixes. Measured at about 0.7 s on an 8.5k-file repo.
- Agent Mode applies the VS Code theme that matches your dashboard theme.

## 0.2.0 — 2026-11-10

### Added
- **Inbox**: transition-based notifications for CI, reviews, deployments, agents and the codebase, with one-click actions.
- **Fix with agent**: CI failures, failed deploys and change requests open Claude Code with a ready-made prompt.
- **Review changes**: a multi-file diff of everything an agent touched.
- **Command bar**: launch agents in a Claude tab, a terminal or an isolated git worktree.
- **Agent Mode** layout: dashboard left, agent top-right, terminal bottom-right.
- **Get started** checklist.

### Changed
- Live hooks are delivered through a shared event file instead of a local port, so they work across multiple windows, WSL and Windows.
- Worktrees are ranked by activity, and only the 10 most active are diffed (once a minute).

### Fixed
- Session timestamps for records without one; relative hook paths; `.claude/` and test downloads polluting the views.

## 0.1.0 — 2026-11-10

- First version: agents (Claude Code transcripts), PRs & CI (GitHub, GitLab), deployments (Vercel, Netlify, Render, GitHub Actions, GitLab CI), file activity, architecture graph and the Neon theme.
