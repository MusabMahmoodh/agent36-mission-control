import { embedUrl } from './widgets';

/**
 * Well-known apps and what they can be in the dashboard. Used by the Add-widget wizard (to say up front
 * what works: a launcher, an embed, data through an API or a connector), by the authoring guide and by the
 * notice a browser app shows when a site refuses to be framed. Pure data; no network.
 */

export type AppData = 'api' | 'cli' | 'connector' | 'bot' | 'none';

export interface KnownApp {
  id: string;
  name: string;
  /** hostnames (suffix match) */
  hosts: string[];
  /** codicon from the widget icon allow-list */
  icon: string;
  /** where a launcher sends you */
  launch: string;
  /** an embeddable variant, when the app has one */
  embed?: { what: string; example: string };
  /** how live data can reach a card */
  data: AppData;
  dataHint?: string;
}

export const KNOWN_APPS: KnownApp[] = [
  { id: 'discord', name: 'Discord', hosts: ['discord.com', 'discordapp.com'], icon: 'comment-discussion', launch: 'https://discord.com/app', data: 'bot',
    embed: { what: 'the server widget (who is online, an invite button; the server owner turns it on in Server Settings → Widget)', example: 'https://discord.com/widget?id=<serverId>&theme=dark' },
    dataHint: 'messages of a channel through a bot token: https://discord.com/api/v10/channels/<channelId>/messages with header Authorization = {"secret": "discord-bot"} (value "Bot <token>"); bots cannot read DMs' },
  { id: 'slack', name: 'Slack', hosts: ['slack.com'], icon: 'comment', launch: 'https://app.slack.com/client', data: 'api', dataHint: 'conversations.history / search.messages with a user or bot token (secret), or the slack CLI' },
  { id: 'gmail', name: 'Gmail', hosts: ['mail.google.com'], icon: 'mail', launch: 'https://mail.google.com', data: 'connector', dataHint: 'the Gmail connector through Claude Code (agent source), read-only' },
  { id: 'gcal', name: 'Google Calendar', hosts: ['calendar.google.com'], icon: 'calendar', launch: 'https://calendar.google.com', data: 'connector',
    embed: { what: 'public calendars only', example: 'https://calendar.google.com/calendar/embed?src=<calendarId>&ctz=<timezone>' }, dataHint: 'the Google Calendar connector through Claude Code (agent source)' },
  { id: 'gdrive', name: 'Google Docs / Drive', hosts: ['docs.google.com', 'drive.google.com', 'sheets.google.com'], icon: 'file', launch: 'https://drive.google.com', data: 'connector',
    embed: { what: 'documents published to the web (File → Share → Publish to web)', example: 'https://docs.google.com/document/d/e/<published id>/pub?embedded=true' }, dataHint: 'the Google Drive connector through Claude Code' },
  { id: 'github', name: 'GitHub', hosts: ['github.com'], icon: 'github', launch: 'https://github.com', data: 'api', dataHint: 'https://api.github.com/… (public repos need no token; otherwise Authorization = {"secret": "gh-token"}) or the gh CLI' },
  { id: 'jira', name: 'Jira', hosts: ['atlassian.net'], icon: 'issues', launch: 'https://id.atlassian.com', data: 'api', dataHint: 'https://<site>.atlassian.net/rest/api/3/search?jql=… with Basic auth as a secret' },
  { id: 'linear', name: 'Linear', hosts: ['linear.app'], icon: 'issues', launch: 'https://linear.app', data: 'cli', dataHint: 'the GraphQL API needs a POST: a small script (command source) with the key from .env' },
  { id: 'notion', name: 'Notion', hosts: ['notion.so', 'notion.site'], icon: 'book', launch: 'https://www.notion.so', data: 'api',
    embed: { what: 'public pages (Share → Publish) only', example: 'https://<workspace>.notion.site/<page>' }, dataHint: 'the Notion API with an integration token, or the Notion connector through Claude Code' },
  { id: 'figma', name: 'Figma', hosts: ['figma.com'], icon: 'layers', launch: 'https://www.figma.com/files', data: 'api',
    embed: { what: 'any file or board you can open', example: 'https://www.figma.com/embed?embed_host=agent36&url=<file url>' }, dataHint: 'https://api.figma.com/v1/files/<key>/comments with X-Figma-Token as a secret' },
  { id: 'youtube', name: 'YouTube', hosts: ['youtube.com', 'youtu.be'], icon: 'play', launch: 'https://www.youtube.com', data: 'none',
    embed: { what: 'videos and playlists (not the home page or search)', example: 'https://www.youtube.com/embed/videoseries?list=<playlistId>' } },
  { id: 'spotify', name: 'Spotify', hosts: ['open.spotify.com', 'spotify.com'], icon: 'music', launch: 'https://open.spotify.com', data: 'none',
    embed: { what: 'playlists, albums, episodes (a player)', example: 'https://open.spotify.com/embed/playlist/<id>' } },
  { id: 'loom', name: 'Loom', hosts: ['loom.com'], icon: 'device-camera-video', launch: 'https://www.loom.com', data: 'none', embed: { what: 'any shared video', example: 'https://www.loom.com/embed/<id>' } },
  { id: 'miro', name: 'Miro', hosts: ['miro.com'], icon: 'layers', launch: 'https://miro.com/app/dashboard/', data: 'none', embed: { what: 'boards (live embed)', example: 'https://miro.com/app/live-embed/<boardId>/' } },
  { id: 'airtable', name: 'Airtable', hosts: ['airtable.com'], icon: 'table', launch: 'https://airtable.com', data: 'api',
    embed: { what: 'shared views', example: 'https://airtable.com/embed/<shareId>' }, dataHint: 'https://api.airtable.com/v0/<base>/<table> with a personal access token as a secret' },
  { id: 'sentry', name: 'Sentry', hosts: ['sentry.io'], icon: 'bug', launch: 'https://sentry.io', data: 'api', dataHint: 'https://sentry.io/api/0/projects/<org>/<project>/issues/ with Authorization = {"secret": "sentry-token"} (value "Bearer <token>")' },
  { id: 'grafana', name: 'Grafana', hosts: ['grafana.net', 'grafana.com'], icon: 'graph-line', launch: 'https://grafana.com', data: 'api',
    embed: { what: 'single panels, when allow_embedding is on (self-hosted) or a public dashboard', example: 'https://<grafana>/d-solo/<uid>/<slug>?panelId=<n>&kiosk' }, dataHint: 'the HTTP API with a service-account token as a secret' },
  { id: 'trello', name: 'Trello', hosts: ['trello.com'], icon: 'checklist', launch: 'https://trello.com', data: 'api', dataHint: 'https://api.trello.com/1/boards/<id>/cards?key=…&token=… (put both in a secret header? no: Trello wants them in the URL, so use a small script with .env)' },
  { id: 'vercel', name: 'Vercel', hosts: ['vercel.com'], icon: 'rocket', launch: 'https://vercel.com/dashboard', data: 'api', dataHint: 'already covered by the Services card (Connect Deployment Platform)' },
  { id: 'netlify', name: 'Netlify', hosts: ['netlify.com', 'netlify.app'], icon: 'rocket', launch: 'https://app.netlify.com', data: 'api', dataHint: 'already covered by the Services card' },
  { id: 'teams', name: 'Microsoft Teams / Outlook', hosts: ['teams.microsoft.com', 'outlook.office.com', 'outlook.live.com'], icon: 'mail', launch: 'https://teams.microsoft.com', data: 'api', dataHint: 'Microsoft Graph with an app token (a script with .env)' },
  { id: 'whatsapp', name: 'WhatsApp', hosts: ['web.whatsapp.com', 'whatsapp.com'], icon: 'comment', launch: 'https://web.whatsapp.com', data: 'none' },
  { id: 'x', name: 'X', hosts: ['x.com', 'twitter.com'], icon: 'broadcast', launch: 'https://x.com', data: 'none' },
  { id: 'linkedin', name: 'LinkedIn', hosts: ['linkedin.com'], icon: 'organization', launch: 'https://www.linkedin.com', data: 'none' },
  { id: 'chatgpt', name: 'ChatGPT', hosts: ['chatgpt.com', 'chat.openai.com'], icon: 'sparkle', launch: 'https://chatgpt.com', data: 'none' },
  { id: 'claude', name: 'claude.ai', hosts: ['claude.ai'], icon: 'sparkle', launch: 'https://claude.ai', data: 'none' },
  { id: 'calendly', name: 'Calendly', hosts: ['calendly.com'], icon: 'calendar', launch: 'https://calendly.com', data: 'none', embed: { what: 'booking pages', example: 'https://calendly.com/<user>/<event>' } },
  { id: 'excalidraw', name: 'Excalidraw', hosts: ['excalidraw.com'], icon: 'symbol-event', launch: 'https://excalidraw.com', data: 'none', embed: { what: 'the whole app', example: 'https://excalidraw.com' } },
  { id: 'stackblitz', name: 'StackBlitz / CodeSandbox', hosts: ['stackblitz.com', 'codesandbox.io'], icon: 'code', launch: 'https://stackblitz.com', data: 'none', embed: { what: 'projects (embed URLs)', example: 'https://stackblitz.com/edit/<id>?embed=1' } },
];

