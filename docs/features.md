# Features

![Dashboard](assets/dashboard.png)

## ◈ Inbox & notification center

The inbox is the attention queue. It watches every data source and only notifies on **transitions**, never on steady state, so it stays quiet until something changes.

| Event | Severity | Actions |
|---|---|---|
| A PR's CI turns red | error | **✦ Fix with agent**, Open PR |
| A PR's CI recovers | success | Open PR |
| Reviewer requests changes | warn | **✦ Address with agent**, Open PR |
| PR gets approved | success | Open PR |
| An agent (bot) opens a PR | info | Review PR |
| Latest deploy fails | error | **✦ Fix with agent**, Open logs |
| New production release is live | success | Open site, Details |
| An agent starts waiting for you | warn | Open session |
| An agent finishes a turn | success | **Review N files**, Open session |
| A new module appears | info | Reveal |
| An agent edits ≥5 files in one module within 10 min | info | Review changes, Reveal |

Where notifications show up:

- **Notifications view** (activity bar): grouped *New · Today · Earlier*, filters, mark-all-read, clear, and **snooze**.
- **Notification rail** on the dashboard: always visible on the right (it moves to the top on narrow windows and in Agent Mode), with the same items, filters, snooze and the **Get started** checklist. The 🔔 in the header jumps to it.
- **Pop-ups** for important items: failures and agents that need you (see `agent36.notifications.toasts`).
- **Badge** on the activity-bar icon, and a **🔔 bell** in the status bar that turns red when something failed.

Snooze (`Agent36: Snooze Notifications…` or "snooze 1h" in the panel) mutes pop-ups only. The inbox keeps collecting.

Items persist per workspace (the last 150).

## ✦ Fix with agent

Failure items carry a prompt written for an agent. For example, a CI failure produces:

> CI is failing on PR #142 "feat: usage-based billing" (branch claude/billing). Inspect the failing checks (`gh pr checks 142` and `gh run view --log-failed`), find the root cause, fix it on branch claude/billing (use a separate git worktree if the current checkout has other work), run the relevant tests locally, and push the fix.

`agent36.fixWith` chooses where it runs: a **Claude Code tab** (default; the prompt is pre-filled and also copied to your clipboard), a **terminal** running `claude "<prompt>"`, or a fresh **git worktree**.

## ✓ Review changes

