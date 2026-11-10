# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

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
