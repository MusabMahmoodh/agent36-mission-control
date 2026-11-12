import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import type { BreakFx, BreakState, DirListing, Health, ServiceConfig, ServiceState, TodoItem, WorkSession } from './shared/types';
import { dirKey } from './shared/types';
import type { DeployTarget, FileActivity, InboxAction, InboxItem, MissionState, WebviewMessage } from './shared/types';
import { Inbox } from './inbox';
import { CONFIG_FILE, DeployConfig, loadConfig, MCConfig, patchConfigFile, readConfigFile } from './config';
import { buildContext, TemplateStore } from './templates';
import { WidgetManager } from './widgets/manager';
import { errMsg, git, IGNORED_DIR, isInside, run as run_ } from './util';
import { changedFiles, getBranch, getRemote, getTopLevel, isRepo, localInfo, Remote, worktrees } from './workspace/gitLocal';
import { FileActivityTracker } from './workspace/activity';
import { ArchGraph, buildArchitecture } from './workspace/architecture';
import { ClaudeWatcher } from './agents/claude';
import { liveProcesses } from './agents/live';
import { FileMetrics } from './workspace/insights';
import { SystemMonitor } from './workspace/system';
import { scanDevServers } from './workspace/devservers';
import { dbCandidates, detectServices, ServiceMonitor, serviceId } from './workspace/services';
import { readClaudeJson, UsageScanner } from './agents/usage';
import { readMcp } from './agents/mcp';
import { HookFeed, hooksInstalled, installHooks } from './agents/hooks';
import { AGENT_TERMINAL_RE, agentTools, allowedCommands } from './agents/registry';
import { githubActions, githubParent, githubPRs, githubToken, githubWorkflowRuns } from './providers/github';
import { gitlabMRs, gitlabPipelines, gitlabValidate } from './providers/gitlab';
import { TOKEN_PROVIDERS } from './providers/deploy';
import { DashboardPanel, SideViewProvider } from './ui/webviews';
import { NATIVE, THEMES, resolveTheme } from './themes';

const SECRET = (id: string) => `agent36.token.${id}`;

export function activate(ctx: vscode.ExtensionContext) {
  const c = new Controller(ctx);
  ctx.subscriptions.push(c);
  c.start();
  // small API (used by integration tests and other extensions)
  return {
    getState: () => c.getState(),
    /** Send a dashboard message and wait for its reply (used by the integration tests). */
    message: (m: WebviewMessage) => new Promise<unknown>((resolve) => c.handle(m, resolve)),
  };
}

export function deactivate() {}

