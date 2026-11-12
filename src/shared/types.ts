// Shared between the extension host and the webview.

import type { PromptTemplate } from './templates';
export type { PromptTemplate, TemplateContext } from './templates';
import type { WidgetState } from './widgets';
export type { WidgetState } from './widgets';

export type Health = 'ok' | 'fail' | 'running' | 'pending' | 'idle' | 'unknown';

export interface PullRequest {
  id: string;
  number: number | string;
  title: string;
  author: string;
  isBot: boolean;
  url: string;
  branch: string;
  draft: boolean;
  ci: Health;
  ciSummary: string;
  reviews: string;
  reviewState: 'approved' | 'changes' | 'pending' | 'none';
  updatedAt: string;
}

export interface Commit {
  hash: string;
  subject: string;
  author: string;
  ts: string;
}

export interface GitState {
  provider: 'github' | 'gitlab' | 'none';
  /** Local repository state (works without a provider). */
  upstream?: string;
  ahead?: number;
  behind?: number;
  stashes?: number;
  commits?: Commit[];
  connected: boolean;
  needsAuth: boolean;
  repo?: string;
  repoUrl?: string;
  branch?: string;
  error?: string;
  prs: PullRequest[];
  loading: boolean;
}

export interface Deployment {
  id: string;
  project: string;
  env: string;
  isProduction: boolean;
  status: Health;
  statusText: string;
  createdAt: string;
  commit?: string;
  message?: string;
  url?: string;
  inspectUrl?: string;
}

export interface DeployTarget {
  key: string;
  provider: string;
  label: string;
  connected: boolean;
  error?: string;
  consoleUrl?: string;
  deployments: Deployment[];
}

export interface AgentEvent {
  ts: string;
  tool: string;
  target: string;
  kind: 'edit' | 'read' | 'run' | 'search' | 'web' | 'task' | 'other';
}

export type AgentStatus = 'working' | 'waiting' | 'idle' | 'done';

export interface AgentSession {
  id: string;
  source: 'claude-code';
  title: string;
  status: AgentStatus;
  statusNote?: string;
  lastActivity: string;
  startedAt: string;
  lastPrompt?: string;
  /** When the current prompt was sent. */
  turnAt?: string;
  lastMessage?: string;
  cwd?: string;
  branch?: string;
  model?: string;
  filesTouched: string[];
  events: AgentEvent[];
  toolCount: number;
  live: boolean; // receiving hook events
  /** A Claude Code process is running this session right now (from ~/.claude/sessions). */
  alive?: boolean;
  pid?: number;
  /** Background tasks (run_in_background) started and not finished yet. */
  bgTasks?: number;
  /** The agent's own plan (TodoWrite / TaskCreate), newest version. */
  todos?: AgentTodo[];
  /** Tool calls per minute, oldest first (last 20 minutes). */
  spark?: number[];
}

