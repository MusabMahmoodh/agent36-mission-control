// Shared between the extension host and the webview.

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
}

/** Reply to a listDir request: one folder of the file tree, or search results. */
export interface DirListing {
  type: 'dir';
  key: string;
  path?: string;
  dirs?: [string, number][];
  files?: string[];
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
  /** Minutes until the next suggested break (0 = reminders off). */
  nextBreakIn: number;
  todos: TodoItem[];
  usage?: UsageState;
  mcp?: McpState;
  git: GitState;
  deploys: DeployTarget[];
  agents: {
    sessions: AgentSession[];
    tools: AgentTool[];
    terminals: string[];
    worktrees: Worktree[];
    worktreeTotal: number;
    hooksInstalled: boolean;
    hooksLive: boolean;
  };
  files: FileActivity[];
  arch: {
    nodes: ArchNode[];
    edges: ArchEdge[];
    dirs: DirNode[];
    building: boolean;
    builtAt?: string;
    fileCount: number;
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
  | { type: 'readFile'; path: string }
  | { type: 'writeFile'; path: string; text: string; base: string }
  | { type: 'todo'; op: 'add' | 'toggle' | 'remove'; id?: string; text?: string }
  | { type: 'break'; op: 'start' | 'end' | 'extend'; minutes?: number; fx?: string };
