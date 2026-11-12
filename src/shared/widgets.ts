/**
 * Custom widgets, spec version 1.
 *
 * A custom widget is a JSON file (`<id>.widget.json`) that an agent writes; a generic renderer draws it.
 * This module is the contract: the types, the allow-lists, the size caps and a strict validator for the
 * spec file and for the data a source returns. Everything outside these rules is rejected with a reason,
 * never partly rendered. It has no Node or VS Code dependency, so the extension host, the webview and the
 * command-line validator all use the same code.
 */

export const WIDGET_SCHEMA = 'agent36-widget/v1';
export const WIDGET_FILE_RE = /^([a-z0-9][a-z0-9-]{0,39})\.widget\.json$/;

export const WIDGET_VIEWS = ['list', 'stats', 'table', 'progress', 'links', 'launchers', 'text', 'browser'] as const;
export type WidgetView = (typeof WIDGET_VIEWS)[number];
export const WIDGET_TONES = ['ok', 'warn', 'bad', 'info', 'muted'] as const;
export type WidgetTone = (typeof WIDGET_TONES)[number];
export const WIDGET_COLUMNS = ['L', 'C', 'R'] as const;
export type WidgetColumn = (typeof WIDGET_COLUMNS)[number];
export const WIDGET_SOURCES = ['command', 'http', 'file', 'agent', 'static', 'browser'] as const;
/**
 * What the "Add a widget" wizard offers: launchers (buttons that open apps, optionally the page inside the
 * card) and apps with live data, either tool-backed (REST / CLI) or custom (built with an agent).
 */
export const WIDGET_KINDS = ['launchers', 'tool', 'custom'] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];
export type WidgetSourceType = (typeof WIDGET_SOURCES)[number];

/** Codicon names a widget may use (header icon, list items, links). */
export const WIDGET_ICONS = [
  'account', 'alert', 'archive', 'arrow-right', 'beaker', 'bell', 'bell-dot', 'book', 'bookmark', 'briefcase', 'broadcast', 'bug', 'calendar', 'check', 'checklist',
  'circle-filled', 'circle-outline', 'clock', 'cloud', 'code', 'comment', 'comment-discussion', 'dashboard', 'database', 'debug', 'device-mobile', 'error', 'extensions',
  'eye', 'feedback', 'file', 'file-code', 'file-media', 'flame', 'folder', 'gear', 'gift', 'git-branch', 'git-commit', 'git-merge', 'git-pull-request', 'github', 'globe',
  'graph', 'graph-line', 'heart', 'history', 'home', 'inbox', 'info', 'issues', 'key', 'law', 'layers', 'lightbulb', 'link', 'list-flat', 'list-tree', 'location', 'lock',
  'mail', 'mail-read', 'megaphone', 'mention', 'milestone', 'mortar-board', 'note', 'notebook', 'organization', 'package', 'person', 'pie-chart', 'pin', 'play', 'plug',
  'preview', 'project', 'pulse', 'question', 'radio-tower', 'repo', 'report', 'rocket', 'rss', 'search', 'server', 'server-process', 'shield', 'smiley', 'sparkle', 'star-full',
  'symbol-event', 'sync', 'table', 'tag', 'target', 'tasklist', 'telescope', 'terminal', 'thumbsup', 'tools', 'verified', 'versions', 'warning', 'watch', 'workspace-trusted', 'zap',
  // browser apps and actions
  'browser', 'copy', 'device-camera-video', 'link-external', 'music', 'open-preview', 'play-circle', 'window',
] as const;

export const WIDGET_LIMITS = {
  /** any text field */
  str: 300,
  title: 60,
  text: 4000,
  prompt: 2000,
  command: 500,
  url: 2000,
  items: 50,
  stats: 8,
  columns: 8,
  rows: 100,
  bars: 20,
  links: 30,
  actions: 4,
  /** browser app: pages (tabs) and frame height in px */
  pages: 8,
  minHeight: 160,
  maxHeight: 1200,
  /** bytes, spec file */
  spec: 64 * 1024,
  /** bytes, data returned by a source */
  payload: 256 * 1024,
  minEvery: 30,
  minAgentEvery: 300,
  maxEvery: 86400,
} as const;

export const WIDGET_DEFAULT_EVERY: Record<WidgetSourceType, number> = { command: 120, http: 120, file: 60, agent: 900, static: 86400, browser: 3600 };

// ───────────────────────── spec types
export type WidgetHeaderValue = string | { secret: string };

/** For `http`: pull the view's data out of any JSON response with dotted paths (no code). */
export interface WidgetHttpMap {
  /** path to the array of items ("" or "$" = the response itself) */
  items?: string;
  title?: string;
  subtitle?: string;
  time?: string;
  url?: string;
  badge?: string;
  /** stats: a literal label and the path to its value */
  stats?: { label: string; value: string; delta?: string }[];
  text?: string;
}