export interface AgentTodo {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm?: string;
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

/** A Claude Code MCP server (secrets stripped: env and header names only). */
export interface McpServer {
  name: string;
  scope: 'user' | 'project' | 'local' | 'plugin' | 'claude.ai' | 'detected';
  transport: string;
  target: string;
  envKeys: string[];
  headerKeys: string[];
  disabled?: boolean;
  /** Tool calls in the last 7 days (all projects). */
  calls: number;
  lastUsed?: number;
  /** Called in the last 10 minutes. */
  active: boolean;
  tools: string[];
}

export interface McpState {
  servers: McpServer[];
  configured: number;
  active: number;
}

/** A service: what ships it, where it lives, and an optional custom check (.mission-control.json "services"). */
export interface ServiceConfig {
  name: string;
  /** what it is, for the icon (guessed when missing) */
  kind?: 'api' | 'web' | 'mobile' | 'db' | 'worker' | 'other';
  deploy?: { type: 'github-workflow' | 'gitlab-pipeline' | 'netlify' | 'vercel' | 'render'; workflow?: string; branch?: string; project?: string; team?: string };
  health?: { url: string; expect?: number; contains?: string; every?: number; headers?: Record<string, string> };
  check?: { command: string; every?: number };
  /** a database: the env variable holding its connection (URL, Supabase URL or *_HOST); the value stays in .env */
  db?: { env: string; every?: number };
  links?: { label: string; url: string }[];
}

export interface ServiceProbe {
  state: 'up' | 'down';
  code?: number;
  ms?: number;
  note?: string;
  checkedAt: number;
  /** when the current state started */
  since: number;
  /** response times (ms), -1 = down; oldest first */
  history: number[];
  uptime: number;
}

export interface ServiceState {
  id: string;
  index: number;
  name: string;
  config: ServiceConfig;
  health?: ServiceProbe;
  check?: ServiceProbe;
  db?: ServiceProbe;
  /** what the db variable points at: engine and host:port, no credentials */
  dbInfo?: { kind: string; target: string };
  deploy?: { state: Health; label: string; at?: string; url?: string; sha?: string; branch?: string; behind?: number; error?: string };
}

/** Widget order per column and hidden widgets. */
export interface DeckLayout {
  cols: Record<'L' | 'C' | 'R', string[]>;
  hidden: string[];
}

/** One plan limit exactly as Claude Code's /usage shows it. */
export interface PlanLimit {
  label: string;
  percent: number;
  resetsAt?: number;
  severity?: string;
}

/** Claude usage: plan limits cached by Claude Code, plus token counts from local transcripts (all projects). */
export interface UsageState {
  /** From Claude Code's own cache of /usage (~/.claude.json). Absent until Claude Code has fetched it once. */
  plan?: { limits: PlanLimit[]; fetchedAt: number };
  /** Token data found in the transcripts. */
  available: boolean;
  /** Tokens in the current 5-hour window (input + output + cache writes). */
  session: number;
  sessionResetsAt?: number;
  week: number;
  /** Tokens per day, oldest first (7 days). */
  daily: number[];
  messages: number;
}

export interface AgentToolAction {
  label: string;
  command: string;
  args?: unknown[];
}

export interface AgentTool {
  id: string;
  name: string;
  installed: boolean;
  actions: AgentToolAction[];
}

export interface Worktree {
  path: string;
  name: string;
  branch: string;
  isMain: boolean;
  added: number;
  removed: number;
  files: number;
  lastActive?: number;
}

export interface FileActivity {
  path: string;
  status: 'M' | 'A' | 'D' | 'R' | '?' | 'W';
  added: number;
  removed: number;
  events: number;
  lastTouched?: string;
  byAgent?: string;
}

export interface ArchNode {
  id: string;
  label: string;
  files: number;
  lines: number;
  hot: number;
  agent: boolean;
  lang: string;
}

export interface ArchEdge {
  from: string;
  to: string;
  weight: number;
}

export type Severity = 'error' | 'warn' | 'info' | 'success';

export interface InboxAction {
  label: string;
  kind: 'url' | 'command' | 'fix' | 'review' | 'reveal';
  value?: string; // url, command id or path
  args?: unknown[];
  prompt?: string; // for 'fix'
  files?: string[]; // for 'review'
  primary?: boolean;
}

export interface InboxItem {
  id: string;
  ts: string;
  severity: Severity;
  source: 'ci' | 'deploy' | 'agent' | 'review' | 'code';
  title: string;
  detail?: string;
  read: boolean;
  actions: InboxAction[];
}

export interface DirNode {
  path: string;
  files: number;
  lines: number;
  module: string;
}

export type BreakFx = 'blackhole' | 'shatter' | 'warp';

export interface BreakState {
  startedAt: number;
  until: number;
  minutes: number;
  fx: BreakFx;
  /** started by the work session timer, not by hand */
  auto?: boolean;
}

/** A work session (Start work): breaks start by themselves every `breakEvery` minutes of focus. */
export interface WorkSession {
  startedAt: number;
  /** when the current stretch of focus began (reset after every break) */
  since: number;
  /** time spent on finished breaks, ms */
  breakMs: number;
  /** breaks taken so far */
  breaks: number;
}

/** A file that changes often and is big: the best refactoring / review candidates. */
export interface Hotspot {
  path: string;
  lines: number;
  commits: number;
  churn: number;
  authors: number;
  agentShare: number;
  last: number;
  /** 0–100, relative to the top hotspot */
  score: number;
}

export interface InsightsReport {
  files: number;
  lines: number;
  languages: { name: string; files: number; lines: number }[];
  health: { ok: number; warn: number; bad: number };
  thresholds: { warn: number; bad: number };
  largest: { path: string; lines: number }[];
  todo: number;
  todoFiles: { path: string; count: number }[];
  tests: { files: number; lines: number; ratio: number };
  commits90: number;
  agentShare: number;
  agentFiles: { path: string; commits: number }[];
  activeFiles: number;
}

export interface DiskReport {
  groups: { name: string; bytes: number; count: number; items: { path: string; bytes: number; dir: boolean }[] }[];
  total: number;
  inside: { parent: string; count: number; items: { name: string; path: string; bytes: number }[] }[];
  declared: { file: string; ecosystem: string; deps: number; dev: number }[];
  trackedFiles: number;
  took: number;
  capped: boolean;
}

export interface SystemState {
  host: string;
  platform: string;
  cores: number;
  cpu: number;
  cpuHist: number[];
  memUsed: number;
  memTotal: number;
  memPct: number;
  memHist: number[];
  load?: number[];
  uptime: number;
  disk?: { free: number; total: number };
  /**
   * WSL: the Linux disk is a virtual disk file on a Windows drive. Its "free" is the virtual maximum;
   * the real limit is the Windows drive's free space.
   */
  hostDisk?: { drive: string; free: number; total: number; vhdxBytes?: number; vhdxPath?: string };
  procs: { pid: number; name: string; memMB: number; cpu: number; upSecs: number; session?: string }[];
  extMB: number;
}

/** Reply to a listDir request: one folder of the file tree, or search results. */
export interface DirListing {
  type: 'dir';
  key: string;
  path?: string;
  dirs?: [string, number][];
  /** total lines per folder (same order as dirs) */
  dirLines?: number[];
  files?: string[];
  /** lines per file (same order as files); -1 = unknown */
  fileLines?: number[];
  more?: number;
  q?: string;
  matches?: string[];
  total?: number;
}

export interface MissionState {
  workspace: string;
  hasWorkspace: boolean;
  updatedAt: string;
  agentMode: boolean;
  triedAgentMode: boolean;
  claudeInstalled: boolean;
  layout: string[];
  inbox: InboxItem[];
  theme: string;
  snoozedUntil: number;
  /** An active break (see agent36.takeBreak). */
  breakTime?: BreakState;
  /** A running work session (see agent36.startWork). */
  work?: WorkSession;
  /** Minutes until the next suggested break (0 = reminders off). */
  nextBreakIn: number;
  todos: TodoItem[];
  usage?: UsageState;
  mcp?: McpState;
  system?: SystemState;
  /** Minutes between break reminders (0 = off). */
  breakEvery: number;
  /** Default break length in minutes; the length of automatic breaks in a work session. */
  breakMinutes: number;
  /** Chime when an agent finishes, ping when one needs you (agent36.sound). */
  sound?: boolean;
  /** User's widget arrangement for the full dashboard (null = default). */
  deckLayout?: DeckLayout | null;
  /** Last URL shown in the Preview widget for this workspace. */
  previewUrl?: string;
  git: GitState;
  deploys: DeployTarget[];
  /** A platform this repo looks deployed with (netlify.toml, vercel.json, render.yaml) that isn't connected yet. */
  deploySuggest?: { id: string; name: string; file: string };
  /** Per token platform (netlify, vercel, render): a token is saved / the platform's CLI is logged in. */
  deployAuth?: Record<string, { saved: boolean; cli: boolean }>;
  /** False until the first deployment refresh has finished. */
  deploysLoaded?: boolean;
  /** Configured services with their live state. */
  services?: ServiceState[];
  /** Services detected in the repo, offered when none are configured yet. */
  /** env variables that look like a database connection (names and hosts only), for the service editor */
  dbEnvs?: { name: string; kind: string; target: string; file: string }[];
  servicesProposed?: (ServiceConfig & { why: string[] })[];
  /** Custom check commands only run in trusted workspaces. */
  trusted?: boolean;
  /** Prompt templates: the project's (.mission-control.json) and the user's own. Built-ins ship in the webview. */
  templates?: PromptTemplate[];
  /** Custom widgets from .mission-control/widgets and ~/.agent36/widgets (see src/shared/widgets.ts). */
  widgets?: WidgetState[];
  agents: {
    sessions: AgentSession[];
    tools: AgentTool[];
    terminals: string[];
    worktrees: Worktree[];
    worktreeTotal: number;
    hooksInstalled: boolean;
    hooksLive: boolean;
    /** Claude sessions open in this project with nothing in them yet (hidden from the lists). */
    emptyOpen?: number;
  };
  files: FileActivity[];
  arch: {
    nodes: ArchNode[];
    edges: ArchEdge[];
    dirs: DirNode[];
    building: boolean;
    builtAt?: string;
    fileCount: number;
    /** bumps when line counts change */
    linesAt?: number;
  };
}

// webview -> extension
export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'run'; command: string; args?: unknown[] }
  | { type: 'openUrl'; url: string }
  | { type: 'openFile'; path: string }
  | { type: 'reveal'; path: string }
  | { type: 'focusTerminal'; name: string }
  | { type: 'launch'; prompt: string; mode: 'tab' | 'terminal' | 'worktree' }
  | { type: 'inboxAction'; id: string; index: number }
  | { type: 'inbox'; op: 'read' | 'dismiss' | 'readAll' | 'clear'; id?: string }
  | { type: 'review'; files: string[]; title: string }
  | { type: 'setTheme'; theme: string }
  | { type: 'snooze'; minutes: number }
  | { type: 'openDashboard' }
  | { type: 'listDir'; path?: string; q?: string }
  | { type: 'insights' }
  | { type: 'setting'; key: 'break.remindEvery' | 'break.minutes'; value: number }
  | { type: 'setting'; key: 'sound'; value: boolean }
  | { type: 'deckLayout'; layout: DeckLayout | null }
  | { type: 'previewScan' }
  | { type: 'services'; op: 'save'; services: ServiceConfig[] }
  | { type: 'services'; op: 'check' }
  | { type: 'services'; op: 'detect' }
  | { type: 'deployConnect'; op: 'verify'; provider: string; token?: string; use?: 'saved' | 'cli' }
  | { type: 'deployConnect'; op: 'projects'; provider: string; scope?: string }
  | { type: 'deployConnect'; op: 'save'; provider: string; project?: string; projectLabel?: string; scope?: string }
  | { type: 'previewUrl'; url: string }
  | { type: 'disk'; force?: boolean }
  | { type: 'todo'; op: 'add' | 'toggle' | 'remove'; id?: string; text?: string }
  | { type: 'break'; op: 'start' | 'end' | 'extend'; minutes?: number; fx?: string }
  | { type: 'work'; op: 'start' | 'stop' }
  | { type: 'templates'; op: 'save'; template: PromptTemplate; previousScope?: 'user' | 'project' }
  | { type: 'templates'; op: 'remove'; id: string; scope: 'user' | 'project' }
  /** Request the auto-filled variables; the reply is `{ type: 'templateContext', key, ctx }` with the same key. */
  | { type: 'templateContext'; key: number }
  // custom widgets: everything by id; the extension owns the files and the secrets
  | { type: 'widgets'; op: 'approve' | 'refresh' | 'open' | 'fix' | 'validate'; id: string }
  | { type: 'widgets'; op: 'secret'; name: string }
  | { type: 'widgets'; op: 'copy'; text: string }
  | { type: 'widgets'; op: 'add'; ask: string; agent: 'claude' | 'copilot'; scope: 'project' | 'user'; kind?: 'launchers' | 'tool' | 'custom'; details?: Record<string, string> }
  /** Can these pages be framed, and are they known apps? The reply is `{ type: 'widgetProbe', key, results }` with the same key. */
  | { type: 'widgets'; op: 'probe'; key: number; urls: string[] }
  /** The wizard writes a spec itself (browser apps need no agent); the extension validates it like any file. */
  | { type: 'widgets'; op: 'create'; spec: unknown; scope: 'project' | 'user' };

/** Cache key for Files-tree listings. The extension stamps replies with it and the webview compares against it: both must use this. */
export function dirKey(arch: { builtAt?: string; linesAt?: number }): string {
  return `${arch.builtAt ?? ''}#${arch.linesAt ?? 0}`;
}
