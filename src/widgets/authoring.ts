import { WIDGET_ICONS, WIDGET_LIMITS, type WidgetKind } from '../shared/widgets';
import { KNOWN_APPS } from '../shared/apps';

/**
 * The authoring guide an agent follows to build a custom widget. It is saved as AUTHORING.md next to the
 * widgets and pasted into the agent's first prompt, so Claude Code, Copilot or any other agent has the
 * whole contract in front of it: the spec, the data contracts, the hard rules and how to validate.
 */

export interface AuthoringPaths {
  /** `.mission-control/widgets` in the workspace (absolute) */
  projectDir?: string;
  /** `~/.agent36/widgets` (absolute) */
  userDir: string;
  /** absolute path of the command-line validator (dist/widget-validate.js) */
  validator: string;
  /** workspace root, for the "never touch" list */
  root?: string;
  platform: string;
}

export function authoringDoc(p: AuthoringPaths): string {
  const node = process.platform === 'win32' ? 'node' : 'node';
  return `# Custom widgets for Agent36 Mission Control (spec v1)

You are adding a widget to the Mission Control dashboard in VS Code. **A widget is a JSON file; you never
write extension code.** The extension validates the file strictly and draws it with a generic renderer.
Anything outside the rules below is rejected and shown as an error card, so follow them exactly.

## Where files go

- Project widget (shared with the repo): \`${p.projectDir ?? '<workspace>/.mission-control/widgets'}/<id>.widget.json\`
- Personal widget (shows in every project, e.g. email): \`${p.userDir}/<id>.widget.json\`
- Scripts for \`command\` sources: a \`scripts/\` folder next to the widget file.
- **Never modify** the extension itself: not \`src/\`, \`webview/\`, \`dist/\`, \`package.json\` of this extension, nor the
  installed extension folder. Only \`.mission-control/widgets/**\` and \`~/.agent36/widgets/**\`.

The dashboard watches both folders and reloads a widget the moment its file changes.

## Two kinds of widget

1. **Launchers**: a card of buttons that open apps or pages beside VS Code (\`"view": "launchers"\` with a \`static\` source whose data is
   \`{ "links": [ { "label", "url", "icon"? } ] }\`). When a site allows framing, the page can be shown *inside* the card instead
   (\`"view": "browser"\` + a \`browser\` source). Most big apps (Gmail, Slack, Discord, GitHub, Jira, Notion, Teams) send X-Frame-Options
   and **cannot** be framed; the extension checks and shows a notice instead of a blank frame. Some have an embeddable variant (see
   the table below): YouTube and Spotify players, Figma and Loom embeds, Discord's server widget, Google Calendar for public calendars.
   For anything that can't be framed, give the user a launcher button, and offer live data as an app (next point).
2. **Apps**: cards with live data.
   - **Tool-backed**: the app exposes REST or a CLI: \`http\` + \`map\` (secrets by name), or a \`command\` with a small script.
   - **Custom**: built here from the same parts, plus claude.ai connectors through Claude (\`agent\`). **Interview the user first**
     (see "Custom apps" below), agree a short plan, then build.

### Well-known apps: what each can be here

| App | Inside the card? | Live data |
|---|---|---|
${KNOWN_APPS.map((a) => `| ${a.name} | ${a.embed ? `${a.embed.what}: \`${a.embed.example}\`` : 'no (blocks frames); launcher only'} | ${a.data === 'none' ? '—' : a.dataHint ?? a.data} |`).join('\n')}

Localhost dev servers and self-hosted tools you control usually allow framing (or can be configured to).

## The file

\`\`\`jsonc
{
  "$schema": "agent36-widget/v1",
  "id": "upcoming-meetings",          // [a-z0-9-], 1-40 chars, must equal the file name
  "title": "Upcoming meetings",       // max ${WIDGET_LIMITS.title} chars
  "description": "Next events from Google Calendar",   // optional
  "icon": "calendar",                 // optional, from the icon list below
  "column": "L",                      // optional: L | C | R (the user can move it later)
  "view": "list",                     // list | stats | table | progress | links | text
  "source": { ... },                  // see Sources
  "empty": "No meetings in the next 24 h",             // optional, shown when there is nothing
  "actions": [ { "label": "Open calendar", "url": "https://calendar.google.com" } ]   // optional, max ${WIDGET_LIMITS.actions}
}
\`\`\`

No other keys. Every string is plain text (max ${WIDGET_LIMITS.str} chars): **no HTML, no Markdown, no CSS, no scripts**.

### Sources

| type | what it does | rules |
|---|---|---|
| \`static\` | \`"data": { ... }\` inline, already in the view's contract | |
| \`file\` | \`"path": "relative/file.json"\` read from the workspace or the widgets folder | no \`..\`, no absolute paths; \`"every"\` seconds (min ${WIDGET_LIMITS.minEvery}) |
| \`command\` | \`"command": "node .mission-control/widgets/scripts/x.js"\` runs in the project folder (personal widgets: in \`~/.agent36/widgets\`) with the project's \`.env\` loaded; **stdout must be one JSON object** in the view's contract | trusted workspaces only; the user approves it once (again if the command changes); 20 s timeout; 256 KB output; \`"every"\` min ${WIDGET_LIMITS.minEvery} s |
| \`http\` | GET \`"url"\` (https only) and parse JSON | optional \`"headers"\`; secret values are **never** written: use \`{"Authorization": {"secret": "gh-token"}}\` and the user is asked for the value (kept in VS Code SecretStorage); optional \`"map"\` (below); 10 s timeout |
| \`agent\` | runs Claude Code headless on an interval with \`"prompt"\` and expects the JSON back; Claude can use the user's claude.ai connectors (Gmail, Google Calendar, Drive, …) | \`"every"\` min ${WIDGET_LIMITS.minAgentEvery} s (default 900); runs only while the dashboard is visible; the user opts in once (it uses their Claude usage); **the prompt must say it is read-only** (include the words "read-only" and "do not send, change or delete anything") and must describe the exact JSON to return |
| \`browser\` | shows \`"url"\` (https) inside the card; optional \`"pages": [{"label","url"}]\` become tabs (max ${WIDGET_LIMITS.pages}, the first is the default) and \`"height"\` in px (${WIDGET_LIMITS.minHeight}–${WIDGET_LIMITS.maxHeight}, default 340); requires \`"view": "browser"\` | the page must allow embedding (no X-Frame-Options / frame-ancestors refusal); the extension checks once an hour and shows a notice instead of a blank frame; the frame is sandboxed |

\`http\` + \`map\` shapes any API response without code, with dotted paths:
\`"map": { "items": "$", "title": "title", "subtitle": "user.login", "time": "updated_at", "url": "html_url", "badge": "state" }\`
for a list (\`"$"\` = the response itself), \`"map": { "stats": [ { "label": "Open issues", "value": "open_issues_count" } ] }\` for stats,
\`"map": { "text": "message" }\` for text.

### Data contracts (what a source returns, strictly, no extra keys)

- \`list\`: \`{ "items": [ { "title", "subtitle"?, "time"? (ISO date-time, shown as "in 2h" / "3m ago"; other short text is shown as-is), "badge"?: { "text", "tone"? }, "icon"?, "url"? (https), "file"? (workspace-relative), "unread"?: bool } ] }\` — max ${WIDGET_LIMITS.items} items
- \`stats\`: \`{ "stats": [ { "label", "value" (string or number), "delta"?, "tone"? } ] }\` — max ${WIDGET_LIMITS.stats}
- \`table\`: \`{ "columns": ["A", "B"], "rows": [["a1", "b1"], ...] }\` — max ${WIDGET_LIMITS.columns} columns, ${WIDGET_LIMITS.rows} rows; cells are text, numbers, booleans or null
- \`progress\`: \`{ "bars": [ { "label", "value": number, "max"?: number (default 100), "tone"? } ] }\` — max ${WIDGET_LIMITS.bars}
- \`links\`: \`{ "links": [ { "label", "url" (https), "icon"? } ] }\` — max ${WIDGET_LIMITS.links}
- \`text\`: \`{ "text": "plain text, line breaks allowed" }\` — max ${WIDGET_LIMITS.text} chars
- \`launchers\`: same as \`links\`, drawn as big buttons (an app launcher card)
- \`browser\`: no data; the \`browser\` source *is* the content
- Any source may answer \`{ "error": "Connect Gmail in Claude Code's /mcp first" }\`: shown as a notice in the card instead of failing silently.

\`tone\` is one of \`ok | warn | bad | info | muted\` (theme colours; there are no custom colours).

### Actions (on the widget, max ${WIDGET_LIMITS.actions}; list items take \`url\` or \`file\`)

Each has a \`label\` (+ optional \`icon\`) and exactly one of: \`"url": "https://…"\` (open), \`"file": "src/x.ts"\` (open in the editor),
\`"copy": "text"\` (copy to clipboard), \`"prompt": "…"\` (start a Claude Code session with that prompt). Nothing else: no commands, no writes.

## Hard rules (enforced in code)

1. No HTML, CSS or JavaScript anywhere, in the file or in returned data. Unknown keys are rejected.
2. Views, tones and icons only from the allow-lists. Sizes are capped (above).
3. Read-only. A click can only open an https URL or a workspace file, copy text, or start an agent with a prompt.
4. No secrets in files. Anything token-like (\`ghp_\`, \`sk-\`, \`xox\`, JWTs, long hex/base64, \`?token=\`) makes the whole file invalid.
   Reference secrets by name (\`{"secret": "name"}\`) or read them from \`.env\` inside a \`command\` script.
5. \`command\` and \`agent\` run only in trusted workspaces and after the user approved that widget. Changing the command or prompt asks again.
6. Minimum intervals as above; failures back off; nothing runs while the dashboard is hidden or the user is on a break.
7. A broken widget never breaks the dashboard: it becomes an error card with the reason, **Fix with agent** and **Open file**.
8. Agents never modify the extension itself.

## How to test

1. Save the file. The dashboard validates it immediately; an invalid file shows the reason in its card.
2. From a terminal, validate the file and run its source once:
   \`${node} "${p.validator}" <path-to>/<id>.widget.json --run\`
   (\`--run\` executes \`static\`, \`file\`, \`command\` and \`http\` sources; add \`--agent\` to also run an \`agent\` source, which costs usage.)
   It prints the first problem it finds, or the validated data. Exit code 0 means valid.
3. In VS Code, **Agent36: Validate Custom Widget** does the same for an installed widget.
4. For a \`command\` or \`agent\` widget, the user clicks **Allow** on the card once; the data appears after the first run.

## Examples

Upcoming meetings (agent + Google Calendar connector):
\`\`\`json
{ "$schema": "agent36-widget/v1", "id": "upcoming-meetings", "title": "Upcoming meetings", "icon": "calendar", "column": "L", "view": "list",
  "source": { "type": "agent", "every": 900,
    "prompt": "Read-only task, do not send, change or delete anything. Using the Google Calendar connector, list my next 5 events from now on my primary calendar. Return JSON only: {\\"items\\": [{\\"title\\": \\"<event title>\\", \\"subtitle\\": \\"<location or first attendee>\\", \\"time\\": \\"<start as ISO 8601>\\", \\"url\\": \\"<htmlLink>\\"}]}" },
  "empty": "No upcoming events", "actions": [ { "label": "Open calendar", "url": "https://calendar.google.com" } ] }
\`\`\`

Unread email (agent + Gmail connector), personal widget in \`~/.agent36/widgets/unread-email.widget.json\`:
\`\`\`json
{ "$schema": "agent36-widget/v1", "id": "unread-email", "title": "Unread email", "icon": "mail", "view": "list",
  "source": { "type": "agent", "every": 900,
    "prompt": "Read-only task, do not send, change, archive or delete anything. Using the Gmail connector, list my 8 most recent unread messages in the inbox. Return JSON only: {\\"items\\": [{\\"title\\": \\"<subject>\\", \\"subtitle\\": \\"<sender name>\\", \\"time\\": \\"<received as ISO 8601>\\", \\"url\\": \\"https://mail.google.com/mail/u/0/#inbox/<message id>\\", \\"unread\\": true}]}" },
  "empty": "Inbox zero", "actions": [ { "label": "Open Gmail", "url": "https://mail.google.com" } ] }
\`\`\`

Open TODOs in this repo (command + a small script):
\`\`\`json
{ "$schema": "agent36-widget/v1", "id": "open-todos", "title": "Open TODOs", "icon": "checklist", "view": "list",
  "source": { "type": "command", "command": "node .mission-control/widgets/scripts/todos.js", "every": 300 }, "empty": "No TODOs left" }
\`\`\`
with \`scripts/todos.js\` printing \`{"items":[{"title":"TODO: handle retries","subtitle":"src/api/client.ts:42","file":"src/api/client.ts"}]}\`.

Outdated packages (command + stats): \`"command": "node .mission-control/widgets/scripts/outdated.js"\` where the script runs \`npm outdated --json\`
and prints \`{"stats":[{"label":"Outdated","value":7,"tone":"warn"},{"label":"Major","value":2,"tone":"bad"}]}\`.

A YouTube playlist inside the dashboard (browser app, no script, no agent run):
\`\`\`json
{ "$schema": "agent36-widget/v1", "id": "focus-music", "title": "Focus music", "icon": "play", "column": "R", "view": "browser",
  "source": { "type": "browser", "url": "https://www.youtube.com/embed/videoseries?list=PLxxxxxxxx", "height": 320,
    "pages": [ { "label": "Lo-fi", "url": "https://www.youtube.com/embed/videoseries?list=PLxxxxxxxx" }, { "label": "Piano", "url": "https://www.youtube.com/embed/videoseries?list=PLyyyyyyyy" } ] },
  "actions": [ { "label": "Open YouTube", "url": "https://www.youtube.com" } ] }
\`\`\`

## Custom apps: interview first

When the request is open-ended ("a widget for my side project", "something for standups"), do not guess. Ask the user, **one question at a
time**, and wait for each answer:
1. What exactly should it show? (the 3–5 things they want to see at a glance)
2. Where does that data live? (a website to embed · an API · a CLI or script · files in the repo · email / calendar / another connector)
3. How should it look? (list · stats · table · progress · links · text · the page itself)
4. How fresh does it need to be? (refresh interval; remember the minimums)
5. What should clicking an item do? (open a URL · open a file · copy · start an agent · nothing)
6. Where should it live? (this project · every project) and in which column.
Then write a 3-line plan (kind, source, view), get an OK, build it, validate it and show the user the file path. Keep secrets out of the file.

Open GitHub issues (http + map + a secret):
\`\`\`json
{ "$schema": "agent36-widget/v1", "id": "gh-issues", "title": "Open issues", "icon": "issues", "view": "list",
  "source": { "type": "http", "url": "https://api.github.com/repos/OWNER/REPO/issues?state=open&per_page=10", "every": 300,
    "headers": { "Authorization": { "secret": "gh-token" } },
    "map": { "items": "$", "title": "title", "subtitle": "user.login", "time": "updated_at", "url": "html_url" } } }
\`\`\`
(For a public repo leave \`headers\` out. The user types the token once; it goes to SecretStorage, never to the file.)

## Icons

${WIDGET_ICONS.join(', ')}

## When you are done

Tell the user the file name, where it is, how often it refreshes, and that for \`command\` / \`agent\` widgets they click **Allow** on the card once.
Platform: ${p.platform}.
`;
}

