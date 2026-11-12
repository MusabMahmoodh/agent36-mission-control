<div align="center">

<img src="media/nau.png" width="140" alt="Nau, the Vibenaut nautilus" />

# Vibenaut

### Vibe code without the chaos.

The cockpit for Claude Code, Codex, Copilot and every other agent, right inside VS Code.<br/>
It shows you **what needs you**: the agent waiting for a "yes", red CI, a failed deploy, a site that went down.<br/>
It starts small and grows a new widget every time you need one.

<sub>Formerly Agent36 Mission Control. Settings, commands and saved layouts carry over unchanged.</sub>

[![CI](https://github.com/MusabMahmoodh/agent36-mission-control/actions/workflows/ci.yml/badge.svg)](https://github.com/MusabMahmoodh/agent36-mission-control/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-22d3ee.svg)](LICENSE)
![VS Code](https://img.shields.io/badge/VS%20Code-%E2%89%A51.90-e879f9)
![Works with](https://img.shields.io/badge/works%20with-Claude%20Code%20%C2%B7%20Copilot%20%C2%B7%20Codex%20%C2%B7%20Cline-a3e635)
![Local first](https://img.shields.io/badge/telemetry-none-34d399)

[**Quick start**](#-quick-start) · [**Features**](#-features) · [**Docs**](docs/) · [**Roadmap**](#-roadmap) · [**Contributing**](CONTRIBUTING.md)

<img src="docs/assets/demo.gif" alt="Vibenaut: an agent works, CI fails, the inbox offers a one-click fix, the fix ships, and the theme cycles" width="100%" />

</div>

---

## Why

When agents write most of the code, your job shifts from **typing** to **supervising**. The questions you ask all day are no longer "where is that function?" but:

- *Which agent is stuck waiting for me?*
- *Did that PR go red? Can someone fix it?*
- *Is production healthy after the last merge?*
- *What is the agent actually touching, and should I review it?*

Answering those means hopping between the terminal, GitHub, Vercel and five editor tabs. **Vibenaut puts all of it on one screen inside VS Code, and turns almost every problem into a one-click hand-off back to an agent.**

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

### ◈ Inbox & notification center
One feed for everything that needs a human: **CI failures**, **failed deploys**, **production releases**, **agents waiting for permission**, **agents that finished**, **"changes requested" reviews**, **new modules** and **bursts of agent edits**. It's an always-visible **rail** on the dashboard, its own sidebar panel with a badge, a status-bar bell and snooze, and urgent items also appear as pop-ups.

</td>
<td width="50%" valign="top">

<img src="docs/assets/notifications.png" alt="Notification center" width="260" />

</td>
</tr>
<tr>
<td valign="top">

### ✦ Fix with agent
Every failure arrives with a **ready-to-run prompt** containing the PR, branch, failing checks, log URL and the exact `gh` / `glab` commands. One click opens Claude Code with it. The same goes for "changes requested" reviews and broken deploys.

### ✓ One-click review
**Review changes** opens everything an agent touched in a single multi-file diff view, so there's nothing to hunt for.

### ▤ Prompt templates
Start a task from a well-formed brief: pick a template (fix a bug, build a feature, refactor safely, review, failing CI…), fill the blanks, and the prompt lands in the command bar with your branch, changed files and selection already in it. Add your own, for yourself or for the whole project.

</td>
<td valign="top">

### ⊞ Your own widgets, by asking
"I need my unread email here." "List my next 5 meetings." "Open TODOs in this repo." Click **+ Add widget**, say what it should show, and an agent writes it as a small JSON file that the dashboard draws: lists, stats, tables, progress bars, links or text, fed by a script, an https API, a file, or Claude Code with your claude.ai connectors (Gmail, Calendar…). Strict rules are enforced in code: no HTML or scripts, no secrets in files, read-only actions, approval before anything runs, and a broken widget becomes an error card with **Fix with agent**. See [docs/custom-widgets.md](docs/custom-widgets.md).

### ▦ System
CPU, memory, disk and load with sparklines, plus every coding-agent process (claude, codex, gemini…) with its memory and CPU, labelled with its session.

### ⬡ Live agent activity
Every Claude Code session in the workspace, live: **WORKING · NEEDS YOU · IDLE**, the last prompt, every tool call, the files it edited, model and branch. Your agents stand on the dashboard as little robots that type, wave when they need you and doze when idle, with toasts showing what each one is doing right now. Pick one to see it **live**: the file being edited, the command running, its own **plan with progress** (from TodoWrite) and its tool calls per minute. It needs no setup because it reads Claude Code's own session logs. Optional hooks add instant "needs you" alerts.

Launch buttons cover **Copilot, Codex, Cline, Roo, Continue, Gemini, Amazon Q** and more. Parallel **git worktrees** are drawn as a branch tree.

</td>
</tr>
</table>

<p align="center"><img src="docs/assets/agents-live.gif" width="100%" alt="Agents at work: robots, live activity and the selected agent's plan" /></p>

### ◔ Looks like VS Code, organized like a cockpit
The dashboard follows **your VS Code color theme, fonts and icons**. It has three columns: **workflow** on the left (Git with ahead/behind, changes and recent commits; pull requests; deployments; notifications; todo), **your agents** in the middle (robots, KPIs, the command bar and **Claude usage**, the same session / weekly / per-model limits as `/usage`), and **agent work and files** on the right (the selected agent live, and the file tree). The 🔔 opens a notifications dropdown.

### ⌬ Your codebase, alive

The Codebase card opens on a **file tree** of every tracked file, loaded folder by folder so it stays instant on huge monorepos. Changed files light up with their status and `+/−`, agent edits glow magenta, folders show how many changes they contain, and every file and folder shows its **line count with a health colour** (amber past 400 lines, red past 1,000). **Hotspots** ranks files by change frequency × size over 90 days (where review and refactoring pay off, and how much of each was changed by agents), **Insights** sums up languages, line health, largest files, TODO/FIXME, tests and the agents' share of commits, and **Disk** shows what ignored folders cost: dependencies, build output and caches grouped by size, the biggest packages, and every declared dependency manifest. Files open in your normal VS Code editor.

<img src="docs/assets/codebase-map.png" alt="Codebase map" width="100%" />

### ☕ Take a break (it's more fun than it sounds)

Agents don't get tired; you do. Hit **☕ Break**, pick a length and an exit effect, and watch your dashboard **fall into a black hole**, **shatter like glass**, or **jump to hyperspace**. A calm countdown takes over while your agents keep working, pop-ups are held, and when you're back everything reassembles with a *"while you were away"* summary. Optional reminders every 50 minutes.

Or press **▶ Start work** (or <kbd>W</kbd>) and let the rhythm run itself: the header and the status bar show how long you have worked and a countdown to the next break, and when it reaches zero the break starts on its own, every `agent36.break.remindEvery` minutes (default 50) for `agent36.break.minutes` (default 5). **Stop work** ends the session with a summary of time worked and breaks taken.

<p align="center"><img src="docs/assets/break-blackhole.gif" width="49%" alt="Black hole break effect" /> <img src="docs/assets/break-shatter.gif" width="49%" alt="Shatter break effect" /></p>

### ✦ Command bar
Type a task and press <kbd>Enter</kbd>. The agent runs in a **Claude tab**, a **terminal**, or an **isolated git worktree** on its own branch, so parallel agents never collide. Press <kbd>/</kbd> from anywhere in the dashboard to jump to it.

### ▤ Sessions board
Put Vibenaut beside a Claude tab and it stops being a dashboard: at 980px or narrower it becomes a **board of sessions**, nothing else. One card per running session, the one that needs you on top, then the ones that went quiet, then the busy ones. Each card answers "how is it doing?": what it is doing now, the time on this turn, plan progress with the current and next step, files and diff size, actions and pace. Click a card for its live view and steps. The **Sessions** button in the header brings the board up at any width; **Dashboard** takes you back.

### ◧ Agent Mode
<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>A</kbd> switches VS Code into a layout built for supervising agents:

```
┌──────────────────────────┬─────────────────────┐
│                          │   Claude Code       │  ⅔
│     Vibenaut      ├─────────────────────┤
│                          │   terminal          │  ⅓
└──────────────────────────┴─────────────────────┘
```

Clutter is hidden and the matching color theme is applied. Press it again to restore your layout and settings.

### ⎇ PRs & CI · ▲ Deployments
GitHub or GitLab (including self-hosted) pull requests show CI status, reviews, an **AGENT** badge on bot-authored PRs, and filters. Deployments from **Vercel, Netlify, Render, GitHub Actions and GitLab CI** highlight production and link to the live URL and logs.

### 🎨 Your theme, or one of ours
By default Vibenaut matches your VS Code color theme. Prefer something louder? **Neon · Aurora · Ember · Matrix · Daylight** each theme the dashboard *and* ship a matching full VS Code color theme. Switch with the swatches in the header.

<img src="docs/assets/themes.png" alt="Themes: Neon, Aurora, Ember, Matrix, Daylight" width="100%" />

## 🚀 Quick start

**Fastest:** download `agent36-mission-control.vsix` from the [latest release](https://github.com/MusabMahmoodh/agent36-mission-control/releases/latest), then run `code --install-extension agent36-mission-control.vsix` (or **Extensions: Install from VSIX…**).

**From source:**

```bash
git clone https://github.com/MusabMahmoodh/agent36-mission-control
cd agent36-mission-control
npm install && npm run package
code --install-extension agent36-mission-control.vsix
```

Reload VS Code. Vibenaut opens on startup, and the **Get started** checklist in the inbox walks you through setup in about two minutes:

1. **Connect GitHub** (uses your VS Code account, no token) or GitLab
2. **Connect a deployment platform**: Vercel, Netlify or Render (GitHub Actions / GitLab CI work automatically)
3. **Enable live agent alerts** (optional, one click)
4. **Ask an agent something** in the command bar, then try **Agent Mode**

> **WSL / Remote / Codespaces:** install it on the remote side. From a terminal inside the remote window run `code --install-extension agent36-mission-control.vsix`. See [docs/getting-started.md](docs/getting-started.md#remote-wsl-ssh-codespaces).

## ⌨️ Shortcuts

| Keys | |
|---|---|
| <kbd>/</kbd> · <kbd>Ctrl+Alt+K</kbd> | Ask an agent (command bar) |
| <kbd>Ctrl+Alt+M</kbd> | Open Vibenaut |
| <kbd>Ctrl+Alt+I</kbd> | Open notifications |
| <kbd>Ctrl+Alt+A</kbd> | Toggle Agent Mode |
| <kbd>Ctrl+Alt+N</kbd> | Launch an agent (tab · terminal · worktree · Codex · any CLI) |
| <kbd>B</kbd> | Take a break (inside the dashboard) |
| <kbd>?</kbd> | Shortcut help inside the dashboard |

## 🔒 Privacy

- **No telemetry, no backend.** Everything runs inside your editor.
- API tokens live in VS Code **SecretStorage**, never in files.
- Live agent alerts are written to a local file (`~/.claude/agent36-events.jsonl`). **No ports are opened.**
- Claude usage comes from Claude Code's own cache of `/usage` (`~/.claude.json`, percentages and reset times only) and token counts from its local transcripts. No credentials are read and nothing is uploaded.
- The only network calls go to the providers you connect (GitHub, GitLab, Vercel, Netlify, Render).

## 🧭 How it works

```
 Claude Code transcripts ─┐      ┌─► Inbox engine ──► notifications · toasts · badge
 hook event feed ─────────┤      │
 git (status, worktrees) ─┼─► Controller (state) ─► diff-sync ─► webviews (dashboard · sidebar · notifications)
 GitHub / GitLab APIs ────┤      │
 Vercel / Netlify / Render┤      └─► Agent launcher ─► Claude tab · terminal · git worktree
 architecture indexer ────┘
```

Read [docs/architecture.md](docs/architecture.md) for the details: how sessions are reconstructed from transcripts, how the inbox decides what's news, and how it stays responsive on large monorepos.

## 🗺️ Roadmap

- [ ] Publish to the VS Code Marketplace and Open VSX
- [ ] Railway, Fly.io, Cloudflare Pages and AWS Amplify providers
- [ ] MCP server so agents can query CI, deploy and inbox state themselves
- [ ] PR actions: merge, re-run checks, check out into a worktree
- [ ] Live activity for Copilot, Codex and Cline sessions
- [ ] Shareable team view

Have an idea? [Open a feature request](https://github.com/MusabMahmoodh/agent36-mission-control/issues/new?template=feature_request.yml).

## 🤝 Contributing

PRs are very welcome. Adding a deployment provider is about 40 lines. See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/providers.md](docs/providers.md).

```bash
npm install
npm run watch            # rebuild on change, then press F5 for an Extension Development Host
npm run test:unit        # fast logic tests
npm run test:integration # full test in a throwaway VS Code
npm run preview          # screenshots + GIFs of every view into preview/ (needs Chrome or Edge)
```

## Inspiration

The ideas come from the best agent-first tools: the agent inbox (Antigravity's Agent Manager), multi-file review (Zed), "fix it" agents on failing CI (Copilot coding agent, Conductor), parallel worktree agents (Conductor, Cursor background agents) and a single prompt box (Cursor, Warp), all brought into the editor you already use.

## License

[MIT](LICENSE) © Musab Mahmoodh

<div align="center"><sub>If Vibenaut saves you a context switch, a ⭐ helps others find it.</sub></div>
