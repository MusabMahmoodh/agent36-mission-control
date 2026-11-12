# Custom widgets

Add your own widgets to the dashboard by asking for them: *"I need my unread email here"*, *"list my next 5 meetings"*, *"open TODOs in this repo"*. An agent (Claude Code or Copilot) writes the widget; you approve it once; it shows up in its column and behaves like every other widget: movable, hideable, resizable, expandable.

The design decision that makes this safe: **agents write a spec, not extension code.** A custom widget is a small JSON file that follows a strict, versioned schema, and the extension draws it with a generic renderer. The extension validates every file against rules enforced in code. Anything outside them is rejected and shown as an error card, never partly rendered. An update of the extension can't wipe your widgets, a bad widget can't break the dashboard, and nothing an agent writes can run inside the webview.

## Two kinds of widget

| Kind | What it is | How it is made |
|---|---|---|
| **Launchers** | A card of buttons that open your apps beside VS Code (browser or desktop app). When a site allows framing, the page shows *inside* the card instead: YouTube and Spotify players, Figma, Loom, docs, your own or self-hosted apps. Tabs when several pages can be shown; reload; open in browser. | The wizard writes the file itself, instantly. No agent, no usage. |
| **Apps** with live data | **Tool-backed**: the app exposes REST or a CLI (issues, builds, packages, errors, messages via a bot). **Custom**: anything else, built here, including email and calendar through your claude.ai connectors. | An agent. Tool-backed: the wizard asks what to show, where the data comes from, how fresh and how to show it. Custom: the agent **interviews you first**, one question at a time, agrees a 3-line plan, then builds (untick "ask me first" to build straight away). |

Why no "the whole app inside the card" kind: most big apps (Gmail, Slack, Discord, GitHub, Jira, Notion, Teams, WhatsApp, X, LinkedIn, ChatGPT) send `X-Frame-Options` and refuse to be framed by anything, and the sign-in pages of Google, Microsoft and GitHub refuse too. That is the browser's rule, not ours. For those the honest shape is a launcher button plus live data through an API, a bot token or a connector. The wizard knows about 30 well-known apps and says up front what each can be; the same table is in the authoring guide.

## Adding one

1. Open **Customize layout** (the layout button in the header) and click **+ Add widget**, or open the **Agents** menu, or run `Vibenaut: Add Custom Widget…`.
2. **Launchers**: type one button per line, an app name (Discord, Slack, Jira…), a URL, or `Label | https://…`. **Check & add** probes every page: each one says *shows inside* or *opens outside*, with the reason and what live data would need. YouTube, Spotify, Loom, Figma and Miro links are turned into their embed URLs. Untick "show a page inside the card" to get buttons only.
   **Apps**: a tool-backed app wants what to show plus any API URL or command you already know; a custom app wants a description and what it may need.
3. Choose where it lives (**this project** or **every project**) and, for agent-built widgets, which agent (Claude Code by default; Copilot if installed). Launchers are written right away; apps open the agent with the full authoring guide and your answers.
4. The dashboard picks the file up the moment it is saved. A widget that runs a command or Claude Code asks you to **Allow** it once (again if the command or prompt changes). A page shown inside is re-checked once an hour; a refusal shows as a notice with **Open in browser** instead of a blank frame.

The same guide is saved as `AUTHORING.md` next to the widgets, so any agent can follow it later ("add a badge for overdue items to the meetings widget").

## Where files live

| | Path | Shows in |
|---|---|---|
| Project widget | `<workspace>/.mission-control/widgets/<id>.widget.json` | this project (commit it to share it) |
| Personal widget | `~/.agent36/widgets/<id>.widget.json` | every project (email, calendar, your own links) |

Scripts for `command` sources go in a `scripts/` folder next to the file. Both folders are watched; edits reload the widget. The file name is the id: `[a-z0-9-]`, up to 40 characters.

## The spec (version 1)

```jsonc
{
  "$schema": "agent36-widget/v1",
  "id": "upcoming-meetings",          // must equal the file name
  "title": "Upcoming meetings",       // max 60 chars
  "description": "Next events from Google Calendar",   // optional
  "icon": "calendar",                 // optional, from the icon allow-list
  "column": "L",                      // optional default column: L | C | R
  "view": "list",                     // list | stats | table | progress | links | text
  "source": { "type": "agent", "every": 900, "prompt": "Read-only task, do not send, change or delete anything. …" },
  "empty": "No meetings in the next 24 h",             // optional
  "actions": [ { "label": "Open calendar", "url": "https://calendar.google.com" } ]   // optional, max 4
}
```

No other keys. Every string is plain text (max 300 characters). The JSON schema ships as `media/agent36-widget.schema.json` and is attached to `*.widget.json` in the editor, so you get completion and squiggles while typing.

### Sources