/** The first prompt for the agent: the user's request, then the whole guide. */
export function authoringPrompt(ask: string, scope: 'project' | 'user', p: AuthoringPaths, doc: string, kind: WidgetKind = 'custom', details: Record<string, string> = {}): string {
  const dir = scope === 'user' ? p.userDir : (p.projectDir ?? '.mission-control/widgets');
  const where = `Write it as a ${scope === 'user' ? `personal widget in ${dir}` : `project widget in ${dir}`} (create the folder if needed).`;
  const known = Object.entries(details)
    .filter(([, v]) => v && v.trim())
    .map(([k, v]) => `- ${k}: ${v.trim()}`)
    .join('\n');
  let head: string;
  if (kind === 'launchers')
    head = `Add a **launchers** widget to my Mission Control dashboard: buttons that open apps or pages beside VS Code, and, where a site allows
framing, the page inside the card. What I want: **${ask.trim()}**
${known ? `\nWhat I already answered:\n${known}\n` : ''}
${where} Use \`"view": "launchers"\` (static links) or, for a page that allows embedding, \`"view": "browser"\` with a \`browser\` source (YouTube
needs an /embed URL). Check the "Well-known apps" table: if an app can't be framed, keep it as a launcher button and tell me how its live data
could come in as an app. Validate before you finish.`;
  else if (kind === 'tool')
    head = `Add a **tool-backed app** widget to my Mission Control dashboard. It should show: **${ask.trim()}**
${known ? `\nWhat I already answered:\n${known}\n` : ''}
${where} Pick the source that fits: \`http\` + \`map\` for an API (secrets by name only), a \`command\` with a small script for a CLI or anything
local (repo, npm, git, files), an \`agent\` source when the data lives in my email, calendar or another claude.ai connector. Choose the view
that fits the data, keep the title short, and validate with the command in "How to test" before you finish. If something important is
unclear (which API, which account, which repo), ask me before writing the file.`;
  else
    head = `Add a **custom** widget to my Mission Control dashboard. What I want: **${ask.trim()}**
${known ? `\nWhat I already answered:\n${known}\n` : ''}
${where} ${details.interview === 'no' ? 'Build it directly from the guide below; ask only if something is genuinely unclear.' : 'Before writing anything, interview me following "Custom apps: interview first" in the guide below: one question at a time, skip the ones already answered above, then a 3-line plan, wait for my OK, then build and validate.'}`;
  return `${head}
Do not touch the extension's own code. The same guide is saved as ${dir}/AUTHORING.md.

---

${doc}`;
}

/** The prompt behind "Fix with agent" on an error card. */
export function fixPrompt(file: string, error: string, dir: string): string {
  return `The Mission Control custom widget file ${file} isn't valid. The dashboard rejected it with:

    ${error}

Fix the file so it follows the spec (see ${dir}/AUTHORING.md: strict JSON, only the allowed keys, plain text, no secrets, read-only actions; a source must return exactly the view's data contract). Validate it with the command in that guide's "How to test" section, then tell me what was wrong. Do not touch the extension's own code.`;
}
