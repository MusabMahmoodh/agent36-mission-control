# Configuration

Mission Control works with zero configuration. Everything below is optional.

## Settings

| Setting | Default | Description |
|---|---|---|
| `agent36.openOnStartup` | `true` | Open the dashboard when a workspace opens |
| `agent36.theme` | `auto` | `auto` (match VS Code), `vscode`, `neon`, `aurora`, `ember`, `matrix`, `daylight` |
| `agent36.layout` | `["inbox","agents","prs","deploys","code"]` | Widget order; remove an entry to hide that widget |
| `agent36.refreshSeconds` | `60` | Poll interval for PRs, CI and deployments (min 20) |
| `agent36.notifications.toasts` | `important` | `important` (failures + agents that need you), `all`, `off` |
| `agent36.fixWith` | `tab` | Where **Fix with agent** runs: `tab`, `terminal`, `worktree` |
| `agent36.agentMode.applyTheme` | `false` | Switch VS Code to the matching Agent36 color theme in Agent Mode |
| `agent36.break.minutes` | `5` | Default break length in minutes |
| `agent36.break.animation` | `random` | `random`, `blackhole`, `shatter`, `warp` |
| `agent36.break.remindEvery` | `50` | Suggest a break after this many minutes of focus (`0` = off) |
| `agent36.git.provider` | `auto` | `auto` (from the origin remote), `github`, `gitlab`, `none` |
| `agent36.gitlab.host` | `https://gitlab.com` | Base URL for self-hosted GitLab |
| `agent36.deploy` | `[]` | Deployment targets (prefer `.mission-control.json`, below) |

## `.mission-control.json`

A per-repo file at the workspace root. It's safe to commit because it holds no secrets, and it overrides the settings above for that repo. The **Connect…** commands write it for you, and the ⚙ button opens it. Your editor validates it against a JSON schema.

```jsonc
{
  "git": { "provider": "gitlab", "host": "https://gitlab.example.com" },
  "deploy": [
    { "provider": "vercel", "project": "prj_abc123", "team": "team_xyz", "label": "Vercel · web" },
    { "provider": "netlify", "project": "site-id", "label": "Docs site" },
    { "provider": "render", "project": "srv-123", "label": "API" },
    { "provider": "github-actions" }
  ],
  "layout": ["inbox", "agents", "code"],
  "refreshSeconds": 30,
  "templates": [
    { "id": "release-notes", "name": "Release notes", "description": "Draft notes from the merged PRs", "icon": "book",
      "body": "Write release notes for {{version}} on {{branch}}. Tone: {{tone:short,detailed}}." }
  ]
}
```

`templates` are the project's prompt templates (the **Templates** card). Each has an `id`, a `name`, an optional one-line `description` and codicon `icon`, and a `body` with `{{blanks}}`: `{{name|default}}`, `{{name:a,b,c}}` for a choice, `{{name_long}}` for a multi-line field; `{{branch}}`, `{{changedFiles}}`, `{{activeFile}}`, `{{selection}}`, `{{repo}}`, `{{failingPR}}`, `{{failingCI}}` and `{{date}}` are filled in automatically. Templates for "just me" live in VS Code's global state instead. Never put tokens in a template; the editor warns when a body looks like it holds one.

| `deploy[].provider` | `project` | Token |
|---|---|---|
| `vercel` | project id (omit for all) · optional `team` id | [Vercel token](https://vercel.com/account/tokens) |
| `netlify` | site id (omit for the 6 most recent sites) | [Netlify PAT](https://app.netlify.com/user/applications#personal-access-tokens) |
| `render` | service id (omit for all) | [Render API key](https://dashboard.render.com/u/settings#api-keys) |
| `github-actions` | `owner/repo` (defaults to origin) | VS Code GitHub sign-in |
| `gitlab-ci` | `group/project` (defaults to origin) | GitLab token |

## Custom widgets

Widget files live in `<workspace>/.mission-control/widgets/<id>.widget.json` (project, safe to commit: it holds no secrets) and `~/.agent36/widgets/<id>.widget.json` (personal, every project). Both folders are watched. `AUTHORING.md` next to them is the guide agents follow; `media/agent36-widget.schema.json` validates `*.widget.json` in the editor. Approvals for `command` and `agent` widgets are stored per workspace (project widgets) or globally (personal widgets); secrets an `http` widget references by name are stored in SecretStorage as `agent36.widget.secret.<name>`. The spec and the rules are in [custom-widgets.md](custom-widgets.md).

## Tokens

Tokens are stored in VS Code **SecretStorage** (your OS keychain), never in settings or files. **Agent36: Forget Stored Token…** removes one. GitHub uses VS Code's built-in authentication; sign out from the Accounts menu.

## Live agent hooks

**Agent36: Install Claude Code Live Hooks** adds `PreToolUse`, `PostToolUse`, `Notification`, `Stop`, `UserPromptSubmit` and `SessionStart` hooks to `.claude/settings.local.json` (personal, not committed). Each hook appends one JSON line to `~/.claude/agent36-events.jsonl` and always exits 0, so it can never block or slow the agent. The file rotates at 5 MB.

Environment overrides: `CLAUDE_CONFIG_DIR` (where Claude Code keeps transcripts) and `AGENT36_EVENTS_FILE` (the event feed path).

## Commands

All commands are in the Command Palette under **Agent36**:

| Command | Shortcut |
|---|---|
| Open Mission Control | <kbd>Ctrl+Alt+M</kbd> |
| Open Notifications | <kbd>Ctrl+Alt+I</kbd> |
| Ask an Agent… (command bar) | <kbd>Ctrl+Alt+K</kbd> |
| Launch New Agent… | <kbd>Ctrl+Alt+N</kbd> |
| Toggle Agent Mode | <kbd>Ctrl+Alt+A</kbd> |
| Take a Break… · End Break · Extend Break by 5 Minutes | <kbd>B</kbd> in the dashboard |
| Select Theme… · Snooze Notifications… · Mark All Notifications Read | |
| Connect Git Provider… · Connect / Remove Deployment Platform… · Forget Stored Token… | |
| Install Claude Code Live Hooks · Open .mission-control.json · Rebuild Architecture Map · Refresh Everything | |
| Add Custom Widget… · Validate Custom Widget… | **+ Add widget** in Customize layout |
