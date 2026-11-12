# Changelog

All notable changes are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

### Added
- **Work sessions with automatic breaks.** **▶ Start work** in the header (or <kbd>W</kbd>, or `Vibenaut: Start Work Session`) starts a clock: the header button and the status bar show the time worked (breaks excluded) and a live countdown to the next break, and when it reaches zero the break starts by itself at the configured length. The cycle repeats after every break, the session survives a reload, and **Stop work** (in the ☕ popover, the quick menu or `Vibenaut: Stop Work Session`) ends it with a summary of time worked and breaks taken. Without a session, breaks stay a suggestion as before. The break screen says "Break time · after 50 min of work" when it started on its own.
- **Sessions board.** When the Vibenaut panel is 980px wide or narrower (typically beside a Claude tab) the dashboard becomes a board of sessions instead of the three-column deck: no command bar and no other widgets, just one card per running session. Cards are ranked by what needs you: waiting for input first, then sessions that went quiet (3 min without a tool call, "Stalled?" after 10), then working ones; a session parked on background work is marked as such and not counted as quiet. Each card shows what the agent is doing now, the time on this turn, plan progress with the current and next step, files touched with lines added and removed, actions so far, pace (tool calls per minute over the last 5 min, with the trend against the 5 before) and a sparkline. Click a card for its live view, the steps around the current one and a review link; idle and finished sessions are a short list underneath. The **Sessions / Dashboard** button in the header brings the board up at any width or goes back to the full dashboard.
- **Launchers and apps.** The Add-widget wizard now offers **Launchers** (buttons that open your apps beside VS Code; type app names or URLs, **Check & add** probes each page and shows inside the card the ones that allow it, YouTube, Spotify, Loom, Figma and Miro links become their embed URLs, and apps that block frames get a button plus a hint about live data) and **Apps** with live data (tool-backed: REST or CLI; custom: built with an agent that interviews you first). A catalog of 30 well-known apps (Discord, Slack, Gmail, GitHub, Jira, Linear, Notion, Figma, Sentry…) tells the wizard, the card and the agent what each can be here. New `launchers` view (links drawn as big buttons).
- **Three kinds of custom widget, in a wizard.** **+ Add widget** asks which kind first: a **browser app** (a website inside the card with a sandboxed frame, tabs for several pages, reload and open-in-browser; YouTube watch, short and playlist links become embed URLs; the extension checks the site allows framing and shows a notice instead of a blank frame; written instantly, no agent), **tool data** (what to show, where the data comes from: API, CLI or script, or a claude.ai connector; refresh and view; then an agent) or a **custom app** (the agent interviews you one question at a time, agrees a plan, then builds; untick to build straight away). New `browser` view and source in the spec, schema, validator and guide.
- **Custom widgets.** Ask for a widget ("my unread email", "next 5 meetings", "open TODOs in this repo") from **Customize layout → + Add widget**, the **Agents** menu or `Vibenaut: Add Custom Widget…`; an agent (Claude Code or Copilot) writes it as a small JSON file in `.mission-control/widgets/` (project) or `~/.agent36/widgets/` (personal) and the dashboard draws it: list, stats, table, progress, links or text views; `command`, `https`, `file`, `agent` (Claude Code headless, with your claude.ai connectors such as Gmail and Google Calendar) and `static` sources. Rules enforced in code: no HTML, CSS or scripts anywhere, allow-listed views, tones and icons, capped sizes, read-only actions (open an https URL or a workspace file, copy text, start an agent), no secrets in files (token-like strings reject the file; `http` headers reference secrets by name and the value lives in SecretStorage), `command` and `agent` only in trusted workspaces and after a one-time approval per widget (again when the command or prompt changes), minimum intervals with back-off, nothing runs while the dashboard is hidden or a break is on, and a broken widget becomes an error card with **Fix with agent** and **Open file** instead of breaking the dashboard. Custom widgets are movable, hideable, resizable and expandable like the built-ins. Ships a JSON schema for `*.widget.json`, a command-line validator (`dist/widget-validate.js <file> --run`), `Vibenaut: Validate Custom Widget…`, an `AUTHORING.md` guide written next to the widgets, and a **Custom widgets** docs page.
- **Prompt templates.** A **Templates** card (right column, above Codebase) with eight built-in prompts (fix a bug, build a feature, refactor safely, write tests, review changes, explain code, investigate failing CI, performance pass). Pick one, fill its blanks in a popup with a live preview, then **Put in task bar** or **Launch now**. Blanks are `{{name}}`, `{{name|default}}`, `{{level:low,medium,high}}` (a dropdown) or `{{notes_long}}` (multi-line); `{{branch}}`, `{{changedFiles}}`, `{{activeFile}}`, `{{selection}}`, `{{repo}}`, `{{failingPR}}`, `{{failingCI}}` and `{{date}}` are pre-filled from the workspace. The command bar has a template button (or type `/t `) and can save what you typed as a template. Your own templates are saved for you (all projects) or for the project (`"templates"` in `.mission-control.json`); saving a body that looks like it holds a token asks you to confirm.