export type WidgetSource =
  | { type: 'command'; command: string; every?: number }
  | { type: 'http'; url: string; headers?: Record<string, WidgetHeaderValue>; every?: number; map?: WidgetHttpMap }
  | { type: 'file'; path: string; every?: number }
  | { type: 'agent'; prompt: string; every?: number }
  | { type: 'static'; data: unknown }
  /** a browser app: an https page shown inside the card (view must be "browser"); `pages` are tabs, the first is the default */
  | { type: 'browser'; url: string; pages?: { label: string; url: string }[]; height?: number };

export type WidgetAction = { label: string; icon?: string } & ({ url: string } | { file: string } | { copy: string } | { prompt: string });

export interface WidgetSpec {
  $schema: typeof WIDGET_SCHEMA;
  id: string;
  title: string;
  description?: string;
  icon?: (typeof WIDGET_ICONS)[number];
  column?: WidgetColumn;
  view: WidgetView;
  source: WidgetSource;
  empty?: string;
  actions?: WidgetAction[];
}

// ───────────────────────── data types (what a source returns, after validation)
export interface WidgetListItem {
  title: string;
  subtitle?: string;
  /** ISO date-time, shown relative; any other short text is shown as-is */
  time?: string;
  badge?: { text: string; tone?: WidgetTone };
  icon?: string;
  url?: string;
  file?: string;
  unread?: boolean;
}
export interface WidgetStat {
  label: string;
  value: string;
  delta?: string;
  tone?: WidgetTone;
}
export interface WidgetBar {
  label: string;
  value: number;
  max: number;
  tone?: WidgetTone;
}
export interface WidgetLink {
  label: string;
  url: string;
  icon?: string;
}
export type WidgetData =
  | { kind: 'list'; items: WidgetListItem[] }
  | { kind: 'stats'; stats: WidgetStat[] }
  | { kind: 'table'; columns: string[]; rows: string[][] }
  | { kind: 'progress'; bars: WidgetBar[] }
  | { kind: 'links' | 'launchers'; links: WidgetLink[] }
  | { kind: 'text'; text: string }
  | { kind: 'browser'; url: string; pages: { label: string; url: string }[]; height: number }
  /** a soft error from the source itself ("Connect Gmail in /mcp first"), shown as a notice */
  | { kind: 'error'; message: string };

/** What the dashboard gets for one widget: the look, the data, and why it isn't running (if it isn't). */
export interface WidgetState {
  id: string;
  scope: 'project' | 'user';
  title: string;
  icon: string;
  column: WidgetColumn;
  view: WidgetView;
  source: WidgetSourceType;
  /** effective interval in seconds */
  every: number;
  /** what the source does (command text, prompt, URL, path), for the approval card; never a secret */
  sourceLabel: string;
  /** display path of the file (opening goes through the extension, by id) */
  file: string;
  description?: string;
  empty?: string;
  actions?: WidgetAction[];
  /** the spec file is invalid: the reason (error card) */
  invalid?: string;
  needsTrust?: boolean;
  needsApproval?: boolean;
  /** secrets the http source references that aren't stored yet */
  needsSecrets?: string[];
  /** secrets the http source references (not yet checked) */
  secretNames?: string[];
  data?: WidgetData;
  fetchedAt?: number;
  ms?: number;
  /** the last run failed */
  error?: string;
  loading?: boolean;
  failures?: number;
  nextAt?: number;
}

export type WidgetResult<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