Agent cards, inbox items and the Codebase header offer **review**. This opens a multi-file diff (VS Code's *changes* editor) of exactly the files the agent touched, each compared against `HEAD`. New files show as additions. If the changes were already committed, the files simply open.

## ▦ The deck

The full dashboard has three columns (two below 1320px, such as in Agent Mode, and one on narrow windows). It uses your VS Code color theme, fonts and codicons by default.

![Dashboard](assets/dashboard.png)

- **Left, workflow**:
  - **Git**: branch (click to switch), ahead/behind its upstream with **Pull / Push / Sync**, uncommitted changes with `+/−` and how many came from agents, stashes, **Commit**, and the latest commits.
  - The Git card's dropdown switches between **Changes**, **Commits** and **Pull requests**; it rotates every 30 seconds (paused while you hover it, or for two minutes after you pick one).
  - **Deployments** with a health pill, **Notifications**, and a **Todo** list (stored per workspace; ✦ hands a todo to an agent as its prompt).
- **Center, agents**: each active agent is a robot. Working robots type, with **toasts** above them showing the current action and the one before (`editing meter.ts`, `running npm test`); a robot that needs you turns amber and waves, with the reason in its toast; idle ones doze. Empty slots offer **＋ Launch**. Below, four tiles: **Agents active**; **Running sessions** (click to pick one: it is shown in the agent panel and opened in Claude Code); **MCP servers** (how many are configured and which are in use; click for scope, transport, target, env/header names (values are never shown) and the most used tools, from `~/.claude.json`, `.mcp.json` and transcripts); and **Claude usage**, rotating between your limits every 30 seconds (click for the full breakdown). Then the command bar.
- **Right, agent work and files**: the selected agent (click a robot or a tab):
  - status and a live **elapsed timer** for the current prompt, plus **Open** to jump into the session
  - a **live view** of what it is doing right now: an editor with lines being typed for edits, a scanning highlight for reads, a terminal typing the command for runs, a radar for searches
  - its **plan**: the steps from TodoWrite / TaskCreate with a progress bar, `Step 3 / 5`, the last edited file with `+/−`, and a tool-calls-per-minute chart
  - then the **Codebase** card (see below). Files always open in a normal VS Code editor. **Hotspots**, **Insights** and **Disk** expand the card to the whole dashboard; the blinking icon at the top right, or Esc, shrinks it back.
- **Notifications dropdown**: the 🔔 in the header opens every notification with filters and one-click actions.
- **Claude usage**: the same limits Claude Code's `/usage` shows (session, weekly, weekly per model) with reset times, read from Claude Code's cache in `~/.claude.json` and labeled with when Claude Code last fetched them. Below, token counts (input + output + cache writes) for the current window and the last 7 days, with a daily chart, from local transcripts across all projects.

## ◫ Preview mode

**Preview** in the header turns the dashboard into a browser for your app: it finds a dev server answering on common ports (3000, 5173, 8000, 8080…) or takes any URL, and loads it through VS Code's port forwarding, so it works in WSL and remote windows too. Switch between desktop, tablet and mobile widths, reload, or hand off to the Simple Browser. With **Auto-reload** on, the page reloads shortly after an agent edits a file. Everything else becomes a narrow side rail: small robots with what each agent is doing, and icon + number tiles for running sessions, pull requests, deploy status, notifications, changes, usage, CPU and MCP. Esc or **Dashboard** goes back.

## ⊞ Customize the layout

The layout button in the header puts every widget in edit mode: drag a widget by its bar to reorder it or move it to another column, and use the eye to hide or show it. Hidden widgets are listed in the banner. **Reset** restores the default. The layout is saved for every window.

## ⊞ Custom widgets

Ask for a widget and it gets built. **+ Add widget** (in Customize layout, in the **Agents** menu, or `Agent36: Add Custom Widget…`) is a short wizard with two kinds. **Launchers**: buttons that open your apps beside VS Code; type app names or URLs, the wizard probes each page and shows the ones that allow it inside the card (YouTube and Spotify players, Figma, Loom, your own apps), while apps that block frames (Discord, Slack, Gmail, GitHub, Jira, Notion…) get a button and a hint about how their live data could come in; added instantly, no agent. **Apps** with live data: **tool-backed** (the app exposes REST or a CLI; you say what to show and where the data comes from, an agent wires it up) or **custom** (anything else, including email and calendar through your claude.ai connectors; the agent interviews you first, one question at a time, agrees a plan, then builds). Widgets live in this project (`.mission-control/widgets/`) or every project (`~/.agent36/widgets/`); agent-built ones can use Claude Code or Copilot. Every widget is a small JSON file the dashboard validates strictly and draws with one of eight views: **list**, **stats**, **table**, **progress**, **links**, **launchers**, **text**, **browser**. Data comes from a `command` (a script in the repo, with `.env` loaded), an **https** URL (with a dotted-path `map` for any JSON API and secrets by name), a `file`, Claude Code run headless on an interval (`agent`, which is how email and calendar work through your claude.ai connectors), or inline `static` data.

A widget that runs a command or Claude asks you to **Allow** it once. A file that breaks a rule (HTML, an unknown key, a secret, a non-https URL, a path outside the workspace, an oversize payload) becomes an error card with the reason, **Fix with agent** and **Open file**; the rest of the dashboard is unaffected. Custom widgets are movable, hideable, resizable and expandable like the built-ins. The full spec, the hard rules and examples are in [custom-widgets.md](custom-widgets.md).

## ▦ System

The System card (left column) shows CPU and memory with 2-minute sparklines, disk free on the workspace volume, load average, uptime and this extension's memory, and lists coding-agent processes (claude, codex, gemini, aider…) with their CPU and memory, labelled with the session they run. In WSL the numbers are the Linux VM's. The process list needs `ps` (Linux, macOS, WSL).

## ⬡ Agents

- **Sessions**: every Claude Code session whose working directory is this workspace (or a worktree of it). Running sessions come from Claude Code's own process registry (`~/.claude/sessions`), so every open session is listed even before it writes to its transcript, and its busy / idle state is Claude's own. A session whose turn ended but that is waiting on background work it started (a `run_in_background` command, a Monitor, a background agent) counts as working, with what it is waiting on and the latest event. Otherwise status is derived from the transcript:
  - **WORKING**: mid-turn and active within the last 10 minutes
  - **NEEDS YOU**: a permission prompt or notification fired (requires hooks)
  - **IDLE**: the turn finished; Claude is waiting for your next prompt
  - **DONE**: no activity for 6 hours
- Each card shows the last prompt, the latest tool calls (edit, run, read, search…), touched files, branch, model and action count. **LIVE** means hook events are arriving.
- **Agent tools**: buttons for installed coding-agent extensions (Claude Code, Copilot, Codex, Cline, Roo, Kilo, Continue, Gemini, Amazon Q, Cody, Augment). If Claude Code is missing, it offers to install it.
- **Agent terminals**: any terminal whose name looks like an agent (`claude`, `codex`, `aider`, `gemini`…). Click to focus.
- **Worktrees**: drawn as a branch tree under the main checkout, showing the 10 most recently active with their uncommitted `+/−`.

## ✦ Command bar & launching agents

Type a task and press <kbd>Enter</kbd>. Choose where it runs:

| Mode | What happens |
|---|---|
| **Claude tab** | Opens a Claude Code session with your prompt (in Agent Mode, in the top-right group) |
| **Terminal** | `claude "<task>"` in a new named terminal |
| **Worktree** | Creates `../<repo>-<slug>` on branch `agent/<slug>` and starts Claude there, so it can't touch your checkout |

<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>N</kbd> opens the full launcher, which adds Codex, any custom CLI agent and other installed agent extensions.

## ▤ Prompt templates

The **Templates** card (right column, above Codebase) holds reusable prompts so a task starts from a well-formed brief instead of a blank bar. Eight built-ins ship with the extension: *Fix a bug*, *Build a feature*, *Refactor safely*, *Write tests for…*, *Review my changes*, *Explain this code*, *Investigate failing CI* and *Performance pass*. Each states the goal, the context, the constraints and when the agent is done.

- **Use a template**: click it (or **Use**). A popup shows one field per blank and a live preview of the prompt. **Put in task bar** drops the text into the command bar, where you can still edit it and pick Claude tab / Terminal / Worktree; **Launch now** starts the agent straight away.
- **From the command bar**: the snippet button left of the mode selector opens the same list; typing `/t ` (or `/template `) does too. **Save what I typed as a template** turns the bar's text into a new template.
- **Blanks** are written in the body as `{{name}}`. `{{name|default text}}` pre-fills a value, `{{level:low,medium,high}}` becomes a dropdown, and a name ending in `_long` (or `{{notes|textarea}}`) gets a multi-line field.
- **Filled in for you** (editable): `{{branch}}`, `{{changedFiles}}` (the uncommitted changes, one per line), `{{activeFile}}`, `{{selection}}` (the editor selection, up to 4 KB), `{{repo}}`, `{{failingPR}}` and `{{failingCI}}` (the first open pull request with red CI), `{{date}}`.
- **Your own templates**: **+** in the card header, or **Duplicate to edit** on a built-in. Choose who sees it: **Just me** (every project on this machine) or **This project** (saved under `"templates"` in `.mission-control.json`, so the team gets it). Edit and delete from the pencil on the row. If a body looks like it contains a token or password, saving asks you to confirm: templates are plain text.
- Like every widget, it can be moved or hidden in **Customize layout**.

## ⌬ Codebase

Four views of the same model: every tracked file, overlaid with live changes.

- **Files** (default): an explorer-style file tree of every tracked file (`git ls-files`, so gitignored files stay out). Folders load one at a time from the extension, so a 60k-file monorepo costs nothing until you open a folder. Changed files are amber with their `M/A/D/U` status and `+/−`, agent edits are magenta with an **AGENT** tag, files touched in the last two minutes glow, and folders show a badge with the number of changes inside. Folders with changes open automatically. Click a file to open it, ↗ to reveal a folder in the Explorer. The filter searches every file path.
- **Line health**: every file in the tree shows its line count (amber from 400 lines, red from 1,000, code files only); folders show their total.
- **Hotspots**: files ranked by change frequency × size over the last 90 days of git history, with lines, commits, churn, authors (a single author is flagged as a knowledge risk), the share of commits made by coding agents (author or Co-Authored-By), and when it last changed.
- **Insights**: total size, line-health distribution, agents' share of commits and the files they change most, languages, largest files, TODO / FIXME markers, and how much of the code is tests.
- **Disk**: ignored folders and files grouped into Dependencies, Build output, Caches, Logs & data and Secrets & env with their sizes (measured with `du` on Linux/macOS/WSL), the biggest packages inside the largest dependency folders (node_modules, Python site-packages), and every dependency manifest in the repository with its dependency counts. **Rescan** measures again (results are cached for 10 minutes).

The filter box searches all file paths.

## ☕ Breaks

Supervising agents is sustained attention. Mission Control nudges you to step away, and makes stepping away fun.

![Black hole](assets/break-blackhole.gif) ![Shatter](assets/break-shatter.gif)

- **Take a break** from the ☕ button in the dashboard header (or press <kbd>B</kbd>), the ☕ status-bar item, or `Agent36: Take a Break…`. Pick a length (5, 10, 15, 25 minutes or any number up to 240) and an exit effect:
  - **Black hole**: the dashboard spirals into a singularity with a glowing accretion disk.
  - **Shatter**: the screen cracks from an impact point and the pieces fall away.
  - **Warp**: a jump to hyperspace.
  - **Surprise me**: a different one each time.
- The other editor groups are hidden while the break runs; the dashboard shows a calm countdown, rotating (mildly funny) reminders, and how many agents are still working. **+5 min** extends it, **I'm back** ends it.
- Pop-up notifications are held during a break. The inbox keeps collecting.
- When the break ends, everything **reassembles** (shards fly back, the black hole spits the dashboard out) and a **Welcome back** banner summarizes what happened: new notifications, failures, agents that need you.
- **Reminder interval**: set it right in the break picker ("Remind me every … min", 0 = off), or with the setting below.
- **Reminders**: after `agent36.break.remindEvery` minutes of focus (default 50) you get a gentle suggestion. The status bar shows the countdown (`☕ 23m`). Set it to `0` to turn reminders off.
- Breaks survive a window reload, and all views (dashboard, sidebar, notification center) follow the same break.
- With *reduce motion* enabled in your OS, the effects are replaced by a simple fade.

![Break picker](assets/break-picker.png)

## ◧ Agent Mode

<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>A</kbd> arranges the window for supervising:

```
┌──────────────────────────┬─────────────────────┐
│                          │   Claude Code       │  ⅔
│     Mission Control      ├─────────────────────┤
│                          │   agent shell       │  ⅓
└──────────────────────────┴─────────────────────┘
```

It closes the side bar and panel, turns off the minimap and breadcrumbs, and applies the VS Code color theme matching your dashboard theme (disable with `agent36.agentMode.applyTheme`). Press again to restore every setting it changed and rejoin the editor groups.

## 🎨 Themes

| Theme | Feel |
|---|---|
| **Match VS Code** (default) | Your color theme, fonts and icons |
| **Neon** | Cyan & magenta on deep space (signature) |
| **Aurora** | Teal & violet northern lights |
| **Ember** | Warm amber & coral, low blue light for late nights |
| **Matrix** | Phosphor-green terminal |
| **Daylight** | Clean light theme |

Click a swatch in the dashboard header, or run **Agent36: Select Theme…**, which also offers to switch VS Code to the matching color theme. `auto` (the default) matches your editor: if you use one of the Agent36 color themes the dashboard takes that look, otherwise it uses your theme's own colors.

![Themes](assets/themes.png)

## ⎇ Pull requests & ▲ Deployments

- **PRs** (GitHub, GitLab): CI state computed from check runs or pipelines, review state, DRAFT and AGENT badges, and filters (all / agent / failing / review).
- **Deployments**: Vercel, Netlify, Render, GitHub Actions and GitLab CI. Production is highlighted, with links to the live URL (↗) and logs (⌕). You can configure several targets per repo.