### Changed
- **Rebranded to Vibenaut.** "Vibe code without the chaos." New name everywhere you see one (dashboard header, panel tab, activity bar, status bar, Command Palette category, settings page, walkthrough, theme names) and a new mark: **Nau**, a nautilus whose chambers are coloured like the widgets they stand for, as the extension icon, activity-bar icon, tab icon and dashboard logo. Nothing you set up is lost: command ids, settings (`agent36.*`), `.mission-control.json`, `~/.agent36/widgets`, stored tokens and saved layouts are unchanged, and the colour themes keep their old ids, so a `workbench.colorTheme` of "Agent36 Neon" still applies what is now called Vibenaut Neon.
- **Smooth, cheap rendering.** The dashboard no longer rewrites cards to refresh relative times ("3m" → "4m" updates in place), robots keep animating across agent updates instead of restarting on every tool call, and the agent detail panel updates its status, live view and plan independently. State updates redraw only the widgets whose data changed. The result: the idle dashboard uses about 97% less main-thread time, and a working agent stream costs about half.
- **Compositor-only animations.** Robots are a static SVG with small HTML parts (eyes, arms, antenna, core, orbit) animated by transform and opacity; pings, sweeps and the terminal typing effect use transforms instead of box-shadow, background-position or width. No `backdrop-filter` on cards, no `background-attachment: fixed`, no `drop-shadow` filters on moving parts.
- **Hidden panels do nothing.** When the Vibenaut tab is in the background the extension stops sending state and the webview pauses its timers; both catch up the moment it is shown again.
- **Long lists render lazily** (`content-visibility`): the Files tree, notifications, hotspots and session lists only lay out the rows on screen.
- **New default layout** (fresh installs): left = System, Git, Deployments, Notifications; center = Agents, command bar, the selected agent's work; right = Codebase. Todo and the Sessions list start hidden (Customize layout shows them); sessions live behind the **+** in the agent panel, which opens the picker to continue an existing session or start a new one.
- **Expand any widget**: every card (and the Agents stage) has an expand button; that widget takes the whole dashboard and Esc or the same button brings everything back. Replaces the Codebase-only focus mode.
- **Agents card KPIs** (active agents, sessions, MCP servers, Claude usage) are small glass pills at the top right of the card instead of four tall tiles; details are in tooltips and clicking still opens the popovers.
- **System card** is one compact strip: CPU, memory and disk with the details in tooltips; uptime, extension memory and the agent processes (fold out) underneath.
- **Resizable widgets**: drag the corner of any card body or the agents stage; heights are remembered. Reset in Customize layout.
- **Activity bar**: clicking Vibenaut opens the dashboard itself; the sidebar has a Vibenaut button.
- **Git card**: pull requests, changes and commits each stay for 30 s; every pull request row shows its CI state (passed, failing, running, pending).
- **Agents card is responsive**: robots, toasts and tiles scale with the column width (narrow Agent Mode columns show smaller robots and two tile columns; very narrow ones show the main agent only).
- Popovers (sessions, usage, MCP) open upwards when there is no room below, instead of being cut off.
- **Polish**: first frame fades in from the boot screen, visible keyboard focus rings, hover transitions, tabular numbers for changing figures, thin quiet scrollbars in the Agent36 looks, minified stylesheet in the packaged extension, and removal of styles for views that no longer exist.