// ───────────────────────── hard-rule detectors
const TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9-]*(\s[^>]*)?\/?>|<!--|<\?|<!\[|&#\d+;|&#x[0-9a-f]+;|&lt;[a-z]/i;
/** HTML (a tag, a comment, an entity-encoded tag) is never allowed in a spec or in data: every string is plain text. */
export const looksLikeHtml = (s: string) => TAG_RE.test(s);

const SECRET_RES: [RegExp, string][] = [
  [/\bghp_[A-Za-z0-9]{20,}/, 'a GitHub token (ghp_…)'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/, 'a GitHub token (github_pat_…)'],
  [/\bgh[ousr]_[A-Za-z0-9]{20,}/, 'a GitHub token'],
  [/\bsk-[A-Za-z0-9_-]{16,}/, 'an API key (sk-…)'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token (xox…)'],
  [/\bnfp_[A-Za-z0-9]{20,}/, 'a Netlify token (nfp_…)'],
  [/\brnd_[A-Za-z0-9]{20,}/, 'a Render key (rnd_…)'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key (AKIA…)'],
  [/\bAIza[0-9A-Za-z_-]{30,}/, 'a Google API key (AIza…)'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a JWT'],
  [/[?&](?:token|access_token|api_key|apikey|key|secret|password|pwd|sig|signature)=[^&\s"']{8,}/i, 'a credential in a URL query'],
  [/\b(?:bearer|basic)\s+[A-Za-z0-9+/=_.-]{20,}/i, 'an Authorization value'],
  [/\b[a-f0-9]{40,}\b/, 'a long hex string (looks like a token)'],
  [/\b(?=[A-Za-z0-9+=]{40,}\b)(?=\S*[a-z])(?=\S*[A-Z])(?=\S*\d)[A-Za-z0-9+=]{40,}\b/, 'a long base64 string (looks like a token)'],
];
/** Something token-like in text; returns what it looks like, or undefined. */
export function findSecret(text: string): string | undefined {
  for (const [re, what] of SECRET_RES) if (re.test(text)) return what;
  return undefined;
}

const HTTPS_RE = /^https:\/\/[^\s"'<>]+$/i;
export const isHttpsUrl = (u: string) => HTTPS_RE.test(u) && u.length <= WIDGET_LIMITS.url;

/** A workspace-relative path that can't escape: no drive, no leading slash, no `..`, no odd characters. */
export function safeRelPath(p: string): boolean {
  if (!p || p.length > 400) return false;
  if (/^[a-zA-Z]:|^[\\/]|^~|\0/.test(p)) return false;
  if (p.split(/[\\/]/).some((seg) => seg === '..' || seg === '')) return false;
  return true;
}

// ───────────────────────── a tiny shape checker
type Ctx = { path: string };
const at = (c: Ctx, k: string | number) => ({ path: typeof k === 'number' ? `${c.path}[${k}]` : c.path ? `${c.path}.${k}` : k });

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Object with only the listed keys (`!` marks required). */
function checkKeys(v: unknown, keys: string[], c: Ctx): string | undefined {
  if (!isObj(v)) return `${c.path || 'the file'} must be an object`;
  const allowed = keys.map((k) => k.replace(/!$/, ''));
  for (const k of Object.keys(v)) if (!allowed.includes(k)) return `${c.path ? c.path + ': ' : ''}unknown key "${k}" (allowed: ${allowed.join(', ')})`;
  for (const k of keys) if (k.endsWith('!') && v[k.slice(0, -1)] === undefined) return `${c.path ? c.path + ': ' : ''}"${k.slice(0, -1)}" is required`;
  return undefined;
}

/** `code`: a command or a prompt. It is never rendered as markup (only escaped on the approval card), so `<placeholders>` are fine there. */
function checkStr(v: unknown, c: Ctx, max: number = WIDGET_LIMITS.str, opts: { allowEmpty?: boolean; code?: boolean } = {}): string | undefined {
  if (typeof v !== 'string') return `${c.path} must be a string`;
  if (!opts.allowEmpty && !v.trim()) return `${c.path} must not be empty`;
  if (v.length > max) return `${c.path} is too long (${v.length} chars, max ${max})`;
  if (opts.code) return undefined;
  if (looksLikeHtml(v)) return `${c.path} contains HTML; only plain text is allowed`;
  if (/javascript:|vbscript:|data:text\/html/i.test(v)) return `${c.path} contains a script URL`;
  return undefined;
}

function checkEnum<T extends readonly string[]>(v: unknown, list: T, c: Ctx): string | undefined {
  if (typeof v !== 'string' || !list.includes(v)) return `${c.path} must be one of: ${list.join(', ')}`;
  return undefined;
}

function checkUrl(v: unknown, c: Ctx): string | undefined {
  if (typeof v !== 'string') return `${c.path} must be a string`;
  if (!isHttpsUrl(v)) return `${c.path} must be an https:// URL`;
  const s = findSecret(v);
  if (s) return `${c.path} contains ${s}; secrets never go in a widget`;
  return undefined;
}

function checkFile(v: unknown, c: Ctx): string | undefined {
  if (typeof v !== 'string') return `${c.path} must be a string`;
  if (!safeRelPath(v)) return `${c.path} must be a relative path inside the workspace (no "..", no absolute paths)`;
  return undefined;
}

function checkIcon(v: unknown, c: Ctx): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !(WIDGET_ICONS as readonly string[]).includes(v)) return `${c.path} is not an allowed icon (see the icon list in AUTHORING.md)`;
  return undefined;
}

function checkEvery(v: unknown, c: Ctx, min: number): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > WIDGET_LIMITS.maxEvery) return `${c.path} must be a number of seconds between ${min} and ${WIDGET_LIMITS.maxEvery}`;
  return undefined;
}

function checkAction(v: unknown, c: Ctx): string | undefined {
  const e = checkKeys(v, ['label!', 'icon', 'url', 'file', 'copy', 'prompt'], c);
  if (e) return e;
  const a = v as Record<string, unknown>;
  const kinds = ['url', 'file', 'copy', 'prompt'].filter((k) => a[k] !== undefined);
  if (kinds.length !== 1) return `${c.path} must have exactly one of: url, file, copy, prompt`;
  return (
    checkStr(a.label, at(c, 'label'), WIDGET_LIMITS.title) ??
    checkIcon(a.icon, at(c, 'icon')) ??
    (a.url !== undefined ? checkUrl(a.url, at(c, 'url')) : undefined) ??
    (a.file !== undefined ? checkFile(a.file, at(c, 'file')) : undefined) ??
    (a.copy !== undefined ? checkStr(a.copy, at(c, 'copy'), WIDGET_LIMITS.text) : undefined) ??
    (a.prompt !== undefined ? checkStr(a.prompt, at(c, 'prompt'), WIDGET_LIMITS.prompt, { code: true }) : undefined)
  );
}

const PATH_RE = /^(\$|[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*)?$/;
function checkMapPath(v: unknown, c: Ctx, required = false): string | undefined {
  if (v === undefined) return required ? `${c.path} is required` : undefined;
  if (typeof v !== 'string' || !PATH_RE.test(v)) return `${c.path} must be a dotted path like "data.items" or "user.login"`;
  return undefined;
}

function checkSource(v: unknown, c: Ctx): string | undefined {
  if (!isObj(v)) return 'source must be an object';
  const type = v.type;
  if (typeof type !== 'string' || !(WIDGET_SOURCES as readonly string[]).includes(type)) return `source.type must be one of: ${WIDGET_SOURCES.join(', ')}`;
  switch (type as WidgetSourceType) {
    case 'command': {
      const e = checkKeys(v, ['type!', 'command!', 'every'], c) ?? checkStr(v.command, at(c, 'command'), WIDGET_LIMITS.command, { code: true }) ?? checkEvery(v.every, at(c, 'every'), WIDGET_LIMITS.minEvery);
      if (e) return e;
      const s = findSecret(String(v.command));
      return s ? `source.command contains ${s}; keep secrets in .env and read them from the environment` : undefined;
    }
    case 'http': {
      const e = checkKeys(v, ['type!', 'url!', 'headers', 'every', 'map'], c) ?? checkUrl(v.url, at(c, 'url')) ?? checkEvery(v.every, at(c, 'every'), WIDGET_LIMITS.minEvery);
      if (e) return e;
      if (v.headers !== undefined) {
        if (!isObj(v.headers)) return 'source.headers must be an object';
        for (const [k, hv] of Object.entries(v.headers)) {
          if (!/^[A-Za-z0-9-]{1,64}$/.test(k)) return `source.headers: "${k}" is not a valid header name`;
          if (isObj(hv)) {
            const ke = checkKeys(hv, ['secret!'], at(at(c, 'headers'), k));
            if (ke) return ke;
            if (typeof hv.secret !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(hv.secret)) return `source.headers.${k}.secret must be a short name like "gh-token" (the value is asked for separately and kept in SecretStorage)`;
            continue;
          }
          if (typeof hv !== 'string') return `source.headers.${k} must be a string or {"secret": "name"}`;
          if (/authorization|cookie|token|secret|key|password|credential/i.test(k)) return `source.headers.${k}: write {"secret": "some-name"} instead of a value; secrets never go in the file`;
          const s = findSecret(hv);
          if (s) return `source.headers.${k} contains ${s}; write {"secret": "some-name"} instead`;
          if (hv.length > WIDGET_LIMITS.str || looksLikeHtml(hv)) return `source.headers.${k} is not plain text`;
        }
      }
      if (v.map !== undefined) {
        const m = v.map;
        const me = checkKeys(m, ['items', 'title', 'subtitle', 'time', 'url', 'badge', 'stats', 'text'], at(c, 'map'));
        if (me) return me;
        const mm = m as Record<string, unknown>;
        for (const k of ['items', 'title', 'subtitle', 'time', 'url', 'badge', 'text']) {
          const pe = checkMapPath(mm[k], at(at(c, 'map'), k));
          if (pe) return pe;
        }
        if (mm.stats !== undefined) {
          if (!Array.isArray(mm.stats) || mm.stats.length > WIDGET_LIMITS.stats) return `source.map.stats must be an array of at most ${WIDGET_LIMITS.stats}`;
          for (const [i, st] of mm.stats.entries()) {
            const sc = at(at(at(c, 'map'), 'stats'), i);
            const se = checkKeys(st, ['label!', 'value!', 'delta'], sc) ?? checkStr((st as any).label, at(sc, 'label'), WIDGET_LIMITS.title) ?? checkMapPath((st as any).value, at(sc, 'value'), true) ?? checkMapPath((st as any).delta, at(sc, 'delta'));
            if (se) return se;
          }
        }
      }
      return undefined;
    }
    case 'file': {
      return checkKeys(v, ['type!', 'path!', 'every'], c) ?? checkFile(v.path, at(c, 'path')) ?? checkEvery(v.every, at(c, 'every'), WIDGET_LIMITS.minEvery);
    }
    case 'agent': {
      const e = checkKeys(v, ['type!', 'prompt!', 'every'], c) ?? checkStr(v.prompt, at(c, 'prompt'), WIDGET_LIMITS.prompt, { code: true }) ?? checkEvery(v.every, at(c, 'every'), WIDGET_LIMITS.minAgentEvery);
      if (e) return e;
      const p = String(v.prompt);
      if (!/read[- ]only|do not (change|modify|send|write|create|delete)|don't (change|modify|send|write|create|delete)|without (changing|modifying|sending)/i.test(p))
        return 'source.prompt must ask for read-only work: include the words "read-only" (and say what not to do, e.g. "do not send, change or delete anything")';
      const s = findSecret(p);
      return s ? `source.prompt contains ${s}` : undefined;
    }
    case 'static':
      return checkKeys(v, ['type!', 'data!'], c);
    case 'browser':
      return checkKeys(v, ['type!', 'url!', 'pages', 'height'], c) ?? checkBrowser(v, c);
  }
  return undefined;
}

function checkBrowser(v: Record<string, unknown>, c: Ctx): string | undefined {
  const e = checkUrl(v.url, at(c, 'url'));
  if (e) return e;
  if (v.height !== undefined && (typeof v.height !== 'number' || v.height < WIDGET_LIMITS.minHeight || v.height > WIDGET_LIMITS.maxHeight)) return `${c.path}.height must be between ${WIDGET_LIMITS.minHeight} and ${WIDGET_LIMITS.maxHeight} pixels`;
  if (v.pages !== undefined) {
    if (!Array.isArray(v.pages) || v.pages.length > WIDGET_LIMITS.pages) return `${c.path}.pages must be an array of at most ${WIDGET_LIMITS.pages}`;
    for (const [i, p] of v.pages.entries()) {
      const pc = at(at(c, 'pages'), i);
      const pe = checkKeys(p, ['label!', 'url!'], pc) ?? checkStr((p as any).label, at(pc, 'label'), 40) ?? checkUrl((p as any).url, at(pc, 'url'));
      if (pe) return pe;
    }
  }
  return undefined;
}

/** Validate a parsed spec. `fileId` is the id from the file name; it must match the id inside. */
export function validateSpec(json: unknown, fileId: string): WidgetResult<WidgetSpec> {
  const e0 = checkKeys(json, ['$schema!', 'id!', 'title!', 'description', 'icon', 'column', 'view!', 'source!', 'empty', 'actions'], { path: '' });
  if (e0) return fail(e0);
  const j = json as Record<string, unknown>;
  if (j.$schema !== WIDGET_SCHEMA) return fail(`$schema must be "${WIDGET_SCHEMA}"`);
  if (typeof j.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(j.id)) return fail('id must be 1-40 characters of a-z, 0-9 and "-"');
  if (j.id !== fileId) return fail(`id "${j.id}" must match the file name (${fileId}.widget.json)`);
  const e =
    checkStr(j.title, { path: 'title' }, WIDGET_LIMITS.title) ??
    (j.description !== undefined ? checkStr(j.description, { path: 'description' }) : undefined) ??
    checkIcon(j.icon, { path: 'icon' }) ??
    (j.column !== undefined ? checkEnum(j.column, WIDGET_COLUMNS, { path: 'column' }) : undefined) ??
    checkEnum(j.view, WIDGET_VIEWS, { path: 'view' }) ??
    checkSource(j.source, { path: 'source' }) ??
    (j.empty !== undefined ? checkStr(j.empty, { path: 'empty' }) : undefined);
  if (e) return fail(e);
  if (j.actions !== undefined) {
    if (!Array.isArray(j.actions) || j.actions.length > WIDGET_LIMITS.actions) return fail(`actions must be an array of at most ${WIDGET_LIMITS.actions}`);
    for (const [i, a] of j.actions.entries()) {
      const ae = checkAction(a, { path: `actions[${i}]` });
      if (ae) return fail(ae);
    }
  }
  const src = j.source as WidgetSource;
  if ((j.view === 'browser') !== (src.type === 'browser')) return fail(src.type === 'browser' ? 'a browser source needs "view": "browser"' : 'the browser view needs "source": {"type": "browser", "url": "https://…"}');
  if (src.type === 'static') {
    const d = validateData(j.view as WidgetView, src.data);
    if (!d.ok) return fail(`source.data: ${d.error}`);
  }
  if (src.type === 'http' && (src as any).map) {
    const m = (src as any).map as WidgetHttpMap;
    if (j.view === 'list' && m.items === undefined) return fail('source.map.items is required for a list (the path to the array in the response)');
    if (j.view === 'stats' && !m.stats) return fail('source.map.stats is required for stats');
    if (j.view === 'text' && m.text === undefined) return fail('source.map.text is required for text');
    if (!['list', 'stats', 'text'].includes(j.view as string)) return fail('source.map works with the list, stats and text views; for other views return the data contract directly');
  }
  return { ok: true, value: json as WidgetSpec };
}

/** Parse + validate a spec file's text. */
export function parseSpec(text: string, fileId: string): WidgetResult<WidgetSpec> {
  if (text.length > WIDGET_LIMITS.spec) return fail(`the file is too big (${Math.round(text.length / 1024)} KB, max ${WIDGET_LIMITS.spec / 1024} KB)`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return fail(`not valid JSON: ${(e as Error).message}`);
  }
  const s = findSecret(text);
  if (s) return fail(`the file contains ${s}; secrets never go in a widget file (use {"secret": "name"} headers or .env)`);
  return validateSpec(json, fileId);
}

// ───────────────────────── data
const toText = (v: unknown): string | undefined => (v === undefined || v === null ? undefined : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined);

function checkTone(v: unknown, c: Ctx): string | undefined {
  return v === undefined ? undefined : checkEnum(v, WIDGET_TONES, c);
}

/** Validate what a source returned against the view's contract. Also accepts {"error": "..."}. */
export function validateData(view: WidgetView, raw: unknown): WidgetResult<WidgetData> {
  if (!isObj(raw)) return fail(`the data must be a JSON object with "${view === 'table' ? 'columns" and "rows' : view === 'text' ? 'text' : view === 'progress' ? 'bars' : view}"`);
  if (typeof raw.error === 'string' && Object.keys(raw).length === 1) {
    const e = checkStr(raw.error, { path: 'error' });
    return e ? fail(e) : { ok: true, value: { kind: 'error', message: raw.error } };
  }
  const c = { path: '' };
  switch (view) {
    case 'list': {
      const e = checkKeys(raw, ['items!'], c);
      if (e) return fail(e);
      if (!Array.isArray(raw.items)) return fail('items must be an array');
      if (raw.items.length > WIDGET_LIMITS.items) return fail(`too many items (${raw.items.length}, max ${WIDGET_LIMITS.items})`);
      const items: WidgetListItem[] = [];
      for (const [i, it] of raw.items.entries()) {
        const ic = at({ path: 'items' }, i);
        const ke = checkKeys(it, ['title!', 'subtitle', 'time', 'badge', 'icon', 'url', 'file', 'unread'], ic);
        if (ke) return fail(ke);
        const o = it as Record<string, unknown>;
        const se =
          checkStr(o.title, at(ic, 'title')) ??
          (o.subtitle !== undefined ? checkStr(o.subtitle, at(ic, 'subtitle'), WIDGET_LIMITS.str, { allowEmpty: true }) : undefined) ??
          (o.time !== undefined ? checkStr(o.time, at(ic, 'time'), 40, { allowEmpty: true }) : undefined) ??
          checkIcon(o.icon, at(ic, 'icon')) ??
          (o.url !== undefined ? checkUrl(o.url, at(ic, 'url')) : undefined) ??
          (o.file !== undefined ? checkFile(o.file, at(ic, 'file')) : undefined) ??
          (o.unread !== undefined && typeof o.unread !== 'boolean' ? `${ic.path}.unread must be true or false` : undefined);
        if (se) return fail(se);
        let badge: WidgetListItem['badge'];
        if (o.badge !== undefined) {
          const be = checkKeys(o.badge, ['text!', 'tone'], at(ic, 'badge')) ?? checkStr((o.badge as any).text, at(at(ic, 'badge'), 'text'), 40) ?? checkTone((o.badge as any).tone, at(at(ic, 'badge'), 'tone'));
          if (be) return fail(be);
          badge = { text: (o.badge as any).text, tone: (o.badge as any).tone };
        }
        items.push({ title: o.title as string, subtitle: o.subtitle as string | undefined, time: o.time as string | undefined, badge, icon: o.icon as string | undefined, url: o.url as string | undefined, file: o.file as string | undefined, unread: o.unread as boolean | undefined });
      }
      return { ok: true, value: { kind: 'list', items } };
    }
    case 'stats': {
      const e = checkKeys(raw, ['stats!'], c);
      if (e) return fail(e);
      if (!Array.isArray(raw.stats)) return fail('stats must be an array');
      if (raw.stats.length > WIDGET_LIMITS.stats) return fail(`too many stats (${raw.stats.length}, max ${WIDGET_LIMITS.stats})`);
      const stats: WidgetStat[] = [];
      for (const [i, st] of raw.stats.entries()) {
        const sc = at({ path: 'stats' }, i);
        const ke = checkKeys(st, ['label!', 'value!', 'delta', 'tone'], sc);
        if (ke) return fail(ke);
        const o = st as Record<string, unknown>;
        const value = toText(o.value);
        if (value === undefined) return fail(`${sc.path}.value must be a string or number`);
        const se = checkStr(o.label, at(sc, 'label'), WIDGET_LIMITS.title) ?? checkStr(value, at(sc, 'value'), 40, { allowEmpty: true }) ?? (o.delta !== undefined ? checkStr(o.delta, at(sc, 'delta'), 40, { allowEmpty: true }) : undefined) ?? checkTone(o.tone, at(sc, 'tone'));
        if (se) return fail(se);
        stats.push({ label: o.label as string, value, delta: o.delta as string | undefined, tone: o.tone as WidgetTone | undefined });
      }
      return { ok: true, value: { kind: 'stats', stats } };
    }
    case 'table': {
      const e = checkKeys(raw, ['columns!', 'rows!'], c);
      if (e) return fail(e);
      if (!Array.isArray(raw.columns) || !raw.columns.length || raw.columns.length > WIDGET_LIMITS.columns) return fail(`columns must be an array of 1 to ${WIDGET_LIMITS.columns} names`);
      if (!Array.isArray(raw.rows)) return fail('rows must be an array of arrays');
      if (raw.rows.length > WIDGET_LIMITS.rows) return fail(`too many rows (${raw.rows.length}, max ${WIDGET_LIMITS.rows})`);
      const columns: string[] = [];
      for (const [i, col] of raw.columns.entries()) {
        const ce = checkStr(col, at({ path: 'columns' }, i), WIDGET_LIMITS.title, { allowEmpty: true });
        if (ce) return fail(ce);
        columns.push(col as string);
      }
      const rows: string[][] = [];
      for (const [r, row] of raw.rows.entries()) {
        if (!Array.isArray(row) || row.length > columns.length) return fail(`rows[${r}] must be an array of at most ${columns.length} cells`);
        const cells: string[] = [];
        for (const [k, cell] of row.entries()) {
          const t = cell === null ? '' : toText(cell);
          if (t === undefined) return fail(`rows[${r}][${k}] must be text, a number, a boolean or null`);
          const ce = checkStr(t, { path: `rows[${r}][${k}]` }, WIDGET_LIMITS.str, { allowEmpty: true });
          if (ce) return fail(ce);
          cells.push(t);
        }
        rows.push(cells);
      }
      return { ok: true, value: { kind: 'table', columns, rows } };
    }
    case 'progress': {
      const e = checkKeys(raw, ['bars!'], c);
      if (e) return fail(e);
      if (!Array.isArray(raw.bars)) return fail('bars must be an array');
      if (raw.bars.length > WIDGET_LIMITS.bars) return fail(`too many bars (${raw.bars.length}, max ${WIDGET_LIMITS.bars})`);
      const bars: WidgetBar[] = [];
      for (const [i, b] of raw.bars.entries()) {
        const bc = at({ path: 'bars' }, i);
        const ke = checkKeys(b, ['label!', 'value!', 'max', 'tone'], bc);
        if (ke) return fail(ke);
        const o = b as Record<string, unknown>;
        const se = checkStr(o.label, at(bc, 'label'), WIDGET_LIMITS.title) ?? checkTone(o.tone, at(bc, 'tone'));
        if (se) return fail(se);
        if (typeof o.value !== 'number' || !Number.isFinite(o.value)) return fail(`${bc.path}.value must be a number`);
        if (o.max !== undefined && (typeof o.max !== 'number' || !Number.isFinite(o.max) || o.max <= 0)) return fail(`${bc.path}.max must be a positive number`);
        bars.push({ label: o.label as string, value: o.value, max: (o.max as number | undefined) ?? 100, tone: o.tone as WidgetTone | undefined });
      }
      return { ok: true, value: { kind: 'progress', bars } };
    }
    case 'links':
    case 'launchers': {
      const e = checkKeys(raw, ['links!'], c);
      if (e) return fail(e);
      if (!Array.isArray(raw.links)) return fail('links must be an array');
      if (raw.links.length > WIDGET_LIMITS.links) return fail(`too many links (${raw.links.length}, max ${WIDGET_LIMITS.links})`);
      const links: WidgetLink[] = [];
      for (const [i, l] of raw.links.entries()) {
        const lc = at({ path: 'links' }, i);
        const ke = checkKeys(l, ['label!', 'url!', 'icon'], lc);
        if (ke) return fail(ke);
        const o = l as Record<string, unknown>;
        const se = checkStr(o.label, at(lc, 'label'), WIDGET_LIMITS.title) ?? checkUrl(o.url, at(lc, 'url')) ?? checkIcon(o.icon, at(lc, 'icon'));
        if (se) return fail(se);
        links.push({ label: o.label as string, url: o.url as string, icon: o.icon as string | undefined });
      }
      return { ok: true, value: { kind: view, links } };
    }
    case 'text': {
      const e = checkKeys(raw, ['text!'], c) ?? checkStr(raw.text, { path: 'text' }, WIDGET_LIMITS.text, { allowEmpty: true });
      if (e) return fail(e);
      return { ok: true, value: { kind: 'text', text: raw.text as string } };
    }
    case 'browser': {
      const e = checkKeys(raw, ['url!', 'pages', 'height'], c) ?? checkBrowser(raw, { path: '' });
      if (e) return fail(e);
      const pages = ((raw.pages as { label: string; url: string }[] | undefined) ?? []).map((p) => ({ label: p.label, url: p.url }));
      return { ok: true, value: { kind: 'browser', url: raw.url as string, pages, height: (raw.height as number | undefined) ?? 340 } };
    }
  }
  return fail(`unknown view ${view}`);
}

// ───────────────────────── http map: dotted paths into any JSON, no code
export function pick(obj: unknown, p: string | undefined): unknown {
  if (p === undefined || p === '' || p === '$') return obj;
  let cur: unknown = obj;
  for (const seg of p.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = (cur as any)[seg];
  }
  return cur;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const plain = (v: unknown, n: number = WIDGET_LIMITS.str): string | undefined => {
  const t = toText(v);
  return t === undefined ? undefined : clip(t.replace(/<[^>]*>/g, ''), n);
};

/** Shape an arbitrary JSON response into the view's data contract using the spec's map. */
export function applyMap(view: WidgetView, raw: unknown, map: WidgetHttpMap): unknown {
  if (view === 'list') {
    const arr = pick(raw, map.items);
    if (!Array.isArray(arr)) return { error: `map.items ("${map.items}") did not point at an array in the response` };
    return {
      items: arr.slice(0, WIDGET_LIMITS.items).map((el) => {
        const it: Record<string, unknown> = { title: plain(pick(el, map.title)) ?? '(untitled)' };
        const sub = plain(pick(el, map.subtitle));
        if (sub !== undefined) it.subtitle = sub;
        const time = plain(pick(el, map.time), 40);
        if (time !== undefined) it.time = time;
        const url = pick(el, map.url);
        if (typeof url === 'string' && isHttpsUrl(url)) it.url = url;
        const badge = plain(pick(el, map.badge), 40);
        if (badge !== undefined && badge !== '') it.badge = { text: badge };
        return it;
      }),
    };
  }
  if (view === 'stats') {
    return { stats: (map.stats ?? []).map((s) => ({ label: s.label, value: plain(pick(raw, s.value), 40) ?? '—', delta: plain(pick(raw, s.delta), 40) })).map((s) => (s.delta === undefined ? { label: s.label, value: s.value } : s)) };
  }
  if (view === 'text') {
    const v = pick(raw, map.text);
    return { text: typeof v === 'string' ? clip(v.replace(/<[^>]*>/g, ''), WIDGET_LIMITS.text) : plain(v, WIDGET_LIMITS.text) ?? JSON.stringify(v, null, 2).slice(0, WIDGET_LIMITS.text) };
  }
  return raw;
}

/** What the approval covers: changes when the command / prompt / URL changes, so the user re-approves. */
export function sourceKey(s: WidgetSource): string {
  switch (s.type) {
    case 'command':
      return `command:${s.command}`;
    case 'agent':
      return `agent:${s.prompt}`;
    case 'http':
      return `http:${s.url}`;
    case 'file':
      return `file:${s.path}`;
    case 'browser':
      return `browser:${s.url}`;
    default:
      return 'static';
  }
}

// ───────────────────────── browser apps
/**
 * Turn a page URL into one that allows embedding where we know how: YouTube watch / short / playlist /
 * youtu.be links become /embed URLs (youtube.com itself refuses to be framed). Anything else is returned as is.
 */
export function embedUrl(input: string): { url: string; changed: boolean; note?: string } {
  const u = input.trim();
  let m = u.match(/^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:.*&)?v=([\w-]{6,})(?:.*[&?]list=([\w-]+))?/i) ?? u.match(/^https:\/\/youtu\.be\/([\w-]{6,})(?:\?(?:.*&)?list=([\w-]+))?/i);
  if (m) return { url: `https://www.youtube.com/embed/${m[1]}${m[2] ? `?list=${m[2]}` : ''}`, changed: true, note: 'YouTube link changed to its embed URL' };
  m = u.match(/^https:\/\/(?:www\.)?youtube\.com\/shorts\/([\w-]{6,})/i);
  if (m) return { url: `https://www.youtube.com/embed/${m[1]}`, changed: true, note: 'YouTube link changed to its embed URL' };
  m = u.match(/^https:\/\/(?:www\.)?youtube\.com\/playlist\?(?:.*&)?list=([\w-]+)/i);
  if (m) return { url: `https://www.youtube.com/embed/videoseries?list=${m[1]}`, changed: true, note: 'YouTube playlist changed to its embed URL' };
  if (/^https:\/\/(?:www\.|m\.)?youtube\.com\/?(\?|$|results|@|channel|c\/|feed|user)/i.test(u)) return { url: u, changed: false, note: "YouTube's own pages can't be embedded; use a video or playlist link, or search inside an embedded player" };
  return { url: u, changed: false };
}

/**
 * Can this page be shown in a frame? Decided from its response headers (X-Frame-Options and the
 * Content-Security-Policy frame-ancestors directive), the same signals the browser uses.
 */
export function frameAllowed(headers: Record<string, string | undefined>): { ok: boolean; reason?: string } {
  const h = (k: string) => headers[k] ?? headers[k.toLowerCase()] ?? '';
  const xfo = h('x-frame-options').trim().toLowerCase();
  if (xfo === 'deny' || xfo === 'sameorigin' || xfo.startsWith('allow-from')) return { ok: false, reason: `the site sends X-Frame-Options: ${xfo.toUpperCase()}` };
  const csp = h('content-security-policy');
  const fa = csp.split(';').map((d) => d.trim()).find((d) => /^frame-ancestors\s/i.test(d));
  if (fa) {
    const sources = fa.replace(/^frame-ancestors\s+/i, '').toLowerCase();
    if (!/(^|\s)\*(\s|$)|vscode-webview:|https:(\s|$)/.test(sources)) return { ok: false, reason: `the site's Content-Security-Policy only allows ${sources || "'none'"} to embed it` };
  }
  return { ok: true };
}

/** A one-line description of what the source does, for the approval card. Never includes a secret. */
export function sourceLabel(s: WidgetSource): string {
  switch (s.type) {
    case 'command':
      return s.command;
    case 'agent':
      return s.prompt;
    case 'http':
      return s.url;
    case 'file':
      return s.path;
    case 'browser':
      return s.url;
    default:
      return 'data in the file';
  }
}

/** A widget id from a title: "My YouTube · music" → "my-youtube-music". */
export function slugId(title: string): string {
  const s = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return s || 'widget';
}

/** Names of the secrets an http source references. */
export function secretNames(s: WidgetSource): string[] {
  if (s.type !== 'http' || !s.headers) return [];
  return [...new Set(Object.values(s.headers).map((v) => (typeof v === 'object' ? v.secret : '')).filter(Boolean))];
}

export const WIDGET_TONE_CLASS: Record<WidgetTone, string> = { ok: 'ok', warn: 'warn', bad: 'bad', info: 'vio', muted: 'mute' };