| type | What it does | Rules |
|---|---|---|
| `static` | `"data": { … }` inline, already in the view's contract | |
| `file` | reads a JSON file: `"path": "relative/file.json"` from the workspace or the widgets folder | no `..`, no absolute paths; `every` ≥ 30 s |
| `command` | runs `"command"` in the project folder (personal widgets: in `~/.agent36/widgets`) with the project's `.env` loaded; stdout must be one JSON object | **trusted workspaces only**; approved once; 20 s timeout; 256 KB output; `every` ≥ 30 s |
| `http` | GETs an **https** JSON URL; optional `headers` and `map` | header secrets are referenced by name: `{"Authorization": {"secret": "gh-token"}}`; you type the value once and it lives in VS Code SecretStorage; 10 s timeout |
| `agent` | runs Claude Code headless (`claude -p … --output-format json`) with `"prompt"` on an interval and expects the JSON back. This is how email and calendar work: Claude uses your own claude.ai connectors (Gmail, Google Calendar, Drive…) | `every` ≥ 300 s (default 900); runs only while the dashboard is visible; approved once, because it uses your Claude usage; the prompt must say it is read-only; the run gets no Bash, edit or write tools and is not saved as a session |
| `browser` | shows `"url"` inside the card (`"view"` must be `"browser"`); optional `"pages": [{"label","url"}]` become tabs (max 8) and `"height"` in px (160–1200, default 340) | https only; the frame is sandboxed; the extension reads the site's `X-Frame-Options` / `frame-ancestors` and shows a notice when the site refuses to be embedded |

`http` + `map` shapes any API response without code, with dotted paths:
`"map": { "items": "$", "title": "title", "subtitle": "user.login", "time": "updated_at", "url": "html_url", "badge": "state" }` for a list (`"$"` is the response itself), `"map": { "stats": [ { "label": "Open issues", "value": "open_issues_count" } ] }` for stats, `"map": { "text": "message" }` for text.

### Data contracts

What a source returns, strictly (unknown keys are rejected):

| view | shape | caps |
|---|---|---|
| `list` | `{ "items": [ { "title", "subtitle"?, "time"? (ISO, shown as "in 2h" / "3m ago"), "badge"?: { "text", "tone"? }, "icon"?, "url"? (https), "file"? (workspace-relative), "unread"? } ] }` | 50 items |
| `stats` | `{ "stats": [ { "label", "value", "delta"?, "tone"? } ] }` | 8 |
| `table` | `{ "columns": [...], "rows": [[...]] }` | 8 columns, 100 rows |
| `progress` | `{ "bars": [ { "label", "value", "max"? (100), "tone"? } ] }` | 20 |
| `links` | `{ "links": [ { "label", "url", "icon"? } ] }` | 30 |
| `text` | `{ "text": "plain text with line breaks" }` | 4000 chars |
| `launchers` | same as `links`, drawn as big buttons | 30 |
| `browser` | no data: the `browser` source is the content | |

Any source may answer `{ "error": "Connect Gmail in Claude Code's /mcp first" }`; it is shown as a notice in the card rather than failing silently. `tone` is `ok | warn | bad | info | muted` and maps to the theme's colours; there are no custom colours or CSS.

### Actions

Widget actions (max 4) and list items can only: open an **https** URL, open a **workspace file**, **copy** text, or **start an agent** with a prompt (through the same path as the command bar). Nothing else: no sending, no writes, no arbitrary commands from a click.

## The hard rules

These are enforced in code (`src/shared/widgets.ts`), with unit tests for each:

1. **No HTML, CSS or JavaScript** in a spec or in returned data. Every string is escaped on top of that. Unknown keys are rejected; there are no `style`, `class` or `html` fields.
2. Views, tones and icons come from allow-lists. Sizes are capped: items, string lengths (300), payload (256 KB), spec file (64 KB).
3. **Read-only.** Actions are limited to the four above.
4. **No secrets in files.** Anything token-like (`ghp_`, `github_pat_`, `sk-`, `xox…`, `AKIA…`, JWTs, private keys, long hex or base64 runs, `?token=` in a URL) makes the whole file invalid, with the reason. Secrets are referenced by name and live in SecretStorage, or in `.env` for a `command` script.
5. `command` and `agent` sources run **only in trusted workspaces** and after you approved that widget. Changing the command or prompt asks again.
6. Minimum intervals (30 s; 300 s for `agent`). Failures back off (×2 per failure, up to an hour). Nothing runs while the dashboard is hidden or a break is on.
7. A broken widget never breaks the dashboard: it renders as an error card with the reason, **Fix with agent** and **Open file**. A draw error in one widget is contained to that card.
8. Agents never modify the extension itself (`src/`, `webview/`, `dist/`, the installed extension folder). Only `.mission-control/widgets/**` and `~/.agent36/widgets/**`.

## Validating