## 0.5.0 — 2026-11-11

### Added
- **Three-column deck**: workflow on the left (Git, pull requests, deployments, notifications, todo), agents in the center (robots, KPI tiles, command bar, Claude usage), agent work and files on the right (the selected agent, codebase). Two columns below 1320px (Agent Mode), one on narrow windows.
- **Match VS Code** look, now the default: the dashboard uses your color theme, fonts and codicons, and follows theme switches live. The Agent36 looks are still one click away.
- **Agents**: each active agent is an animated robot with toasts showing what it is doing (current and previous action); it waves when it needs you.
- **Agent detail**: a live view of the current action (editor, terminal, search), the agent's own plan from TodoWrite / TaskCreate with progress and current step, elapsed time for the current prompt, last edited file with `+/−`, and tool calls per minute.
- **Git card**: branch switcher, ahead/behind with Pull / Push / Sync, changes (and how many came from agents), stashes, Commit, and a dropdown that switches between **pull requests (30 s), changes and commits (20 s each)**; it holds still while you hover it and for a minute after you interact.
- **Agents card tiles**: running sessions (click to pick one: it opens in the agent panel and in Claude Code), **MCP servers** (configured, in use now; click for each server's scope, transport, target, env/header names and most used tools), and **Claude usage** rotating between session, weekly and per-model limits (click for the full breakdown).
- **Codebase views**: **Hotspots** (change frequency × size over 90 days, with authors and agent share), **Insights** (languages, line health, largest files, TODO/FIXME, tests, agents' share of commits) and **Disk** (ignored dependencies, build output and caches grouped by size, biggest packages, declared dependencies). They replace Map, List and Deps and open full screen; the blinking icon or Esc shrinks back. Files open in the native VS Code editor.
- **Preview mode** (header **Preview**): your app, from a dev server detected on common ports or any URL, takes the screen so you can watch the UI change while agents work. Desktop / tablet / mobile widths, auto-reload after agents edit files, Simple Browser hand-off. The rest shrinks into a side rail of small robots and icon + number stats. Works in WSL and remote windows through VS Code port forwarding.
- **Customize layout** (header layout button): drag widgets between columns, hide and show them, reset. Saved for every window.
- **Break reminders** interval editable in the break picker.
- Files from the dashboard open in a **native editor** that stays visible: below the dashboard in Agent Mode (Claude and the terminal stay put), beside it otherwise.
- **Line health** in the Files tree: line counts for every file and folder, amber past 400 lines and red past 1,000.
- **System** card: CPU, memory, disk, load and the coding-agent processes with their memory and CPU.
- **Live sessions** from Claude Code's process registry: every running session is listed, with Claude's own busy / idle state; sessions waiting on background work (background commands, Monitors) count as running and say what they wait for.
- **Notifications dropdown** under the 🔔.
- **Claude usage**: the same session / weekly / per-model limits as `/usage`, read from Claude Code's cache, plus token counts and a 7-day chart from local transcripts.
- **Todo** list per workspace; ✦ hands a todo to an agent.

### Fixed
- "I'm back" didn't end a break on the dashboard: cleared values were dropped from state updates.
- Only some running sessions were shown, and a session waiting on a background task showed as idle.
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