const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** The known app behind a URL or a name typed by the user, if any. */
export function matchApp(input: string): KnownApp | undefined {
  const s = input.trim();
  if (!s) return undefined;
  const host = /^https?:\/\//i.test(s) ? hostOf(s) : '';
  if (host) return KNOWN_APPS.find((a) => a.hosts.some((h) => host === h || host.endsWith('.' + h)));
  const q = s.toLowerCase();
  return KNOWN_APPS.find((a) => a.name.toLowerCase() === q || a.id === q) ?? KNOWN_APPS.find((a) => q.includes(a.name.toLowerCase()) || q.includes(a.id));
}

/**
 * The embeddable form of a page URL where we know one: YouTube (see embedUrl), Spotify, Loom, Figma,
 * Miro. Anything else comes back unchanged; the frame probe then has the last word.
 */
export function appEmbedUrl(input: string): { url: string; changed: boolean; note?: string; app?: KnownApp } {
  const yt = embedUrl(input);
  const app = matchApp(input);
  if (yt.changed || yt.note) return { ...yt, app };
  const u = input.trim();
  let m = u.match(/^https:\/\/open\.spotify\.com\/(playlist|album|track|episode|show|artist)\/([A-Za-z0-9]+)/);
  if (m) return { url: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, changed: true, note: 'Spotify link changed to its player embed', app };
  m = u.match(/^https:\/\/(?:www\.)?loom\.com\/share\/([a-f0-9]+)/i);
  if (m) return { url: `https://www.loom.com/embed/${m[1]}`, changed: true, note: 'Loom link changed to its embed URL', app };
  m = u.match(/^https:\/\/(?:www\.)?figma\.com\/(design|file|board|proto|slides|deck)\/[^\s]+/i);
  if (m) return { url: `https://www.figma.com/embed?embed_host=agent36&url=${encodeURIComponent(u)}`, changed: true, note: 'Figma link changed to its embed URL', app };
  m = u.match(/^https:\/\/miro\.com\/app\/board\/([^/?#]+)/i);
  if (m) return { url: `https://miro.com/app/live-embed/${m[1]}/`, changed: true, note: 'Miro link changed to its live embed', app };
  return { url: u, changed: false, app };
}

/** One line for the wizard and the card: what this app can be here. */
export function appAdvice(app: KnownApp): string {
  const parts: string[] = [];
  parts.push(app.embed ? `Inside the card: ${app.embed.what}.` : `${app.name} does not allow being shown inside other apps; a launcher opens it beside VS Code.`);
  if (app.data === 'connector') parts.push(`Live data: ${app.dataHint}.`);
  else if (app.data === 'api' || app.data === 'bot' || app.data === 'cli') parts.push(`Live data (tool-backed app): ${app.dataHint}.`);
  return parts.join(' ');
}