- The dashboard validates every file on change and shows the first problem in the card.
- `Vibenaut: Validate Custom Widget…` re-reads a widget, runs its source once and reports.
- From a terminal (what the authoring guide tells agents to run):

  ```bash
  node <extension>/dist/widget-validate.js .mission-control/widgets/open-todos.widget.json --run
  ```

  `--run` executes `static`, `file`, `command` and `http` sources and checks the data against the view; add `--agent` to run an `agent` source once (it uses your Claude usage). Secrets for `http` come from `AGENT36_SECRET_<NAME>` in the environment when testing from a terminal. Exit code 0 means valid.

## Examples

**Upcoming meetings** (agent + Google Calendar connector), `~/.agent36/widgets/upcoming-meetings.widget.json`:

```json
{ "$schema": "agent36-widget/v1", "id": "upcoming-meetings", "title": "Upcoming meetings", "icon": "calendar", "column": "L", "view": "list",
  "source": { "type": "agent", "every": 900,
    "prompt": "Read-only task, do not send, change or delete anything. Using the Google Calendar connector, list my next 5 events from now on my primary calendar. Return JSON only: {\"items\": [{\"title\": \"<event title>\", \"subtitle\": \"<location or first attendee>\", \"time\": \"<start as ISO 8601>\", \"url\": \"<htmlLink>\"}]}" },
  "empty": "No upcoming events", "actions": [ { "label": "Open calendar", "url": "https://calendar.google.com" } ] }
```

**Focus music** (browser app: a YouTube playlist inside the dashboard, with two tabs), `~/.agent36/widgets/focus-music.widget.json`:

```json
{ "$schema": "agent36-widget/v1", "id": "focus-music", "title": "Focus music", "icon": "play", "column": "R", "view": "browser",
  "source": { "type": "browser", "url": "https://www.youtube.com/embed/videoseries?list=PLxxxxxxxx", "height": 340,
    "pages": [ { "label": "Lo-fi", "url": "https://www.youtube.com/embed/videoseries?list=PLxxxxxxxx" }, { "label": "Piano", "url": "https://www.youtube.com/embed/videoseries?list=PLyyyyyyyy" } ] },
  "actions": [ { "label": "Open in browser", "icon": "link-external", "url": "https://www.youtube.com/playlist?list=PLxxxxxxxx" } ] }
```

**Unread email** (agent + Gmail connector): the same shape with the Gmail connector and `"unread": true` on each item. If the connector is not connected (on Windows the Gmail connector often shows *Needs Auth* in Claude Code's `/mcp`), the card says *Connect Gmail in Claude Code's /mcp first* instead of failing silently.

**Open TODOs in this repo** (command + a small script), `.mission-control/widgets/open-todos.widget.json`:

```json
{ "$schema": "agent36-widget/v1", "id": "open-todos", "title": "Open TODOs", "icon": "checklist", "view": "list",
  "source": { "type": "command", "command": "node .mission-control/widgets/scripts/todos.js", "every": 300 }, "empty": "No TODOs left" }
```

with `scripts/todos.js` printing `{"items":[{"title":"TODO: handle retries","subtitle":"src/api/client.ts:42","file":"src/api/client.ts"}]}`.

**Outdated packages** (command + stats): a script that runs `npm outdated --json` and prints `{"stats":[{"label":"Outdated","value":7,"tone":"warn"},{"label":"Major","value":2,"tone":"bad"}]}`.

**Open GitHub issues** (http + map + a secret):

```json
{ "$schema": "agent36-widget/v1", "id": "gh-issues", "title": "Open issues", "icon": "issues", "view": "list",
  "source": { "type": "http", "url": "https://api.github.com/repos/OWNER/REPO/issues?state=open&per_page=10", "every": 300,
    "headers": { "Authorization": { "secret": "gh-token" } },
    "map": { "items": "$", "title": "title", "subtitle": "user.login", "time": "updated_at", "url": "html_url" } } }
```

The card asks for `gh-token` once; the value goes to SecretStorage, never to the file.

## How it works

- `src/shared/widgets.ts`: the contract (types, allow-lists, caps) and the validator for specs and data. Shared by the extension host, the webview and the CLI validator.
- `src/widgets/sources.ts`: runs a source (command, http, file, agent, static) with the timeouts and caps, and finds the Claude Code binary (PATH, `~/.local/bin`, or the one the Claude Code extension ships).
- `src/widgets/manager.ts`: watches both folders, approvals (per workspace for project widgets, global for personal ones), secrets, scheduling, back-off, the authoring and fix prompts.
- `src/widgets/authoring.ts`: the guide agents receive (`AUTHORING.md`).
- `webview/widgets/custom.ts`: the renderer and the **Add a widget** popup. Custom cards register with the layout system, so saved layouts can place them anywhere and layouts saved before a widget existed still work.
- `dist/widget-validate.js`: the command-line validator.
