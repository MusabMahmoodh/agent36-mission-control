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
- **Inbox card** on the dashboard, with the same items and the **Get started** checklist.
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

## ⬡ Agents

- **Sessions**: every Claude Code session whose working directory is this workspace (or a worktree of it). Status is derived from the transcript:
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

## ⌬ Codebase

Three views of the same model: the folder structure from every tracked file, overlaid with live changes.

- **Map** (default): a tidy tree drawn left to right. Node size reflects file count. Amber means changed, a cyan pulse means touched in the last 15 minutes, and a magenta halo means an agent is editing. Changed files hang off their folder with `+/−`. Click a folder to expand or collapse it; click a file to open it.
- **List**: a compact tree with heat bars, `→ imports ← used-by` badges on modules, and **Active / All** filters.
- **Deps**: the module dependency graph (force-directed). Arrows are imports; hot modules glow.

The filter box matches folder and file paths in Map and List. Import analysis understands TypeScript/JavaScript (relative and `@/` aliases), Python and **Jac**. Other languages appear as modules without edges.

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
| **Neon** | Cyan & magenta on deep space (signature) |
| **Aurora** | Teal & violet northern lights |
| **Ember** | Warm amber & coral, low blue light for late nights |
| **Matrix** | Phosphor-green terminal |
| **Daylight** | Clean light theme |

Click a swatch in the dashboard header, or run **Agent36: Select Theme…**, which also offers to switch VS Code to the matching color theme. `auto` follows your editor: if you use one of the Agent36 color themes it matches it, otherwise light themes map to Daylight and dark themes to Neon.

![Themes](assets/themes.png)

## ⎇ Pull requests & ▲ Deployments

- **PRs** (GitHub, GitLab): CI state computed from check runs or pipelines, review state, DRAFT and AGENT badges, and filters (all / agent / failing / review).
- **Deployments**: Vercel, Netlify, Render, GitHub Actions and GitLab CI. Production is highlighted, with links to the live URL (↗) and logs (⌕). You can configure several targets per repo.
