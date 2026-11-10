# Getting started

## Requirements

- VS Code **1.90+** (Cursor, Windsurf and VSCodium work too, since they run VS Code extensions)
- `git` on your PATH
- Optional: the [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code) extension or CLI, for live agent tracking and one-click fixes

## Install

Until Mission Control is on the Marketplace, build the `.vsix` yourself (about 20 seconds):

```bash
git clone https://github.com/MusabMahmoodh/agent36-mission-control
cd agent36-mission-control
npm install
npm run package                     # → agent36-mission-control.vsix
code --install-extension agent36-mission-control.vsix
```

Or download the `.vsix` from the latest [GitHub Release](https://github.com/MusabMahmoodh/agent36-mission-control/releases) and run **Extensions: Install from VSIX…** from the Command Palette.

Reload the window. Mission Control opens automatically (turn this off with `agent36.openOnStartup`), or press <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>M</kbd>.

## The first two minutes

The **Get started** checklist at the top of the Inbox tracks setup:

| Step | What happens |
|---|---|
| **Connect GitHub or GitLab** | GitHub uses the account you're already signed into in VS Code. GitLab asks for a URL (self-hosted is fine) and a `read_api` token. |
| **Connect a deployment platform** | Pick Vercel, Netlify or Render, paste an API token, then choose the team and project. GitHub Actions / GitLab CI appear automatically once git is connected. |
| **Install Claude Code** | Opens the extension page if it's missing. |
| **Enable live agent alerts** | Adds hooks to `.claude/settings.local.json` so "needs you" appears within a second. Optional: without hooks the transcripts are read every 2 s. |
| **Launch your first agent** | Type a task in the command bar (<kbd>/</kbd>) and press Enter. |
| **Try Agent Mode** | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>A</kbd>: dashboard left, Claude top-right, terminal bottom-right. |

You can hide the checklist at any time; it disappears on its own once every step is done.

## Where things live

- **Mission Control** (editor tab): the full dashboard.
- **Activity bar → Mission Control**: two views. **Notifications** (with an unread badge) and a compact dashboard.
- **Status bar**: agents, PRs and deploy health on the left; a 🔔 bell with the unread count on the right.

## Remote: WSL, SSH, Codespaces

Mission Control runs where your code is, in the remote extension host, so it can read git and Claude Code's transcripts there.

- **From a terminal inside the remote window:** `code --install-extension agent36-mission-control.vsix`
- **From a WSL shell outside VS Code:** `~/.vscode-server/bin/<commit>/bin/code-server --install-extension /path/to/agent36-mission-control.vsix`

Live hook alerts work across Windows and WSL windows at the same time. Each window reads a shared event file and keeps only the events for its own folder.

## Uninstall

`code --uninstall-extension agent36.agent36-mission-control`. If you installed hooks, remove the entries marked `agent36-hook` from `.claude/settings.local.json`. Delete `~/.claude/agent36-events.jsonl` if you like.