class Controller implements vscode.Disposable {
  private root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  private cfg: MCConfig;
  private state: MissionState;
  private emitter = new vscode.EventEmitter<MissionState>();
  private disposables: vscode.Disposable[] = [];
  private timers: NodeJS.Timeout[] = [];
  private fireTimer?: NodeJS.Timeout;
  private out = vscode.window.createOutputChannel('Agent36 Mission Control');
  private status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1000);
  private bell = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 1000);
  private breakItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 999);
  private breakTimer?: NodeJS.Timeout;
  private breakTick?: NodeJS.Timeout;
  private workTimer?: NodeJS.Timeout;
  private workTick?: NodeJS.Timeout;
  private breakMaximized = false;
  private focusSince = Date.now();
  private reminding = false;
  private fileIndex = new Map<string, { dirs: Map<string, number>; files: string[] }>();
  private notifView?: SideViewProvider;
  private usage = new UsageScanner();
  private svcMon?: ServiceMonitor;
  private widgets?: WidgetManager;
  private svcDeploy = new Map<string, NonNullable<ServiceState['deploy']>>();
  private metrics?: FileMetrics;
  private sys = new SystemMonitor(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
  private dirLines = new Map<string, number>();
  private claude: ClaudeWatcher;
  private tpl: TemplateStore;
  private hookFeed: HookFeed;
  private inbox: Inbox;
  private files?: FileActivityTracker;
  private graph?: ArchGraph;
  private gitFiles: FileActivity[] = [];
  private remote?: Remote;
  private repo = false;
  private remoteBusy = false;
  private wtAt = 0;
  private archTimer?: NodeJS.Timeout;
  private remoteTimer?: NodeJS.Timeout;

  constructor(private ctx: vscode.ExtensionContext) {
    this.cfg = loadConfig(this.root);
    this.state = {
      workspace: this.root ? path.basename(this.root) : 'No folder open',
      hasWorkspace: !!this.root,
      updatedAt: new Date().toISOString(),
      agentMode: ctx.workspaceState.get('agent36.agentMode', false),
      triedAgentMode: ctx.globalState.get('agent36.triedAgentMode', false),
      claudeInstalled: !!vscode.extensions.getExtension('anthropic.claude-code'),
      layout: this.cfg.layout,
      inbox: [],
      theme: resolveTheme(),
      snoozedUntil: ctx.workspaceState.get<number>('agent36.snoozedUntil', 0),
      nextBreakIn: 0,
      breakEvery: Math.max(0, vscode.workspace.getConfiguration('agent36').get<number>('break.remindEvery', 50)),
      breakMinutes: vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5),
      sound: vscode.workspace.getConfiguration('agent36').get<boolean>('sound', true),
      deckLayout: ctx.globalState.get('agent36.deckLayout') ?? null,
      previewUrl: ctx.workspaceState.get<string>('agent36.previewUrl'),
      todos: ctx.workspaceState.get<TodoItem[]>('agent36.todos', []),
      git: { provider: 'none', connected: false, needsAuth: false, prs: [], loading: true },
      deploys: [],
      agents: { sessions: [], tools: [], terminals: [], worktrees: [], worktreeTotal: 0, hooksInstalled: hooksInstalled(this.root), hooksLive: false },
      files: [],
      arch: { nodes: [], edges: [], dirs: [], building: false, fileCount: 0 },
    };
    this.tpl = new TemplateStore(ctx.globalState, this.root);
    this.state.templates = this.tpl.all();
    this.inbox = new Inbox(ctx.workspaceState, (item) => this.toast(item));
    this.claude = new ClaudeWatcher(this.root, () => this.agentsChanged());
    this.hookFeed = new HookFeed(this.root, (id) => this.claude.has(id), (e) => {
      this.state.agents.hooksLive = true;
      this.claude.hook(e);
    });
  }

  getState(): MissionState {
    return this.state;
  }

  /** Same path as a webview message, reply included. */
  handle(m: WebviewMessage, reply: (x: unknown) => void) {
    this.onMessage(m, reply);
  }

  // ─────────────────────────────────────────── lifecycle
  start() {
    const reg = (id: string, fn: (...a: any[]) => any) => this.disposables.push(vscode.commands.registerCommand(id, fn));
    reg('agent36.openDashboard', () => this.openDashboard());
    reg('agent36.refresh', () => this.refreshAll());
    reg('agent36.newAgent', () => this.newAgent());
    reg('agent36.toggleAgentMode', () => this.toggleAgentMode());
    reg('agent36.connectGit', () => this.connectGit());
    reg('agent36.connectDeploy', (preset?: string) => this.connectDeploy(preset));
    reg('agent36.removeDeploy', () => this.removeDeploy());
    reg('agent36.disconnect', () => this.disconnect());
    reg('agent36.installClaudeHooks', () => this.installClaudeHooks());
    reg('agent36.openConfig', () => this.openConfig());
    reg('agent36.rebuildArchitecture', () => this.rebuildArch());
    reg('agent36.focusCommandBar', () => {
      this.openDashboard();
      setTimeout(() => void DashboardPanel.current?.panel.webview.postMessage({ type: 'focusCmd' }), 200);
    });
    reg('agent36.menu', () => this.quickMenu());
    reg('agent36.openWalkthrough', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', 'agent36.agent36-mission-control#agent36.start', false));
    reg('agent36.openNotifications', () => vscode.commands.executeCommand('agent36.notifications.focus'));
    reg('agent36.selectTheme', () => this.selectTheme());
    reg('agent36.snooze', () => this.snoozeNotifications());
    reg('agent36.takeBreak', (minutes?: number, fx?: string) => this.takeBreak(minutes, fx));
    reg('agent36.endBreak', () => this.endBreak(false));
    reg('agent36.extendBreak', (minutes?: number) => this.extendBreak(minutes ?? 5));
    reg('agent36.startWork', () => this.startWork());
    reg('agent36.stopWork', () => this.stopWork());
    reg('agent36.toggleWork', () => (this.state.work ? this.stopWork() : this.startWork()));
    reg('agent36.openSession', (id?: string) => this.openClaudeSession(id));
    reg('agent36.markAllRead', () => {
      this.inbox.op('readAll');
      this.fire();
    });
    // custom widgets: "+ Add widget" asks what to show and hands the spec to an agent; Validate runs one source once
    reg('agent36.addWidget', async () => {
      if (!this.widgets) return void vscode.window.showWarningMessage('Open a folder first.');
      const ask = await vscode.window.showInputBox({ prompt: 'What should the widget show?', placeHolder: 'my unread email · next 5 meetings · open Sentry issues · outdated packages', ignoreFocusOut: true });
      if (!ask?.trim()) return;
      const scope = await vscode.window.showQuickPick(
        [
          { label: 'This project', description: '.mission-control/widgets (shared with the repo)', id: 'project' as const },
          { label: 'Every project', description: '~/.agent36/widgets (personal, e.g. email)', id: 'user' as const },
        ],
        { placeHolder: 'Where should it live?' },
      );
      if (scope) await this.widgets.add(ask, this.widgets.lastAgent(), scope.id);
    });
    reg('agent36.validateWidget', async (id?: string) => {
      if (!this.widgets) return;
      const pick = id ?? (await vscode.window.showQuickPick(this.widgets.ids(), { placeHolder: 'Which widget?' }));
      if (!pick) return;
      const r = await this.widgets.validate(pick);
      this.log(`validate widget: ${r.message}`);
      void (r.ok ? vscode.window.showInformationMessage(r.message) : vscode.window.showErrorMessage(r.message, 'Fix with agent').then((p) => p && this.widgets?.fix(pick)));
      return r;
    });
    if (this.root) {
      this.widgets = new WidgetManager({
        ctx: this.ctx,
        root: this.root,
        active: () => !!DashboardPanel.current?.panel.visible && !this.state.breakTime,
        onChange: () => {
          this.state.widgets = this.widgets?.list() ?? [];
          this.fire();
        },
        log: (m) => this.log(m),
        openClaude: (prompt) => this.openClaudeSession(undefined, prompt),
        openFile: (abs) => this.openFileSmart(abs),
      });
      this.disposables.push(this.widgets);
      this.widgets.reload();
      this.every(5000, () => this.widgets?.tick());
    }

    const onMsg = (m: WebviewMessage, reply: (x: unknown) => void) => this.onMessage(m, reply);
    this.notifView = new SideViewProvider(this.ctx.extensionUri, 'notifications', () => this.state, onMsg, this.emitter.event, true);
    // clicking Mission Control in the activity bar opens the dashboard itself; the sidebar stays as a compact companion
    const sidebar = new SideViewProvider(this.ctx.extensionUri, 'compact', () => this.state, onMsg, this.emitter.event, false, () => this.openDashboard(true));
    this.disposables.push(
      this.notifView,
      sidebar,
      vscode.window.registerWebviewViewProvider('agent36.notifications', this.notifView, { webviewOptions: { retainContextWhenHidden: true } }),
      vscode.window.registerWebviewViewProvider('agent36.sidebar', sidebar, { webviewOptions: { retainContextWhenHidden: true } }),
    );
    this.bell.command = 'agent36.openNotifications';
    this.bell.show();

    this.breakItem.show();
    const saved = this.ctx.workspaceState.get<BreakState>('agent36.break');
    if (saved && saved.until > Date.now()) this.beginBreak(saved, false);
    const work = this.ctx.workspaceState.get<WorkSession>('agent36.work');
    if (work && Date.now() - work.since < 12 * 3600_000) this.resumeWork(work);
    else if (work) void this.ctx.workspaceState.update('agent36.work', undefined);
    this.updateBreakItem();

    this.status.command = 'agent36.menu';
    this.status.text = '$(pulse) Mission Control';
    this.status.show();

    this.state.agents.tools = agentTools();
    this.state.agents.terminals = this.agentTerminals();


    if (this.root) {
      this.files = new FileActivityTracker(this.root, () => {
        this.mergeFiles();
        this.scheduleArchHeat();
      });
      this.disposables.push(this.files);
      const cfgWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.root, CONFIG_FILE));
      const reload = () => this.reloadConfig();
      cfgWatcher.onDidChange(reload);
      cfgWatcher.onDidCreate(reload);
      cfgWatcher.onDidDelete(reload);
      this.disposables.push(cfgWatcher);
      this.disposables.push(
        vscode.workspace.onDidCreateFiles(() => this.scheduleArchRebuild()),
        vscode.workspace.onDidDeleteFiles(() => this.scheduleArchRebuild()),
      );
    }

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('agent36')) this.reloadConfig();
        if (e.affectsConfiguration('agent36.theme') || e.affectsConfiguration('workbench.colorTheme')) {
          this.state.theme = resolveTheme();
          this.fire();
        }
      }),
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.state.theme = resolveTheme();
        this.fire();
      }),
      vscode.window.onDidOpenTerminal(() => this.terminalsChanged()),
      vscode.window.onDidCloseTerminal(() => this.terminalsChanged()),
      vscode.extensions.onDidChange(() => {
        this.state.agents.tools = agentTools();
        this.state.claudeInstalled = !!vscode.extensions.getExtension('anthropic.claude-code');
        this.fire();
      }),
      vscode.authentication.onDidChangeSessions((e) => e.provider.id === 'github' && this.refreshRemote()),
    );

    // loops
    this.every(2000, () => {
      // live Claude processes in this workspace or its worktrees
      if (this.root) {
        const roots = [this.root, ...this.state.agents.worktrees.map((w) => w.path)];
        this.claude.setRoots(roots);
        this.claude.setLive(liveProcesses(roots));
      }
      return this.claude.poll();
    });
    this.every(1000, () => this.hookFeed.poll());
    this.every(10000, () => this.refreshLocal());
    this.every(30000, () => this.refreshUsage());
    this.every(5000, () => this.sampleSystem());
    this.every(5000, () => this.tickServices());
    this.every(5 * 60_000, () => {
      const mu = process.memoryUsage();
      this.log(`memory: rss ${Math.round(mu.rss / 1048576)} MB, heap ${Math.round(mu.heapUsed / 1048576)} MB`);
    });
    this.every(10 * 60_000, () => this.graph && this.refreshMetrics(this.graph.files));
    this.every(15000, () => {
      this.checkBreakReminder();
      this.fire(); // keeps relative times / statuses fresh
    });
    this.scheduleRemote(0);

    void this.refreshLocal().then(() => this.refreshRemote());
    void this.claude.poll();
    setTimeout(() => this.rebuildArch(), 2500);
    setTimeout(() => this.refreshUsage(), 1500);

    if (this.cfg.openOnStartup && this.root) setTimeout(() => this.openDashboard(true), 600);
    this.log(`Activated for ${this.root ?? '(no workspace)'}`);
  }

  dispose() {
    this.timers.forEach(clearInterval);
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.disposables.forEach((d) => d.dispose());
    this.status.dispose();
    this.bell.dispose();
    this.breakItem.dispose();
    if (this.breakTimer) clearTimeout(this.breakTimer);
    if (this.breakTick) clearInterval(this.breakTick);
    if (this.workTimer) clearTimeout(this.workTimer);
    if (this.workTick) clearInterval(this.workTick);
    this.emitter.dispose();
    this.out.dispose();
  }

  private every(ms: number, fn: () => unknown) {
    this.timers.push(setInterval(() => void Promise.resolve(fn()).catch((e) => this.log(errMsg(e))), ms));
  }

  private scheduleRemote(ms: number) {
    if (this.remoteTimer) clearTimeout(this.remoteTimer);
    this.remoteTimer = setTimeout(async () => {
      await this.refreshRemote();
      this.scheduleRemote(this.cfg.refreshSeconds * 1000);
    }, ms || this.cfg.refreshSeconds * 1000);
  }

  private log(m: string) {
    this.out.appendLine(`[${new Date().toLocaleTimeString()}] ${m}`);
  }

  private fire() {
    if (this.fireTimer) return;
    this.fireTimer = setTimeout(() => {
      this.fireTimer = undefined;
      this.state.updatedAt = new Date().toISOString();
      this.state.agents.sessions = this.claude.snapshot();
      this.state.agents.emptyOpen = this.claude.emptyOpen;
      this.inbox.observeAgents(this.state.agents.sessions);
      this.state.inbox = this.inbox.items;
      this.updateStatusBar();
      this.emitter.fire(this.state);
    }, 120);
  }

  private async refreshUsage() {
    const changed = await this.usage.scan();
    const mcp = readMcp(this.root, readClaudeJson(), this.usage.mcp);
    if (JSON.stringify(mcp) !== JSON.stringify(this.state.mcp)) {
      this.state.mcp = mcp;
      this.fire();
    }
    const prev = this.state.usage;
    const next = this.usage.snapshot();
    if (changed || !prev || JSON.stringify(prev) !== JSON.stringify(next)) {
      this.state.usage = next;
      this.fire();
    }
  }

  private todoOp(op: 'add' | 'toggle' | 'remove', id?: string, text?: string) {
    let list = this.state.todos;
    if (op === 'add' && text?.trim()) list = [...list, { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: text.trim().slice(0, 200), done: false }].slice(-50);
    else if (op === 'toggle') list = list.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
    else if (op === 'remove') list = list.filter((t) => t.id !== id);
    this.state.todos = list;
    void this.ctx.workspaceState.update('agent36.todos', list);
    this.fire();
  }

  private reloadConfig() {
    this.cfg = loadConfig(this.root);
    this.state.layout = this.cfg.layout;
    this.state.templates = this.tpl.all();
    this.state.breakEvery = this.breakEvery();
    this.state.breakMinutes = vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5);
    this.state.sound = vscode.workspace.getConfiguration('agent36').get<boolean>('sound', true);
    this.armWorkTimer();
    this.fire();
    void this.refreshRemote();
  }

  private async refreshAll() {
    await Promise.all([this.refreshLocal(), this.refreshRemote(), this.claude.poll()]);
    void this.rebuildArch();
  }

  // ─────────────────────────────────────────── local (git + files)
  private async refreshLocal() {
    if (!this.root) return;
    this.repo = await isRepo(this.root);
    if (!this.repo) {
      this.gitFiles = [];
      this.mergeFiles();
      return;
    }
    const [branch, files, wts, remote, info] = await Promise.all([
      getBranch(this.root),
      changedFiles(this.root).catch(() => []),
      Date.now() - this.wtAt > 60_000 ? worktrees(this.root).catch(() => undefined) : Promise.resolve(undefined),
      this.remote ? Promise.resolve(this.remote) : getRemote(this.root),
      localInfo(this.root).catch(() => undefined),
    ]);
    if (info) Object.assign(this.state.git, info);
    this.remote = remote;
    this.state.git.branch = branch;
    this.gitFiles = files;
    if (wts) {
      this.wtAt = Date.now();
      this.state.agents.worktrees = wts.list;
      this.state.agents.worktreeTotal = wts.total;
    }
    this.mergeFiles();
  }

  private mergeFiles() {
    const map = new Map<string, FileActivity>();
    for (const f of this.gitFiles) if (!IGNORED_DIR.test(f.path)) map.set(f.path, { ...f });
    const live = this.files?.snapshot();
    if (live) {
      for (const [p, e] of live) {
        const cur = map.get(p);
        if (cur) {
          cur.events = e.count;
          cur.lastTouched = new Date(e.last).toISOString();
        } else if (!this.repo || e.created || e.deleted) {
          // in a repo, changes that git doesn't report are reverted / ignored files: skip unless new/deleted
          map.set(p, { path: p, status: e.deleted ? 'D' : 'W', added: 0, removed: 0, events: e.count, lastTouched: new Date(e.last).toISOString() });
        }
      }
    }
    for (const [p, a] of this.claude.agentEdits()) {
      const cur = map.get(p);
      if (cur) {
        cur.byAgent = a.by;
        if (!cur.lastTouched || cur.lastTouched < a.ts) cur.lastTouched = a.ts;
      }
    }
    this.state.files = [...map.values()]
      .sort((a, b) => (b.lastTouched ?? '').localeCompare(a.lastTouched ?? '') || b.added + b.removed - (a.added + a.removed))
      .slice(0, 300);
    this.applyArchHeat();
    if (this.graph) this.inbox.observeFiles(this.state.files, this.graph.moduleOf);
    this.fire();
  }

  // ─────────────────────────────────────────── agents
  private agentsChanged() {
    this.mergeFiles();
  }

  private agentTerminals() {
    return vscode.window.terminals.map((t) => t.name).filter((n) => AGENT_TERMINAL_RE.test(n));
  }

  private terminalsChanged() {
    this.state.agents.terminals = this.agentTerminals();
    this.fire();
  }

  private async newAgent() {
    const claudeInstalled = !!vscode.extensions.getExtension('anthropic.claude-code');
    type Item = vscode.QuickPickItem & { run: () => unknown };
    const items: Item[] = [];
    if (claudeInstalled) {
      items.push({ label: '$(sparkle) Claude Code — new session tab', description: 'Opens a Claude Code tab', run: () => this.openClaudeSession() });
    }
    items.push(
      { label: '$(terminal) Claude Code CLI — new terminal', description: 'Runs `claude` in a named terminal', run: () => this.launchCli('claude') },
      { label: '$(git-branch) Claude Code CLI — isolated git worktree', description: 'New branch + worktree, agent works in parallel safely', run: () => this.launchWorktreeAgent('claude') },
      { label: '$(terminal) Codex CLI — new terminal', description: 'Runs `codex`', run: () => this.launchCli('codex') },
      { label: '$(edit) Custom CLI agent…', description: 'Any command (aider, gemini, opencode…)', run: async () => {
        const cmd = await vscode.window.showInputBox({ prompt: 'Agent command to run', placeHolder: 'aider --model sonnet' });
        if (cmd) await this.launchCli(cmd);
      } },
    );
    for (const t of this.state.agents.tools.filter((t) => t.installed && t.id !== 'anthropic.claude-code')) {
      const a = t.actions[0];
      if (a) items.push({ label: `$(hubot) ${t.name}`, description: a.label, run: () => vscode.commands.executeCommand(a.command, ...(a.args ?? [])) });
    }
    const pick = await vscode.window.showQuickPick(items, { title: 'Launch a coding agent', placeHolder: 'Where should the agent run?' });
    if (pick) await pick.run();
  }

  private async askTask(): Promise<string | undefined | null> {
    const task = await vscode.window.showInputBox({ prompt: 'Task for the agent (optional — leave empty for an interactive session)', placeHolder: 'e.g. add rate limiting to the /api/login route' });
    return task === undefined ? null : task;
  }

  private quote(s: string) {
    return `"${s.replace(/(["`$\\])/g, '\\$1')}"`;
  }

  private async launchCli(cmd: string, cwd = this.root, name?: string, preset?: string) {
    const task = preset ?? (cmd === 'claude' || cmd === 'codex' ? await this.askTask() : '');
    if (task === null) return;
    this.startTerminalAgent(cmd, task ?? '', cwd, name);
  }

  private async launchWorktreeAgent(cmd: string, preset?: string) {
    if (!this.root || !this.repo) {
      vscode.window.showWarningMessage('Worktree agents need a git repository.');
      return;
    }
    const slug = (preset ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
    const name = await vscode.window.showInputBox({ prompt: 'Branch / worktree name for this agent', value: slug || `agent-${Date.now().toString(36).slice(-4)}`, validateInput: (v) => (/^[\w.-]+$/.test(v) ? undefined : 'Letters, digits, - _ . only') });
    if (!name) return;
    const top = (await getTopLevel(this.root)) ?? this.root;
    const wtPath = path.join(path.dirname(top), `${path.basename(top)}-${name}`);
    try {
      await git(top, 'worktree', 'add', wtPath, '-b', `agent/${name}`);
      this.wtAt = 0;
    } catch (e) {
      vscode.window.showErrorMessage(`git worktree add failed: ${errMsg(e)}`);
      return;
    }
    const sub = path.relative(top, this.root);
    await this.launchCli(cmd, path.join(wtPath, sub), `${cmd} · ${name}`, preset);
    void this.refreshLocal();
  }

  private async installClaudeHooks() {
    if (!this.root) return;
    const ok = await vscode.window.showInformationMessage(
      `Add Claude Code hooks to .claude/settings.local.json in this workspace? Each agent event is appended to ${this.hookFeed.path} (local file, nothing leaves your machine) so Mission Control shows "needs you" alerts within a second.`,
      { modal: true },
      'Install hooks',
    );
    if (ok !== 'Install hooks') return;
    try {
      const file = installHooks(this.root);
      this.state.agents.hooksInstalled = true;
      this.fire();
      vscode.window.showInformationMessage(`Hooks installed in ${path.relative(this.root, file)}. New Claude Code sessions will stream live events.`);
    } catch (e) {
      vscode.window.showErrorMessage(`Could not install hooks: ${errMsg(e)}`);
    }
  }

  // ─────────────────────────────────────────── remote (git host + deploys)
  private gitProvider(): 'github' | 'gitlab' | 'none' {
    const p = this.cfg.git.provider;
    if (p !== 'auto') return p;
    if (!this.remote) return 'none';
    if (/github/i.test(this.remote.host)) return 'github';
    if (/gitlab/i.test(this.remote.host) || this.cfg.git.host.includes(this.remote.host)) return 'gitlab';
    return 'none';
  }

  private async refreshRemote() {
    if (this.remoteBusy || !this.root) {
      this.state.git.loading = false;
      return;
    }
    this.remoteBusy = true;
    try {
      if (!this.remote) this.remote = await getRemote(this.root);
      await Promise.all([this.refreshPRs(), this.refreshDeploys()]);
    } finally {
      this.remoteBusy = false;
      this.fire();
    }
  }

  private async refreshPRs() {
    const g = this.state.git;
    const provider = this.gitProvider();
    g.provider = provider;
    g.repo = this.remote?.path;
    g.repoUrl = this.remote?.webUrl;
    g.error = undefined;
    g.loading = false;
    if (provider === 'none' || !this.remote) {
      g.connected = false;
      g.needsAuth = false;
      g.prs = [];
      if (!this.remote) g.error = this.repo ? 'No git remote found (origin)' : 'Not a git repository';
      return;
    }
    try {
      if (provider === 'github') {
        const token = await githubToken(false);
        g.needsAuth = !token;
        g.connected = !!token;
        if (token) {
          // a fork's PRs live in its parent repository
          const repo = await githubParent(token, this.remote.path);
          if (repo !== this.remote.path) {
            g.repo = repo;
            g.repoUrl = `https://github.com/${repo}`;
          }
          g.prs = await githubPRs(token, repo);
          this.inbox.observePRs(g.prs, 'github');
        }
      } else {
        const token = await this.ctx.secrets.get(SECRET('gitlab'));
        g.needsAuth = !token;
        g.connected = !!token;
        g.repoUrl = `${this.cfg.git.host}/${this.remote.path}`;
        if (token) {
          g.prs = await gitlabMRs(this.cfg.git.host, token, this.remote.path);
          this.inbox.observePRs(g.prs, 'gitlab');
        }
      }
    } catch (e) {
      g.error = errMsg(e);
      this.log(`PRs: ${g.error}`);
    }
  }

  private effectiveDeploys(): DeployConfig[] {
    if (this.cfg.deploy.length) return this.cfg.deploy;
    const p = this.gitProvider();
    if (p === 'github') return [{ provider: 'github-actions', label: 'GitHub Actions' }];
    if (p === 'gitlab') return [{ provider: 'gitlab-ci', label: 'GitLab CI' }];
    return [];
  }

  /** netlify.toml / vercel.json / render.yaml in the repo, for a platform that isn't connected yet. */
  private detectDeploy(): MissionState['deploySuggest'] {
    if (!this.root) return undefined;
    const has = (f: string) => fs.existsSync(path.join(this.root!, f));
    const found = [
      { id: 'netlify', name: 'Netlify', file: ['netlify.toml', '.netlify'].find(has) },
      { id: 'vercel', name: 'Vercel', file: ['vercel.json', '.vercel'].find(has) },
      { id: 'render', name: 'Render', file: ['render.yaml'].find(has) },
    ].find((x) => x.file && !this.cfg.deploy.some((d) => d.provider === x.id));
    return found ? { id: found.id, name: found.name, file: found.file! } : undefined;
  }

  private async refreshDeploys() {
    this.state.deploySuggest = this.detectDeploy();
    this.state.deployAuth = Object.fromEntries(
      await Promise.all(Object.values(TOKEN_PROVIDERS).map(async (p) => [p.id, { saved: !!(await this.ctx.secrets.get(SECRET(p.id))), cli: !!p.cliToken?.() }] as const)),
    );
    const targets = this.effectiveDeploys();
    this.state.deploys = await Promise.all(
      targets.map(async (d, i): Promise<DeployTarget> => {
        const key = `${d.provider}:${d.project ?? '*'}:${i}`;
        const tp = TOKEN_PROVIDERS[d.provider];
        const t: DeployTarget = { key, provider: d.provider, label: d.label || tp?.name || d.provider, connected: false, deployments: [] };
        try {
          if (d.provider === 'github-actions') {
            t.consoleUrl = this.remote ? `${this.remote.webUrl}/actions` : undefined;
            const token = await githubToken(false);
            if (!token || !this.remote) throw new Error(token ? 'No GitHub remote' : 'Sign in to GitHub');
            t.connected = true;
            t.deployments = await githubActions(token, d.project || this.remote.path);
          } else if (d.provider === 'gitlab-ci') {
            const token = await this.ctx.secrets.get(SECRET('gitlab'));
            const proj = d.project || this.remote?.path;
            t.consoleUrl = proj ? `${this.cfg.git.host}/${proj}/-/pipelines` : undefined;
            if (!token || !proj) throw new Error(token ? 'No GitLab project' : 'Connect GitLab');
            t.connected = true;
            t.deployments = await gitlabPipelines(this.cfg.git.host, token, proj);
          } else if (tp) {
            t.consoleUrl = tp.consoleUrl;
            const token = await this.ctx.secrets.get(SECRET(tp.id));
            if (!token) throw new Error(`Connect ${tp.name}`);
            t.connected = true;
            t.deployments = await tp.deployments(token, d.project, d.team);
          } else {
            throw new Error(`Unknown provider "${d.provider}"`);
          }
        } catch (e) {
          t.error = errMsg(e);
        }
        return t;
      }),
    );
    this.state.deploysLoaded = true;
    await this.refreshServiceDeploys();
    this.inbox.observeDeploys(this.state.deploys);
  }

  private async connectGit() {
    const pick = await vscode.window.showQuickPick(
      [
        { label: '$(github) GitHub', description: 'Sign in with your VS Code GitHub account', id: 'github' },
        { label: '$(gitlab) GitLab', description: 'gitlab.com or self-hosted, personal access token (read_api)', id: 'gitlab' },
        { label: '$(circle-slash) None', description: 'Hide the PR widget data', id: 'none' },
      ],
      { title: 'Git provider for pull requests & CI' },
    );
    if (!pick) return;
    if (pick.id === 'github') {
      const token = await githubToken(true);
      if (!token) return;
    } else if (pick.id === 'gitlab') {
      const host = await vscode.window.showInputBox({ prompt: 'GitLab URL', value: this.cfg.git.host });
      if (!host) return;
      const token = await vscode.window.showInputBox({ prompt: 'GitLab personal access token (scope: read_api)', password: true, ignoreFocusOut: true });
      if (!token) return;
      try {
        const user = await gitlabValidate(host.replace(/\/+$/, ''), token);
        await this.ctx.secrets.store(SECRET('gitlab'), token);
        vscode.window.showInformationMessage(`GitLab connected as ${user}.`);
      } catch (e) {
        vscode.window.showErrorMessage(`GitLab token rejected: ${errMsg(e)}`);
        return;
      }
      if (this.root) patchConfigFile(this.root, (j) => (j.git = { ...(j.git || {}), provider: 'gitlab', host: host.replace(/\/+$/, '') }));
    }
    if (this.root && pick.id !== 'gitlab') patchConfigFile(this.root, (j) => (j.git = { ...(j.git || {}), provider: pick.id }));
    this.reloadConfig();
  }

  // ─────────────────────────────────────────── services
  /** Health checks / custom commands that are due; publishes state when something changed. */
  private async tickServices(force = false) {
    if (!this.root) return;
    this.svcMon ??= new ServiceMonitor(this.root, () => vscode.workspace.isTrusted, (id, kind, prev, r) => {
      const svc = this.cfg.services.find((c, i) => serviceId(c, i) === id);
      if (!svc || prev === undefined) return; // first result: nothing changed yet
      const what = kind === 'health' ? svc.health?.url : kind === 'db' ? `database (${svc.db?.env})` : svc.check?.command;
      if (r.state === 'down')
        this.inbox.push({ id: `svc:${id}:${kind}`, severity: 'error', source: 'deploy', title: `${svc.name} is down`, detail: `${r.note ?? 'check failed'} · ${what}`, actions: [
          ...(svc.health?.url ? [{ label: 'Open', kind: 'url' as const, value: svc.health.url }] : []),
          { label: 'Fix with agent', kind: 'fix' as const, prompt: `The service "${svc.name}" is failing its ${kind === 'health' ? 'health check' : kind === 'db' ? 'database connection check' : 'custom check'} (${what}): ${r.note ?? 'no detail'}. Find out why and fix it. Check recent deploys and logs first.`, primary: true },
        ] });
      else this.inbox.push({ id: `svc:${id}:${kind}:up`, severity: 'success', source: 'deploy', title: `${svc.name} recovered`, detail: `${r.ms ?? '?'} ms · ${what}`, actions: [] });
    });
    await this.svcMon.tick(this.cfg.services, force);
    this.publishServices();
  }

  private publishServices() {
    const list: ServiceState[] = this.cfg.services.map((c, i) => {
      const id = serviceId(c, i);
      return { id, index: i, name: c.name, config: c, ...this.svcMon?.get(id), deploy: this.svcDeploy.get(id) };
    });
    this.svcMon?.prune(list.map((x) => x.id));
    const proposed = list.length || !this.root ? undefined : detectServices(this.root);
    const dbEnvs = this.root ? dbCandidates(this.root) : [];
    const next = JSON.stringify([list, proposed, vscode.workspace.isTrusted, dbEnvs]);
    if (next === this.lastServices) return;
    this.lastServices = next;
    this.state.services = list;
    this.state.servicesProposed = proposed;
    this.state.trusted = vscode.workspace.isTrusted;
    this.state.dbEnvs = dbEnvs;
    this.fire();
  }
  private lastServices = '';

  /** "Ships with": the latest run of the service's workflow / platform deploy, and how far live is behind its branch. */
  private async refreshServiceDeploys() {
    if (!this.root) return;
    const out = new Map<string, NonNullable<ServiceState['deploy']>>();
    await Promise.all(
      this.cfg.services.map(async (c, i) => {
        const d = c.deploy;
        if (!d) return;
        const id = serviceId(c, i);
        const prev = this.svcDeploy.get(id);
        try {
          if (d.type === 'github-workflow') {
            const token = await githubToken(false);
            if (!token || !this.remote) throw new Error(token ? 'No GitHub remote' : 'Sign in to GitHub');
            const repo = await githubParent(token, this.remote.path).catch(() => this.remote!.path);
            const runs = await githubWorkflowRuns(token, repo, d.workflow ?? c.name, d.branch);
            const r = runs[0];
            if (!r) return out.set(id, { state: 'unknown', label: 'no runs yet' });
            const ok = runs.find((x: any) => x.conclusion === 'success');
            let behind: number | undefined;
            if (ok?.head_sha) {
              const branch = d.branch ?? r.head_branch ?? 'main';
              behind = await git(this.root!, 'rev-list', '--count', `${ok.head_sha}..origin/${branch}`).then((x) => Number(x.trim()), () => undefined);
            }
            const state: Health = r.status !== 'completed' ? 'running' : r.conclusion === 'success' ? 'ok' : r.conclusion === 'cancelled' || r.conclusion === 'skipped' ? 'idle' : 'fail';
            out.set(id, { state, label: r.status === 'completed' ? r.conclusion : r.status, at: r.created_at, url: r.html_url, sha: r.head_sha?.slice(0, 7), branch: r.head_branch, behind });
          } else if (d.type === 'gitlab-pipeline') {
            const token = await this.ctx.secrets.get(SECRET('gitlab'));
            if (!token || !this.remote) throw new Error('Connect GitLab');
            const p = (await gitlabPipelines(this.cfg.git.host, token, this.remote.path))[0];
            if (p) out.set(id, { state: p.status, label: p.statusText, at: p.createdAt, url: p.inspectUrl ?? p.url, sha: p.commit, branch: p.env });
          } else {
            const tp = TOKEN_PROVIDERS[d.type];
            const token = tp && (await this.ctx.secrets.get(SECRET(tp.id)));
            if (!tp || !token) throw new Error(`Connect ${tp?.name ?? d.type}`);
            const all = await tp.deployments(token, d.project, d.team);
            const p = all.find((x) => x.isProduction) ?? all[0];
            if (p) out.set(id, { state: p.status, label: p.statusText, at: p.createdAt, url: p.inspectUrl ?? p.url, sha: p.commit });
          }
        } catch (e) {
          out.set(id, { state: 'unknown', label: 'not connected', error: errMsg(e) });
        }
        const now = out.get(id);
        if (now && prev && prev.state !== 'fail' && now.state === 'fail' && now.at !== prev.at)
          this.inbox.push({ id: `svc:${id}:deploy:${now.at}`, severity: 'error', source: 'deploy', title: `Deploy failed: ${c.name}`, detail: `${d.workflow ?? d.type} · ${now.branch ?? ''} ${now.sha ?? ''}`, actions: [
            ...(now.url ? [{ label: 'Open log', kind: 'url' as const, value: now.url }] : []),
            { label: 'Fix with agent', kind: 'fix' as const, prompt: `The deploy of "${c.name}" failed (${d.workflow ?? d.type}, ${now.url ?? ''}). Read the log, find the cause and fix it.`, primary: true },
          ] });
      }),
    );
    this.svcDeploy = out;
    this.publishServices();
  }

  private async servicesMessage(m: Extract<WebviewMessage, { type: 'services' }>) {
    if (!this.root) return;
    if (m.op === 'save') {
      const clean = m.services
        .filter((x) => x.name?.trim())
        .map((x): ServiceConfig => {
          const o: ServiceConfig = { name: x.name.trim() };
          if (x.deploy?.type) o.deploy = Object.fromEntries(Object.entries(x.deploy).filter(([, v]) => v !== undefined && v !== '')) as ServiceConfig['deploy'];
          if (x.health?.url?.trim()) o.health = { url: x.health.url.trim(), ...(x.health.expect && x.health.expect !== 200 ? { expect: x.health.expect } : {}), ...(x.health.contains ? { contains: x.health.contains } : {}), ...(x.health.every && x.health.every !== 60 ? { every: x.health.every } : {}), ...(x.health.headers ? { headers: x.health.headers } : {}) };
          if (x.check?.command?.trim()) o.check = { command: x.check.command.trim(), ...(x.check.every && x.check.every !== 300 ? { every: x.check.every } : {}) };
          if (x.db?.env && /^[A-Za-z_][A-Za-z0-9_]*$/.test(x.db.env)) o.db = { env: x.db.env, ...(x.db.every && x.db.every !== 120 ? { every: x.db.every } : {}) };
          if (x.kind) o.kind = x.kind;
          if (x.links?.length) o.links = x.links.filter((l) => l.label && /^https?:\/\//.test(l.url));
          return o;
        });
      patchConfigFile(this.root, (j) => {
        j.services = clean;
      });
      this.reloadConfig();
      this.lastServices = '';
      await this.tickServices(true);
      void this.refreshServiceDeploys();
    } else if (m.op === 'check') {
      await this.tickServices(true);
      void this.refreshServiceDeploys();
    } else {
      this.lastServices = '';
      this.publishServices();
    }
  }

  /** Token verified in the connect popup, kept until the user picks a site (never sent back to the webview). */
  private pendingToken = new Map<string, string>();

  /** The dashboard's step-by-step "Connect Netlify / Vercel / Render" popup. */
  private async deployConnect(m: Extract<WebviewMessage, { type: 'deployConnect' }>) {
    const tp = TOKEN_PROVIDERS[m.provider];
    const out = { type: 'deployConnect', op: m.op, provider: m.provider } as Record<string, unknown>;
    if (!tp || !this.root) return { ...out, ok: false, error: this.root ? 'Unknown platform' : 'Open a folder first' };
    if (m.op === 'verify') {
      const token = (m.use === 'saved' ? await this.ctx.secrets.get(SECRET(tp.id)) : m.use === 'cli' ? tp.cliToken?.() : m.token?.trim()) || '';
      if (!token) return { ...out, ok: false, error: 'No token' };
      try {
        const scopes = tp.listScopes ? await tp.listScopes(token) : [];
        const projects = scopes.length > 1 ? [] : await tp.listProjects(token, scopes[0]?.id || undefined);
        this.pendingToken.set(tp.id, token);
        return { ...out, ok: true, scopes: scopes.length > 1 ? scopes : [], projects, repo: path.basename(this.root), remote: this.remote?.path };
      } catch (e) {
        const msg = errMsg(e);
        return { ...out, ok: false, error: /401|403|unauthor|forbidden/i.test(msg) ? `${tp.name} didn't accept this token. Check you copied the whole token.` : msg };
      }
    }
    const token = this.pendingToken.get(tp.id);
    if (!token) return { ...out, ok: false, error: 'Verify the token first' };
    if (m.op === 'projects') return { ...out, ok: true, projects: await tp.listProjects(token, m.scope || undefined), scope: m.scope };
    // save: keep the token in SecretStorage, the site in .mission-control.json
    await this.ctx.secrets.store(SECRET(tp.id), token);
    this.pendingToken.delete(tp.id);
    const entry: DeployConfig = { provider: tp.id as DeployConfig['provider'], label: m.project ? `${tp.name} · ${m.projectLabel ?? m.project}` : tp.name };
    if (m.project) entry.project = m.project;
    if (m.scope) entry.team = m.scope;
    patchConfigFile(this.root, (j) => {
      j.deploy = (Array.isArray(j.deploy) ? j.deploy : []).filter((d: any) => !(d.provider === entry.provider && (d.project ?? '') === (entry.project ?? '')));
      j.deploy.push(entry);
    });
    this.reloadConfig();
    void this.refreshDeploys().then(() => this.fire());
    return { ...out, ok: true, label: entry.label };
  }

  private async connectDeploy(preset?: string) {
    if (!this.root) {
      vscode.window.showWarningMessage('Open a folder first — deployment targets are saved per workspace in .mission-control.json.');
      return;
    }
    const items = [
      ...Object.values(TOKEN_PROVIDERS).map((p) => ({ label: p.name, description: 'API token', id: p.id as string })),
      { label: 'GitHub Actions', description: 'Uses your VS Code GitHub sign-in', id: 'github-actions' },
      { label: 'GitLab CI', description: 'Uses your GitLab token', id: 'gitlab-ci' },
    ];
    // a known platform (from the card's "Connect Netlify" button) skips the picker
    const pick = items.find((x) => x.id === preset) ?? (await vscode.window.showQuickPick(items, { title: 'Connect a deployment platform' }));
    if (!pick) return;
    const entry: DeployConfig = { provider: pick.id as DeployConfig['provider'], label: pick.label };
    const tp = TOKEN_PROVIDERS[pick.id];
    if (tp) {
      let token = await this.ctx.secrets.get(SECRET(tp.id));
      const cli = tp.cliToken?.();
      // fastest: a token we saved before, or the one the platform's CLI already has (no web page needed)
      const choices = [
        ...(token ? [{ label: '$(check) Use the saved token', id: 'saved' }] : []),
        ...(cli ? [{ label: `$(terminal) Use your ${tp.name} CLI login`, description: 'already signed in on this machine', id: 'cli' }] : []),
        { label: '$(key) Create / paste a token', description: `opens ${tp.name}'s token page`, id: 'new' },
      ];
      const how = choices.length === 1 ? choices[0] : await vscode.window.showQuickPick(choices, { title: `Connect ${tp.name}` });
      if (!how) return;
      if (how.id === 'cli') token = cli;
      else if (how.id === 'new') {
        const open = await vscode.window.showInformationMessage(
          `Mission Control needs a ${tp.name} personal access token to read your deploys.`,
          { modal: true, detail: tp.tokenSteps },
          'Open token page',
          'I already have one',
        );
        if (!open) return;
        if (open === 'Open token page') void vscode.env.openExternal(vscode.Uri.parse(tp.tokenUrl));
        token = await vscode.window.showInputBox({
          title: `Connect ${tp.name}`,
          prompt: `Paste your ${tp.name} personal access token. It is stored in VS Code's secure storage, never in a file.`,
          placeHolder: tp.tokenPrefix ? `${tp.tokenPrefix}…` : 'token',
          password: true,
          ignoreFocusOut: true,
          validateInput: (v) => {
            const t = v.trim();
            if (!t) return 'Paste the token';
            if (tp.tokenPrefix && !t.startsWith(tp.tokenPrefix)) return { message: `${tp.name} tokens start with ${tp.tokenPrefix}. Check you copied the token itself.`, severity: vscode.InputBoxValidationSeverity.Warning };
            return undefined;
          },
        });
        token = token?.trim();
        if (!token) return;
      }
      if (!token) return;
      try {
        let scope: string | undefined;
        if (tp.listScopes) {
          const scopes = await tp.listScopes(token);
          if (scopes.length > 1) {
            const s = await vscode.window.showQuickPick(scopes.map((x) => ({ label: x.label, description: x.detail, id: x.id })), { title: `${tp.name}: account / team` });
            if (!s) return;
            scope = s.id || undefined;
          }
        }
        const projects = await tp.listProjects(token, scope);
        await this.ctx.secrets.store(SECRET(tp.id), token);
        const proj = await vscode.window.showQuickPick(
          [{ label: '$(list-flat) All projects', id: '', description: `${projects.length} available` }, ...projects.map((p) => ({ label: p.label, description: p.detail, id: p.id }))],
          { title: `${tp.name}: which project does this repo deploy to?`, matchOnDescription: true },
        );
        if (!proj) return;
        if (proj.id) {
          entry.project = proj.id;
          entry.label = `${tp.name} · ${proj.label}`;
        }
        if (scope) entry.team = scope;
      } catch (e) {
        vscode.window.showErrorMessage(`${tp.name}: ${errMsg(e)}`);
        return;
      }
    } else if (pick.id === 'github-actions') {
      if (!(await githubToken(true))) return;
    } else if (pick.id === 'gitlab-ci' && !(await this.ctx.secrets.get(SECRET('gitlab')))) {
      await this.connectGit();
    }
    patchConfigFile(this.root, (j) => {
      j.deploy = Array.isArray(j.deploy) ? j.deploy : [];
      j.deploy.push(entry);
    });
    vscode.window.showInformationMessage(`${entry.label} added to Mission Control.`);
    this.reloadConfig();
  }

  private async removeDeploy() {
    if (!this.root) return;
    const list: DeployConfig[] = readConfigFile(this.root)?.deploy ?? [];
    if (!list.length) {
      vscode.window.showInformationMessage('No deployment targets in .mission-control.json.');
      return;
    }
    const pick = await vscode.window.showQuickPick(list.map((d, i) => ({ label: d.label || d.provider, description: d.project, i })), { title: 'Remove deployment target' });
    if (!pick) return;
    patchConfigFile(this.root, (j) => j.deploy.splice(pick.i, 1));
    this.reloadConfig();
  }

  private async disconnect() {
    const ids = ['gitlab', ...Object.keys(TOKEN_PROVIDERS)];
    const have: string[] = [];
    for (const id of ids) if (await this.ctx.secrets.get(SECRET(id))) have.push(id);
    if (!have.length) {
      vscode.window.showInformationMessage('No stored tokens. (GitHub uses your VS Code account — sign out from the Accounts menu.)');
      return;
    }
    const pick = await vscode.window.showQuickPick(have, { title: 'Forget which token?' });
    if (!pick) return;
    await this.ctx.secrets.delete(SECRET(pick));
    vscode.window.showInformationMessage(`${pick} token removed.`);
    void this.refreshRemote();
  }

  private async openConfig() {
    if (!this.root) return;
    const file = path.join(this.root, CONFIG_FILE);
    if (!fs.existsSync(file)) {
      patchConfigFile(this.root, (j) => {
        j.git = { provider: this.cfg.git.provider, host: this.cfg.git.host };
        j.deploy = this.cfg.deploy;
        j.layout = this.cfg.layout;
      });
    }
    await vscode.window.showTextDocument(vscode.Uri.file(file));
  }

  // ─────────────────────────────────────────── architecture
  private async rebuildArch() {
    if (!this.root || this.state.arch.building) return;
    this.state.arch.building = true;
    this.fire();
    try {
      this.graph = await buildArchitecture(this.root);
      this.state.arch = { nodes: this.graph.nodes, edges: this.graph.edges, dirs: this.graph.dirs, building: false, builtAt: new Date().toISOString(), fileCount: this.graph.fileCount };
      this.indexFiles(this.graph.files);
      void this.refreshMetrics(this.graph.files);
      this.inbox.observeArch(this.graph.nodes);
      this.applyArchHeat();
    } catch (e) {
      this.log(`Architecture: ${errMsg(e)}`);
      this.state.arch.building = false;
    }
    this.fire();
  }

  private scheduleArchRebuild() {
    if (this.archTimer) clearTimeout(this.archTimer);
    this.archTimer = setTimeout(() => this.rebuildArch(), 20000);
  }

  private scheduleArchHeat() {
    /* heat is applied in mergeFiles */
  }

  private applyArchHeat() {
    if (!this.graph) return;
    const heat = new Map<string, number>();
    const agent = new Set<string>();
    const cutoff = Date.now() - 30 * 60_000;
    for (const f of this.state.files) {
      const m = this.graph.moduleOf(f.path);
      if (f.lastTouched && Date.parse(f.lastTouched) > cutoff) heat.set(m, (heat.get(m) ?? 0) + Math.max(1, f.events));
      else if (f.status !== 'W') heat.set(m, (heat.get(m) ?? 0) + 0.25);
      if (f.byAgent) agent.add(m);
    }
    for (const n of this.state.arch.nodes) {
      n.hot = Math.round((heat.get(n.id) ?? 0) * 10) / 10;
      n.agent = agent.has(n.id);
    }
  }

  // ─────────────────────────────────────────── agent mode
  /**
   * Agent Mode layout:
   *   ┌──────────────────┬────────────────┐
   *   │                  │  Claude Code   │  2/3
   *   │  Mission Control ├────────────────┤
   *   │                  │  Terminal      │  1/3
   *   └──────────────────┴────────────────┘
   */
  private async toggleAgentMode() {
    const on = !this.state.agentMode;
    const conf = vscode.workspace.getConfiguration();
    const target = this.root ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    const keys: [string, unknown][] = [
      ['editor.minimap.enabled', false],
      ['breadcrumbs.enabled', false],
      ['workbench.startupEditor', 'none'],
    ];
    if (vscode.workspace.getConfiguration('agent36').get('agentMode.applyTheme', false)) keys.push(['workbench.colorTheme', THEMES.find((t) => t.id === this.state.theme)?.vscodeTheme ?? 'Agent36 Neon']);
    const run = (cmd: string, ...args: unknown[]) => vscode.commands.executeCommand(cmd, ...args).then(undefined, (e) => this.log(`${cmd}: ${errMsg(e)}`));
    try {
      if (on) {
        const saved: Record<string, unknown> = {};
        for (const [k, v] of keys) {
          const insp = conf.inspect(k);
          saved[k] = target === vscode.ConfigurationTarget.Workspace ? insp?.workspaceValue : insp?.globalValue;
          await conf.update(k, v, target);
        }
        await this.ctx.workspaceState.update('agent36.savedSettings', saved);
        await this.ctx.globalState.update('agent36.triedAgentMode', true);
        this.state.triedAgentMode = true;
        await run('workbench.action.closeSidebar');
        await run('workbench.action.closePanel');
        await run('workbench.action.closeAuxiliaryBar');
        await this.applyAgentLayout();
      } else {
        const saved = this.ctx.workspaceState.get<Record<string, unknown>>('agent36.savedSettings', {});
        for (const [k] of keys) await conf.update(k, saved[k], target);
        await run('workbench.action.joinAllGroups');
        await run('workbench.view.explorer');
      }
    } catch (e) {
      vscode.window.showErrorMessage(`Agent Mode: ${errMsg(e)}`);
    }
    this.state.agentMode = on;
    await this.ctx.workspaceState.update('agent36.agentMode', on);
    this.fire();
  }

  private async applyAgentLayout() {
    const run = (cmd: string, ...args: unknown[]) => vscode.commands.executeCommand(cmd, ...args).then(undefined, (e) => this.log(`${cmd}: ${errMsg(e)}`));
    // columns: [dashboard | [agent (2/3) / terminal (1/3)]]
    await run('vscode.setEditorLayout', { orientation: 0, groups: [{ size: 0.55 }, { size: 0.45, groups: [{ size: 0.67 }, { size: 0.33 }] }] });
    this.openDashboard(false, vscode.ViewColumn.One);
    const groupTwoBusy = vscode.window.tabGroups.all.some((g) => g.viewColumn === vscode.ViewColumn.Two && g.tabs.length > 0);
    if (this.state.claudeInstalled) {
      const isClaude = (t: vscode.Tab) => String((t.input as any)?.viewType ?? '').includes('claudeVSCodePanel');
      const anyClaudeTab = vscode.window.tabGroups.all.some((g) => g.tabs.some(isClaude));
      if (!anyClaudeTab) {
        // never spawn a new (empty) session if this project already has one: reopen the most recent
        const latest = this.state.agents.sessions.find((x) => x.alive) ?? this.state.agents.sessions.find((x) => x.status !== 'done');
        await run('claude-vscode.editor.open', latest?.id, undefined, vscode.ViewColumn.Two);
      }
    } else if (!groupTwoBusy && this.root && (await run_('claude', ['--version'], this.root).then(() => true, () => false))) {
      // no extension, but the CLI is installed: run it in the agent slot
      const t = vscode.window.createTerminal({ name: 'claude · agent', cwd: this.root, iconPath: new vscode.ThemeIcon('hubot'), location: { viewColumn: vscode.ViewColumn.Two } });
      t.sendText('claude');
    }
    const hasTerm = vscode.window.tabGroups.all.some((g) => g.viewColumn === vscode.ViewColumn.Three && g.tabs.some((t) => t.input instanceof vscode.TabInputTerminal));
    if (!hasTerm) {
      vscode.window.createTerminal({ name: 'agent shell', cwd: this.root, iconPath: new vscode.ThemeIcon('terminal'), location: { viewColumn: vscode.ViewColumn.Three, preserveFocus: true } });
    }
  }

  // ─────────────────────────────────────────── launching & reviewing
  /** Start an agent on a task: Claude tab (default), CLI terminal, or isolated worktree. */
  private async launchAgent(prompt: string, mode: 'tab' | 'terminal' | 'worktree' = 'tab') {
    prompt = prompt.trim();
    if (mode === 'tab' && this.state.claudeInstalled) {
      try {
        await this.openClaudeSession(undefined, prompt || undefined);
        if (prompt) void vscode.env.clipboard.writeText(prompt);
        return;
      } catch (e) {
        this.log(`Claude tab launch failed, falling back to terminal: ${errMsg(e)}`);
      }
    }
    if (mode === 'worktree') {
      await this.launchWorktreeAgent('claude', prompt);
      return;
    }
    this.startTerminalAgent('claude', prompt, this.root);
  }

  private startTerminalAgent(cmd: string, task: string, cwd?: string, name?: string) {
    const bin = cmd.split(' ')[0];
    const n = vscode.window.terminals.filter((t) => t.name.startsWith(`${bin} ·`)).length + 1;
    const term = vscode.window.createTerminal({
      name: name ?? `${bin} · agent ${n}`,
      cwd,
      iconPath: new vscode.ThemeIcon('hubot'),
      color: new vscode.ThemeColor('terminal.ansiCyan'),
      ...(this.state.agentMode ? { location: { viewColumn: vscode.ViewColumn.Three } } : {}),
    });
    term.show();
    term.sendText(task ? `${cmd} ${this.quote(task)}` : cmd);
  }

  /** Zed-style multibuffer review of everything an agent touched. */
  private async reviewFiles(files: string[], title: string) {
    if (!this.root || !files.length) return;
    const changed = new Map(this.gitFiles.map((f) => [f.path, f]));
    const resources: [vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined][] = [];
    for (const rel of [...new Set(files)]) {
      const abs = path.resolve(this.root, rel);
      if (!isInside(this.root, abs)) continue;
      const uri = vscode.Uri.file(abs);
      const st = changed.get(rel)?.status;
      const exists = fs.existsSync(abs);
      const head = uri.with({ scheme: 'git', query: JSON.stringify({ path: abs, ref: 'HEAD' }) });
      if (st === '?' || st === 'A') resources.push([uri, undefined, uri]);
      else if (st === 'D' || !exists) resources.push([uri, head, undefined]);
      else if (st) resources.push([uri, head, uri]);
    }
    if (!resources.length) {
      // already committed (or not a repo) — just open the files
      for (const rel of files.slice(0, 8)) {
        const abs = path.resolve(this.root, rel);
        if (isInside(this.root, abs) && fs.existsSync(abs)) await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(abs), { preview: false, viewColumn: vscode.ViewColumn.Beside });
      }
      return;
    }
    try {
      await vscode.commands.executeCommand('vscode.changes', `Review · ${title}`, resources);
    } catch {
      const [first] = resources;
      if (first[1] && first[2]) await vscode.commands.executeCommand('vscode.diff', first[1], first[2], `Review · ${path.basename(first[0].fsPath)}`);
    }
  }

  private async runInboxAction(id: string, index: number) {
    const item = this.inbox.items.find((i) => i.id === id);
    const a = item?.actions[index];
    if (!item || !a) return;
    this.inbox.op('read', id);
    await this.execAction(a);
    this.fire();
  }

  private async execAction(a: InboxAction) {
    switch (a.kind) {
      case 'url':
        if (a.value && /^https:\/\//.test(a.value)) await vscode.env.openExternal(vscode.Uri.parse(a.value));
        return;
      case 'fix':
        await this.launchAgent(a.prompt ?? '', vscode.workspace.getConfiguration('agent36').get('fixWith', 'tab'));
        return;
      case 'review':
        await this.reviewFiles(a.files ?? [], a.value ?? 'agent changes');
        return;
      case 'reveal':
        this.onMessage({ type: 'reveal', path: a.value ?? '(root)' });
        return;
      case 'command':
        // notifications saved by older versions still name Claude's command: open beside the dashboard
        if (a.value === 'claude-vscode.editor.open') return this.openClaudeSession(a.args?.[0] as string | undefined);
        if (a.value && (a.value.startsWith('agent36.') || a.value.startsWith('claude-vscode.') || allowedCommands(this.state.agents.tools).has(a.value)))
          await vscode.commands.executeCommand(a.value, ...(a.args ?? [])).then(undefined, (e) => this.log(errMsg(e)));
        return;
    }
  }

  private toast(item: InboxItem) {
    const mode = vscode.workspace.getConfiguration('agent36').get<'important' | 'all' | 'off'>('notifications.toasts', 'important');
    if (mode === 'off' || Date.now() < this.state.snoozedUntil || this.state.breakTime) return;
    if (mode === 'important' && item.severity !== 'error' && !(item.source === 'agent' && item.severity === 'warn')) return;
    const show = item.severity === 'error' ? vscode.window.showErrorMessage : item.severity === 'warn' ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    const actions = item.actions.slice(0, 2);
    void show(`${item.title}${item.detail ? ` — ${item.detail}` : ''}`, ...actions.map((a) => a.label)).then((picked) => {
      const i = actions.findIndex((a) => a.label === picked);
      if (i >= 0) void this.runInboxAction(item.id, i);
    });
  }

  /** Status-bar menu: every action one click away. */
  private async quickMenu() {
    const s = this.state;
    const unread = this.inbox.unread;
    const snoozed = Date.now() < s.snoozedUntil;
    const items: (vscode.QuickPickItem & { cmd?: string })[] = [
      { label: '$(dashboard) Open Mission Control', description: 'Ctrl+Alt+M', cmd: 'agent36.openDashboard' },
      { label: `$(bell) Notifications`, description: unread ? `${unread} unread` : 'all read', cmd: 'agent36.openNotifications' },
      { label: '$(sparkle) Ask an agent…', description: 'Ctrl+Alt+K', cmd: 'agent36.focusCommandBar' },
      { label: '$(rocket) Launch an agent…', description: 'tab · terminal · worktree', cmd: 'agent36.newAgent' },
      { label: s.agentMode ? '$(layout) Exit Agent Mode' : '$(layout) Enter Agent Mode', description: 'Ctrl+Alt+A', cmd: 'agent36.toggleAgentMode' },
      { label: '', kind: vscode.QuickPickItemKind.Separator },
      { label: s.breakTime ? '$(coffee) End break' : '$(coffee) Take a break…', description: s.breakTime ? 'back to work' : 'agents keep working', cmd: s.breakTime ? 'agent36.endBreak' : 'agent36.takeBreak' },
      s.work
        ? { label: '$(debug-stop) Stop work session', description: `${this.workSummary(s.work)} · ${s.breakEvery ? `next break in ${this.state.nextBreakIn} min` : 'no automatic breaks'}`, cmd: 'agent36.stopWork' }
        : { label: '$(play) Start work session', description: s.breakEvery ? `a ${vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5)}-min break every ${s.breakEvery} min, automatically` : 'timer only: set a break interval first', cmd: 'agent36.startWork' },
      { label: '$(symbol-color) Select theme…', description: s.theme, cmd: 'agent36.selectTheme' },
      { label: snoozed ? '$(bell) Resume notifications' : '$(bell-slash) Snooze notifications…', cmd: 'agent36.snooze' },
      { label: '$(refresh) Refresh everything', cmd: 'agent36.refresh' },
      { label: '$(book) Get started walkthrough', cmd: 'agent36.openWalkthrough' },
    ];
    const pick = await vscode.window.showQuickPick(items, { title: `Mission Control — ${s.workspace}`, placeHolder: 'What do you want to do?' });
    if (pick?.cmd) await vscode.commands.executeCommand(pick.cmd);
  }

  // ─────────────────────────────────────────── themes & snooze
  private async selectTheme() {
    const current = vscode.workspace.getConfiguration('agent36').get<string>('theme', 'auto');
    const pick = await vscode.window.showQuickPick(
      [
        { label: '$(sync) Auto', description: 'Follow your VS Code theme (light → Daylight, dark → Neon)', id: 'auto' },
        { label: '$(color-mode) Match VS Code', description: 'Use your current color theme, fonts and icons (default)', id: NATIVE },
        ...THEMES.map((t) => ({ label: `$(symbol-color) ${t.name}`, description: t.description, id: t.id })),
      ].map((x) => ({ ...x, picked: x.id === current, detail: x.id === current ? 'current' : undefined })),
      { title: 'Mission Control theme', placeHolder: 'Pick a look — the matching VS Code color theme can be applied too' },
    );
    if (pick) await this.applyTheme(pick.id, true);
  }

  private async applyTheme(id: string, askEditor: boolean) {
    await vscode.workspace.getConfiguration('agent36').update('theme', id, vscode.ConfigurationTarget.Global);
    this.state.theme = resolveTheme();
    this.fire();
    const t = THEMES.find((x) => x.id === id);
    if (!t) return;
    const apply = askEditor
      ? await vscode.window.showInformationMessage(`Also switch VS Code to the "${t.vscodeTheme}" color theme?`, 'Apply', 'Dashboard only')
      : undefined;
    if (apply === 'Apply') await vscode.workspace.getConfiguration().update('workbench.colorTheme', t.vscodeTheme, vscode.ConfigurationTarget.Global);
  }

  private async snoozeNotifications() {
    const pick = await vscode.window.showQuickPick(
      [
        { label: '30 minutes', m: 30 },
        { label: '1 hour', m: 60 },
        { label: '4 hours', m: 240 },
        { label: 'Until tomorrow', m: Math.ceil((new Date().setHours(24, 0, 0, 0) - Date.now()) / 60000) + 8 * 60 },
        { label: 'Resume notifications', m: 0 },
      ],
      { title: 'Snooze pop-up notifications (the inbox keeps collecting)' },
    );
    if (pick) await this.setSnooze(pick.m);
  }

  private async setSnooze(minutes: number) {
    this.state.snoozedUntil = minutes > 0 ? Date.now() + minutes * 60_000 : 0;
    await this.ctx.workspaceState.update('agent36.snoozedUntil', this.state.snoozedUntil);
    this.fire();
  }

  // ─────────────────────────────────────────── files tree (lazy, per folder)
  /** Line counts (→ line health), then git churn (→ hotspots); both run in the background. */
  private async refreshMetrics(files: string[]) {
    if (!this.root) return;
    this.metrics ??= new FileMetrics(this.root);
    const m = this.metrics;
    if (await m.countLines(files, !this.dirLines.size)) {
      const totals = new Map<string, number>();
      for (const f of files) {
        const n = m.linesOf(f);
        if (n === undefined) continue;
        const parts = f.split('/');
        for (let i = 0; i < parts.length; i++) {
          const d = parts.slice(0, i).join('/');
          totals.set(d, (totals.get(d) ?? 0) + n);
        }
      }
      this.dirLines = totals;
      this.state.arch.linesAt = m.version;
      this.fire();
    }
  }

  private async sampleSystem() {
    const s = await this.sys.sample();
    // label agent processes with their session name when we know the pid
    const byPid = new Map(this.state.agents.sessions.filter((x) => x.pid).map((x) => [x.pid!, x.title]));
    for (const p of s.procs) p.session = byPid.get(p.pid);
    const prev = this.state.system;
    this.state.system = s;
    const same = prev && Math.abs(prev.cpu - s.cpu) < 3 && Math.abs(prev.memPct - s.memPct) < 1 && prev.procs.map((p) => `${p.pid}:${Math.round(p.memMB / 20)}`).join() === s.procs.map((p) => `${p.pid}:${Math.round(p.memMB / 20)}`).join();
    if (!same) this.fire();
  }

  private indexFiles(files: string[]) {
    const idx = new Map<string, { dirs: Map<string, number>; files: string[] }>();
    const node = (p: string) => {
      let n = idx.get(p);
      if (!n) idx.set(p, (n = { dirs: new Map(), files: [] }));
      return n;
    };
    for (const f of files) {
      const parts = f.split('/');
      const name = parts.pop()!;
      node(parts.join('/')).files.push(name);
      for (let i = 0; i < parts.length; i++) {
        const parent = node(parts.slice(0, i).join('/'));
        parent.dirs.set(parts[i], (parent.dirs.get(parts[i]) ?? 0) + 1);
      }
    }
    this.fileIndex = idx;
  }

  private listDir(dir: string, q?: string): DirListing {
    const key = dirKey(this.state.arch);
    if (q !== undefined) {
      const needle = q.trim().toLowerCase();
      const matches: string[] = [];
      let total = 0;
      for (const f of this.graph?.files ?? []) {
        if (!f.toLowerCase().includes(needle)) continue;
        total++;
        if (matches.length < 400) matches.push(f);
      }
      return { type: 'dir', key, q, matches, total };
    }
    const n = this.fileIndex.get(dir);
    const FILES = 400;
    const dirs = [...(n?.dirs ?? new Map<string, number>())].sort((a, b) => a[0].localeCompare(b[0]));
    const files = [...(n?.files ?? [])].sort((a, b) => a.localeCompare(b));
    const shown = files.slice(0, FILES);
    const lines = (p: string) => this.metrics?.linesOf(p) ?? -1;
    return {
      type: 'dir',
      key,
      path: dir,
      dirs,
      dirLines: dirs.map(([n]) => this.dirLines.get(dir ? `${dir}/${n}` : n) ?? -1),
      files: shown,
      fileLines: shown.map((f) => lines(dir ? `${dir}/${f}` : f)),
      more: Math.max(0, files.length - FILES),
    };
  }

  // ─────────────────────────────────────────── breaks
  private async takeBreak(minutes?: number, fx?: string, auto = false) {
    const cfg = vscode.workspace.getConfiguration('agent36');
    if (this.state.breakTime) return this.endBreak(false);
    if (minutes === undefined) {
      const def = cfg.get<number>('break.minutes', 5);
      const opts = [...new Set([def, 5, 10, 15, 25])].map((m) => ({ label: `$(coffee) ${m} minutes`, description: m === def ? 'default' : undefined, m }));
      const pick = await vscode.window.showQuickPick([...opts, { label: '$(edit) Custom…', m: -1 }], { title: 'Take a break — your agents keep working', placeHolder: 'How long?' });
      if (!pick) return;
      minutes = pick.m;
      if (minutes < 0) {
        const v = await vscode.window.showInputBox({ title: 'Break length', prompt: 'Minutes (1–240)', value: String(def), validateInput: (x) => (/^\d+$/.test(x) && +x >= 1 && +x <= 240 ? undefined : 'Enter 1–240') });
        if (!v) return;
        minutes = Number(v);
      }
    }
    minutes = Math.max(1, Math.min(240, Math.round(minutes)));
    const FX: BreakFx[] = ['blackhole', 'shatter', 'warp'];
    const want = fx ?? cfg.get<string>('break.animation', 'random');
    const chosen = (FX as string[]).includes(want) ? (want as BreakFx) : FX[Math.floor(Math.random() * FX.length)];
    const now = Date.now();
    this.beginBreak({ startedAt: now, until: now + minutes * 60_000, minutes, fx: chosen, auto: auto || undefined }, true);
  }

  private beginBreak(b: BreakState, fresh: boolean) {
    this.state.breakTime = b;
    void this.ctx.workspaceState.update('agent36.break', b);
    if (this.workTimer) clearTimeout(this.workTimer); // the next one is armed when this break ends
    this.armBreakTimer();
    if (this.breakTick) clearInterval(this.breakTick);
    this.breakTick = setInterval(() => this.updateBreakItem(), 1000);
    this.updateBreakItem();
    if (fresh) {
      this.openDashboard(false);
      // hide the other editor groups so the break owns the screen; restored when it ends
      if (vscode.window.tabGroups.all.length > 1)
        setTimeout(() => {
          void vscode.commands.executeCommand('workbench.action.toggleMaximizeEditorGroup').then(
            () => (this.breakMaximized = true),
            () => undefined,
          );
        }, 250);
    }
    this.fire();
  }

  private armBreakTimer() {
    if (this.breakTimer) clearTimeout(this.breakTimer);
    const b = this.state.breakTime;
    if (b) this.breakTimer = setTimeout(() => this.endBreak(true), Math.max(0, b.until - Date.now()));
  }

  private extendBreak(minutes: number) {
    const b = this.state.breakTime;
    if (!b) return;
    b.until += minutes * 60_000;
    b.minutes += minutes;
    this.state.breakTime = { ...b };
    void this.ctx.workspaceState.update('agent36.break', this.state.breakTime);
    this.armBreakTimer();
    this.updateBreakItem();
    this.fire();
  }

  private endBreak(timeUp: boolean) {
    const b = this.state.breakTime;
    if (!b) return;
    this.state.breakTime = undefined;
    void this.ctx.workspaceState.update('agent36.break', undefined);
    if (this.breakTimer) clearTimeout(this.breakTimer);
    if (this.breakTick) clearInterval(this.breakTick);
    this.breakTimer = this.breakTick = undefined;
    if (this.breakMaximized) {
      this.breakMaximized = false;
      void vscode.commands.executeCommand('workbench.action.toggleMaximizeEditorGroup').then(undefined, () => undefined);
    }
    const now = Date.now();
    this.focusSince = now;
    this.reminding = false;
    const w = this.state.work;
    if (w) {
      // the break counts for the session; a new stretch of focus starts now
      this.state.work = { ...w, since: now, breakMs: w.breakMs + Math.max(0, now - b.startedAt), breaks: w.breaks + 1 };
      void this.ctx.workspaceState.update('agent36.work', this.state.work);
      this.armWorkTimer();
    }
    this.updateBreakItem();
    this.fire();
    if (timeUp) {
      const missed = this.state.inbox.filter((i) => Date.parse(i.ts) >= b.startedAt).length;
      const waiting = this.state.agents.sessions.filter((x) => x.status === 'waiting').length;
      const every = this.breakEvery();
      const bits = [missed ? `${missed} new notification${missed > 1 ? 's' : ''}` : 'nothing new', waiting ? `${waiting} agent${waiting > 1 ? 's' : ''} need you` : '', w && every ? `next break in ${every} min` : ''].filter(Boolean);
      void vscode.window.showInformationMessage(`☕ Break's over — ${bits.join(' · ')}.`, 'Open Mission Control').then((p) => p && this.openDashboard());
    }
  }

  // ─────────────────────────────────────────── work sessions
  /** Start the clock: from now on a break starts by itself every `break.remindEvery` minutes of focus. */
  private startWork() {
    if (this.state.work) return;
    const now = Date.now();
    this.resumeWork({ startedAt: now, since: now, breakMs: 0, breaks: 0 });
    this.reminding = false;
    this.fire();
    const every = this.breakEvery();
    const len = vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5);
    if (every) vscode.window.setStatusBarMessage(`$(play) Work session started — a ${len}-minute break every ${every} minutes, automatically.`, 6000);
    else
      void vscode.window
        .showWarningMessage('Work session started, but automatic breaks are off (break interval is 0). The timer still runs.', 'Set interval')
        .then((p) => p && vscode.commands.executeCommand('workbench.action.openSettings', 'agent36.break.remindEvery'));
    this.log(`work session started (break every ${every} min)`);
  }

  /** Adopt a session (new or restored): the focus clock follows it and the auto-break timer is armed. */
  private resumeWork(w: WorkSession) {
    this.state.work = w;
    this.focusSince = w.since;
    void this.ctx.workspaceState.update('agent36.work', w);
    this.armWorkTimer();
    if (this.workTick) clearInterval(this.workTick);
    this.workTick = setInterval(() => this.updateBreakItem(), 1000);
    this.updateBreakItem();
  }

  private stopWork() {
    const w = this.state.work;
    if (!w) return;
    const summary = this.workSummary(w);
    this.state.work = undefined;
    void this.ctx.workspaceState.update('agent36.work', undefined);
    if (this.workTimer) clearTimeout(this.workTimer);
    if (this.workTick) clearInterval(this.workTick);
    this.workTimer = this.workTick = undefined;
    this.focusSince = Date.now(); // an ongoing break keeps running; reminders start a fresh count afterwards
    this.updateBreakItem();
    this.fire();
    this.log(`work session stopped: ${summary}`);
    vscode.window.setStatusBarMessage(`$(check) Work session: ${summary}.`, 6000);
  }

  /** "1h 05m worked · 2 breaks" */
  private workSummary(w: WorkSession) {
    const onBreak = this.state.breakTime ? Date.now() - this.state.breakTime.startedAt : 0;
    const ms = Math.max(0, Date.now() - w.startedAt - w.breakMs - onBreak);
    const m = Math.round(ms / 60_000);
    const worked = m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
    return `${worked} worked · ${w.breaks} break${w.breaks === 1 ? '' : 's'}`;
  }

  /** Exact moment of the next automatic break; a no-op outside a work session, while on a break or with the interval off. */
  private armWorkTimer() {
    if (this.workTimer) clearTimeout(this.workTimer);
    this.workTimer = undefined;
    const w = this.state.work;
    const every = this.breakEvery();
    if (!w || !every || this.state.breakTime) return;
    this.workTimer = setTimeout(() => this.autoBreak(), Math.max(0, w.since + every * 60_000 - Date.now()));
  }

  private autoBreak() {
    if (!this.state.work || this.state.breakTime) return;
    const len = vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5);
    this.log(`automatic break: ${this.breakEvery()} min of focus`);
    void this.takeBreak(len, undefined, true);
  }

  /**
   * Open a file in a real VS Code editor where it is visible next to the dashboard:
   * already visible → focus it; Agent Mode → a group below the dashboard (Claude and the terminal stay);
   * otherwise → beside the dashboard.
   */
  private fileGroup?: vscode.ViewColumn;
  private async openFileSmart(abs: string) {
    const uri = vscode.Uri.file(abs);
    const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.fsPath === uri.fsPath);
    if (visible) {
      await vscode.window.showTextDocument(visible.document, { viewColumn: visible.viewColumn, preview: true });
      return;
    }
    const dashCol = DashboardPanel.current?.panel.viewColumn;
    if (this.state.agentMode && dashCol) {
      if (this.fileGroup && this.fileGroup !== dashCol && vscode.window.tabGroups.all.some((g) => g.viewColumn === this.fileGroup)) {
        await vscode.window.showTextDocument(uri, { viewColumn: this.fileGroup, preview: true });
        return;
      }
      await vscode.window.showTextDocument(uri, { viewColumn: dashCol, preview: true });
      await vscode.commands.executeCommand('workbench.action.moveEditorToBelowGroup');
      this.fileGroup = vscode.window.tabGroups.activeTabGroup.viewColumn;
      return;
    }
    await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.Beside, preview: true });
  }

  /**
   * Open a Claude Code session (an id) or a new one, never in the dashboard's editor group:
   * Agent Mode → Claude's slot (column 2); otherwise beside the dashboard.
   */
  private async openClaudeSession(id?: string, prompt?: string) {
    const dashCol = DashboardPanel.current?.panel.viewColumn;
    let col: vscode.ViewColumn = this.state.agentMode ? vscode.ViewColumn.Two : vscode.ViewColumn.Beside;
    if (!this.state.agentMode && dashCol) {
      // prefer an existing group next to the dashboard, so repeated opens don't keep splitting
      const other = vscode.window.tabGroups.all.find((g) => g.viewColumn !== dashCol);
      if (other) col = other.viewColumn;
    }
    try {
      await vscode.commands.executeCommand('claude-vscode.editor.open', id, prompt, col);
    } catch (e) {
      vscode.window.showErrorMessage(`Claude Code: ${errMsg(e)}`);
      return;
    }
    // A session that already had a tab is revealed where that tab lives, which can be the dashboard's
    // own group (tabs opened before this fix, or by Claude itself). Move it out and show the dashboard again.
    if (!dashCol) return;
    const isClaude = (t?: vscode.Tab) => String((t?.input as any)?.viewType ?? '').includes('claudeVSCodePanel');
    const dashGroup = vscode.window.tabGroups.all.find((g) => g.viewColumn === dashCol);
    if (dashGroup && isClaude(dashGroup.activeTab)) {
      const hasOther = vscode.window.tabGroups.all.some((g) => g.viewColumn !== dashCol);
      await vscode.commands.executeCommand(hasOther ? 'workbench.action.moveEditorToNextGroup' : 'workbench.action.moveEditorToRightGroup').then(undefined, () => undefined);
      DashboardPanel.current?.panel.reveal(dashCol, true);
    }
  }

  private breakEvery() {
    return Math.max(0, vscode.workspace.getConfiguration('agent36').get<number>('break.remindEvery', 50));
  }

  private checkBreakReminder() {
    const every = this.breakEvery();
    if (!every || this.state.breakTime || this.reminding) return;
    if (Date.now() - this.focusSince < every * 60_000) return;
    if (this.state.work) return this.autoBreak(); // safety net: the exact timer normally fires first
    this.reminding = true;
    const def = vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5);
    void vscode.window
      .showInformationMessage(`☕ ${every} minutes of supervising agents. Take a ${def}-minute break? They'll keep working.`, 'Take a break', 'In 10 min', 'Skip')
      .then((p) => {
        this.reminding = false;
        if (p === 'Take a break') void this.takeBreak(def);
        else if (p === 'In 10 min') this.focusSince = Date.now() - (every - 10) * 60_000;
        else this.focusSince = Date.now();
        this.updateBreakItem();
      });
  }

  private updateBreakItem() {
    const b = this.state.breakTime;
    const every = this.breakEvery();
    if (b) {
      const left = Math.max(0, Math.ceil((b.until - Date.now()) / 1000));
      this.breakItem.text = `$(coffee) ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      this.breakItem.tooltip = 'On a break — click to end it';
      this.breakItem.command = 'agent36.endBreak';
      this.breakItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      this.state.nextBreakIn = 0;
      return;
    }
    const next = every ? Math.max(0, Math.ceil(every - (Date.now() - this.focusSince) / 60_000)) : 0;
    this.state.nextBreakIn = next;
    this.breakItem.command = 'agent36.takeBreak';
    this.breakItem.backgroundColor = undefined;
    const w = this.state.work;
    if (w) {
      // working: time on the session and a live countdown to the automatic break
      const worked = Math.max(0, Math.floor((Date.now() - w.startedAt - w.breakMs) / 1000));
      const h = Math.floor(worked / 3600);
      const workedTxt = `${h ? `${h}:` : ''}${String(Math.floor((worked % 3600) / 60)).padStart(h ? 2 : 1, '0')}:${String(worked % 60).padStart(2, '0')}`;
      const left = every ? Math.max(0, Math.ceil((this.focusSince + every * 60_000 - Date.now()) / 1000)) : 0;
      const leftTxt = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      this.breakItem.text = every ? `$(watch) ${workedTxt}  $(coffee) ${leftTxt}` : `$(watch) ${workedTxt}`;
      this.breakItem.tooltip = `Work session: ${this.workSummary(w)}${every ? ` — automatic break in ${leftTxt}` : ''}. Click to take a break now; "Agent36: Stop Work Session" ends the session.`;
      return;
    }
    this.breakItem.text = every ? `$(coffee) ${next}m` : '$(coffee)';
    this.breakItem.tooltip = every ? `Next break suggested in ${next} min — click to take one now` : 'Take a break';
  }

  // ─────────────────────────────────────────── UI glue
  private openDashboard(preserveFocus = false, column?: vscode.ViewColumn) {
    DashboardPanel.show(this.ctx.extensionUri, () => this.state, (m, reply) => this.onMessage(m, reply), this.emitter.event, preserveFocus, column);
  }

  private updateStatusBar() {
    const s = this.state;
    const working = s.agents.sessions.filter((x) => x.status === 'working').length;
    const waiting = s.agents.sessions.filter((x) => x.status === 'waiting').length;
    const failing = s.git.prs.filter((p) => p.ci === 'fail').length;
    const deployFail = s.deploys.some((d) => d.deployments[0]?.status === 'fail');
    const unread = this.inbox.unread;
    const parts = [`$(hubot) ${working}${waiting ? ` $(bell-dot) ${waiting}` : ''}`];
    if (s.git.connected) parts.push(`$(git-pull-request) ${s.git.prs.length}${failing ? ` $(error) ${failing}` : ''}`);
    if (s.deploys.length) parts.push(deployFail ? '$(rocket) $(error)' : '$(rocket) $(check)');
    if (unread) parts.push(`$(inbox) ${unread}`);
    this.status.text = parts.join('  ');
    const snoozed = Date.now() < s.snoozedUntil;
    this.bell.text = snoozed ? `$(bell-slash)${unread ? ` ${unread}` : ''}` : unread ? `$(bell-dot) ${unread}` : '$(bell)';
    this.bell.tooltip = snoozed ? `Notifications snoozed until ${new Date(s.snoozedUntil).toLocaleTimeString()}` : `${unread} unread notification${unread === 1 ? '' : 's'}`;
    this.bell.backgroundColor = unread && !snoozed && s.inbox.some((i) => !i.read && i.severity === 'error') ? new vscode.ThemeColor('statusBarItem.errorBackground') : undefined;
    this.status.tooltip = `Mission Control — ${working} agent(s) working, ${waiting} need you, ${s.git.prs.length} open PRs, ${unread} unread`;
    this.status.backgroundColor = waiting || failing || deployFail ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  }

  private onMessage(m: WebviewMessage, reply: (x: unknown) => void = () => {}) {
    switch (m.type) {
      case 'run': {
        const allowed = m.command.startsWith('agent36.') || allowedCommands(this.state.agents.tools).has(m.command);
        if (!allowed) {
          this.log(`Blocked command from webview: ${m.command}`);
          return;
        }
        if (m.command === 'claude-vscode.editor.open') {
          void this.openClaudeSession(m.args?.[0] as string | undefined, m.args?.[1] as string | undefined);
          return;
        }
        void vscode.commands.executeCommand(m.command, ...(m.args ?? [])).then(undefined, (e) => vscode.window.showErrorMessage(errMsg(e)));
        return;
      }
      case 'openUrl':
        if (/^https:\/\//.test(m.url)) void vscode.env.openExternal(vscode.Uri.parse(m.url));
        return;
      case 'openFile': {
        if (!this.root) return;
        const abs = path.resolve(this.root, m.path);
        if (!isInside(this.root, abs) || !fs.existsSync(abs)) return;
        void this.openFileSmart(abs).catch((e) => this.log(`open ${m.path}: ${errMsg(e)}`));
        return;
      }
      case 'setting': {
        if (m.key === 'sound') {
          void vscode.workspace.getConfiguration('agent36').update('sound', !!m.value, vscode.ConfigurationTarget.Global).then(() => {
            this.state.sound = !!m.value;
            this.fire();
          });
          return;
        }
        if (m.key !== 'break.remindEvery' && m.key !== 'break.minutes') return;
        const v = Math.max(m.key === 'break.minutes' ? 1 : 0, Math.min(m.key === 'break.minutes' ? 240 : 600, Math.round(Number(m.value) || 0)));
        void vscode.workspace.getConfiguration('agent36').update(m.key, v, vscode.ConfigurationTarget.Global).then(() => {
          this.state.breakEvery = this.breakEvery();
          this.state.breakMinutes = vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5);
          if (m.key === 'break.remindEvery') {
            this.focusSince = Date.now();
            if (this.state.work) {
              this.state.work = { ...this.state.work, since: this.focusSince };
              void this.ctx.workspaceState.update('agent36.work', this.state.work);
            }
          }
          this.armWorkTimer();
          this.updateBreakItem();
          this.fire();
        });
        return;
      }
      case 'deckLayout':
        this.state.deckLayout = m.layout;
        void this.ctx.globalState.update('agent36.deckLayout', m.layout ?? undefined);
        this.fire();
        return;
      case 'services':
        void this.servicesMessage(m);
        return;
      case 'deployConnect':
        void this.deployConnect(m).then(reply, (e) => reply({ type: 'deployConnect', op: m.op, provider: m.provider, ok: false, error: errMsg(e) }));
        return;
      case 'previewScan':
        void scanDevServers().then((found) => reply({ type: 'previewScan', found }));
        return;
      case 'previewUrl': {
        // map localhost through VS Code's port forwarding (WSL / SSH / Codespaces) so the webview can load it
        let url = String(m.url || '').trim();
        if (url && !/^https?:\/\//i.test(url)) url = `http://${url}`;
        if (!/^https?:\/\//i.test(url)) return;
        this.state.previewUrl = url;
        void this.ctx.workspaceState.update('agent36.previewUrl', url);
        void vscode.env.asExternalUri(vscode.Uri.parse(url)).then(
          (ext) => reply({ type: 'previewUrl', url, external: ext.toString(true) }),
          () => reply({ type: 'previewUrl', url, external: url }),
        );
        this.fire();
        return;
      }
      case 'reveal': {
        if (!this.root) return;
        const abs = m.path === '(root)' ? this.root : path.resolve(this.root, m.path);
        if (abs !== this.root && !isInside(this.root, abs)) return;
        void vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(abs));
        return;
      }
      case 'focusTerminal': {
        vscode.window.terminals.find((t) => t.name === m.name)?.show();
        return;
      }
      case 'launch':
        void this.launchAgent(m.prompt, m.mode);
        return;
      case 'inboxAction':
        void this.runInboxAction(m.id, m.index);
        return;
      case 'inbox':
        this.inbox.op(m.op, m.id);
        this.fire();
        return;
      case 'review':
        void this.reviewFiles(m.files, m.title);
        return;
      case 'setTheme':
        void this.applyTheme(m.theme, false);
        return;
      case 'snooze':
        void this.setSnooze(m.minutes);
        return;
      case 'openDashboard':
        this.openDashboard();
        return;
      case 'insights':
        if (!this.metrics) reply({ type: 'insights', pending: true });
        else {
          const mm = this.metrics;
          void mm
            .ensureChurn()
            .then(() => mm.insightsReport())
            .then((report) => reply({ type: 'insights', report, hotspots: mm.hotspots(30) }));
        }
        return;
      case 'disk':
        if (!this.metrics && this.root) this.metrics = new FileMetrics(this.root);
        void this.metrics?.diskReport(m.force).then((report) => reply({ type: 'disk', report }));
        return;
      case 'listDir':
        reply(this.listDir(m.path ?? '', m.q));
        return;
      case 'todo':
        this.todoOp(m.op, m.id, m.text);
        return;
      case 'break':
        if (m.op === 'start') void this.takeBreak(m.minutes ?? vscode.workspace.getConfiguration('agent36').get<number>('break.minutes', 5), m.fx);
        else if (m.op === 'extend') this.extendBreak(m.minutes ?? 5);
        else this.endBreak(false);
        return;
      case 'work':
        if (m.op === 'start') this.startWork();
        else this.stopWork();
        return;
      case 'widgets': {
        const w = this.widgets;
        if (!w) return;
        if (m.op === 'add') void w.add(m.ask, m.agent, m.scope, m.kind, m.details);
        else if (m.op === 'create')
          void w.create(m.spec, m.scope).then((r) => {
            this.log(`create widget: ${r.message}`);
            void (r.ok ? vscode.window.setStatusBarMessage(`$(check) ${r.message}`, 4000) : vscode.window.showErrorMessage(`Widget not added: ${r.message}`));
          });
        else if (m.op === 'probe') void w.probe(m.urls).then((results) => reply({ type: 'widgetProbe', key: m.key, results }));
        else if (m.op === 'secret') void w.setSecret(m.name);
        else if (m.op === 'copy') void vscode.env.clipboard.writeText(String(m.text).slice(0, 4000));
        else if (m.op === 'approve') void w.approve(m.id);
        else if (m.op === 'refresh') w.refresh(m.id);
        else if (m.op === 'open') void w.open(m.id);
        else if (m.op === 'fix') void w.fix(m.id);
        else if (m.op === 'validate') void vscode.commands.executeCommand('agent36.validateWidget', m.id);
        return;
      }
      case 'templates': {
        // user templates → globalState; project templates → .mission-control.json (the file watcher reloads too)
        const done = m.op === 'save' ? this.tpl.save(m.template, m.template.scope === 'project' ? 'project' : 'user', m.previousScope) : this.tpl.remove(m.id, m.scope);
        void Promise.resolve(done)
          .then(() => {
            this.state.templates = this.tpl.all();
            this.fire();
          })
          .catch((e) => vscode.window.showErrorMessage(`Template: ${errMsg(e)}`));
        return;
      }
      case 'templateContext': {
        // the editor the user was in before clicking the dashboard; the selection is capped and never stored
        const ed = vscode.window.activeTextEditor ?? vscode.window.visibleTextEditors.find((e) => e.document.uri.scheme === 'file');
        const abs = ed?.document.uri.scheme === 'file' ? ed.document.uri.fsPath : undefined;
        const activeFile = abs && this.root && isInside(this.root, abs) ? path.relative(this.root, abs).replace(/\\/g, '/') : abs;
        const selection = ed && !ed.selection.isEmpty ? ed.document.getText(ed.selection) : undefined;
        reply({ type: 'templateContext', key: m.key, ctx: buildContext({ branch: this.state.git.branch, repo: this.state.git.repo, workspace: this.root ? path.basename(this.root) : undefined, files: this.state.files, prs: this.state.git.prs, activeFile, selection }) });
        return;
      }
    }
  }
}
