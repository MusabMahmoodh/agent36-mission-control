import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseSpec, secretNames, sourceKey, sourceLabel, WIDGET_DEFAULT_EVERY, WIDGET_FILE_RE, WIDGET_LIMITS, type WidgetData, type WidgetKind, type WidgetSpec, type WidgetState } from '../shared/widgets';
import { findClaudeBin, probeFrame, runSource, type SourceOutcome } from './sources';
import { appAdvice, appEmbedUrl } from '../shared/apps';

export interface ProbeResult {
  url: string;
  /** the embeddable form that was probed (YouTube /embed, Spotify player, …) */
  embed: string;
  ok: boolean;
  reason?: string;
  note?: string;
  app?: { id: string; name: string; icon: string; advice: string };
}
import { authoringDoc, authoringPrompt, fixPrompt, type AuthoringPaths } from './authoring';
import { readEnv } from '../workspace/services';
import { errMsg } from '../util';

/**
 * Custom widgets: JSON files in `<workspace>/.mission-control/widgets` (project) and `~/.agent36/widgets`
 * (personal). This watches both folders, validates every file, asks the user to approve widgets that run a
 * command or Claude, runs the sources on their intervals (only while the dashboard is visible and no break
 * is on, backing off on errors) and publishes a flat list the dashboard draws.
 */

export const USER_WIDGETS_DIR = path.join(os.homedir(), '.agent36', 'widgets');
export const PROJECT_WIDGETS_REL = '.mission-control/widgets';
const SECRET_PREFIX = 'agent36.widget.secret.';
const APPROVALS_KEY = 'agent36.widgetApprovals';
const AGENT_KEY = 'agent36.widgetAgent';

interface Loaded {
  id: string;
  scope: 'project' | 'user';
  file: string;
  dir: string;
  text: string;
  spec?: WidgetSpec;
  invalid?: string;
  data?: WidgetData;
  fetchedAt?: number;
  ms?: number;
  error?: string;
  loading?: boolean;
  failures: number;
  nextAt: number;
  needsSecrets?: string[];
}

export interface ManagerDeps {
  ctx: vscode.ExtensionContext;
  root?: string;
  /** may sources run right now (dashboard visible, no break) */
  active: () => boolean;
  onChange: () => void;
  log: (m: string) => void;
  openClaude: (prompt: string) => Promise<void>;
  openFile: (abs: string) => Promise<void>;
}

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ':' + s.length;
};

export class WidgetManager implements vscode.Disposable {
  private widgets = new Map<string, Loaded>();
  private disposables: vscode.Disposable[] = [];
  private userWatch?: fs.FSWatcher;
  private reloadTimer?: NodeJS.Timeout;
  private claudeBin?: string;
  private disposed = false;

  constructor(private d: ManagerDeps) {
    if (d.root) {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(d.root, `${PROJECT_WIDGETS_REL}/*.widget.json`));
      const kick = () => this.scheduleReload();
      w.onDidChange(kick);
      w.onDidCreate(kick);
      w.onDidDelete(kick);
      this.disposables.push(w, vscode.workspace.onDidGrantWorkspaceTrust(() => this.scheduleReload()));
    }
    // the first scan is the caller's `reload()`, once it holds a reference (onChange reads the list back)
  }

  get projectDir() {
    return this.d.root ? path.join(this.d.root, PROJECT_WIDGETS_REL) : undefined;
  }

  // ───────────────────────── loading
  private scheduleReload() {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => this.reload(), 250);
  }

  /** Re-read both folders. Unchanged files keep their data; a changed source starts over (and may need approval again). */
  reload() {
    if (this.disposed) return;
    const found = new Map<string, Loaded>();
    const scan = (scope: 'project' | 'user', dir: string | undefined) => {
      if (!dir || !fs.existsSync(dir)) return;
      let names: string[] = [];
      try {
        names = fs.readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names) {
        const m = name.match(WIDGET_FILE_RE);
        if (!m) continue;
        const id = m[1];
        if (found.has(id)) {
          this.d.log(`widget "${id}" exists in the project and in ${USER_WIDGETS_DIR}; the project one is shown`);
          continue;
        }
        const file = path.join(dir, name);
        let text = '';
        try {
          text = fs.readFileSync(file, 'utf8');
        } catch (e) {
          text = '';
        }
        const prev = this.widgets.get(id);
        if (prev && prev.text === text && prev.scope === scope) {
          found.set(id, prev);
          continue;
        }
        const r = parseSpec(text, id);
        const w: Loaded = { id, scope, file, dir, text, failures: 0, nextAt: 0 };
        if (r.ok) {
          w.spec = r.value;
          // the same source as before keeps its data and schedule; only the look changed
          if (prev?.spec && sourceKey(prev.spec.source) === sourceKey(r.value.source) && JSON.stringify(prev.spec.source) === JSON.stringify(r.value.source) && prev.spec.view === r.value.view) {
            Object.assign(w, { data: prev.data, fetchedAt: prev.fetchedAt, ms: prev.ms, error: prev.error, failures: prev.failures, nextAt: prev.nextAt, needsSecrets: prev.needsSecrets });
          }
        } else w.invalid = r.error;
        found.set(id, w);
      }
      if (names.some((n) => WIDGET_FILE_RE.test(n))) this.ensureAuthoring(dir);
    };
    scan('project', this.projectDir);
    scan('user', USER_WIDGETS_DIR);
    const before = JSON.stringify([...this.widgets.keys()].sort());
    this.widgets = found;
    if (before !== JSON.stringify([...found.keys()].sort())) this.d.log(`custom widgets: ${found.size ? [...found.keys()].join(', ') : 'none'}`);
    this.d.onChange();
  }

  private ensureUserWatch() {
    const exists = fs.existsSync(USER_WIDGETS_DIR);
    if (exists && !this.userWatch) {
      try {
        this.userWatch = fs.watch(USER_WIDGETS_DIR, { persistent: false }, () => this.scheduleReload());
        this.scheduleReload();
      } catch (e) {
        this.d.log(`watch ${USER_WIDGETS_DIR}: ${errMsg(e)}`);
      }
    } else if (!exists && this.userWatch) {
      this.userWatch.close();
      this.userWatch = undefined;
      this.scheduleReload();
    }
  }

  // ───────────────────────── approvals and secrets
  private store(scope: 'project' | 'user') {
    return scope === 'project' ? this.d.ctx.workspaceState : this.d.ctx.globalState;
  }
  private approved(w: Loaded): boolean {
    if (!w.spec) return false;
    const t = w.spec.source.type;
    if (t !== 'command' && t !== 'agent') return true;
    const map = this.store(w.scope).get<Record<string, string>>(APPROVALS_KEY, {});
    return map[w.id] === hash(sourceKey(w.spec.source));
  }
  async approve(id: string) {
    const w = this.widgets.get(id);
    if (!w?.spec) return;
    const map = { ...this.store(w.scope).get<Record<string, string>>(APPROVALS_KEY, {}) };
    map[w.id] = hash(sourceKey(w.spec.source));
    await this.store(w.scope).update(APPROVALS_KEY, map);
    w.nextAt = 0;
    w.failures = 0;
    this.d.onChange();
    void this.tick(true);
  }

  async setSecret(name: string) {
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(name)) return;
    const value = await vscode.window.showInputBox({ prompt: `Value for the widget secret "${name}"`, password: true, ignoreFocusOut: true, placeHolder: 'kept in VS Code SecretStorage, never written to a file' });
    if (!value) return;
    await this.d.ctx.secrets.store(SECRET_PREFIX + name, value.trim());
    for (const w of this.widgets.values())
      if (w.needsSecrets?.includes(name)) {
        w.needsSecrets = undefined;
        w.nextAt = 0;
        w.failures = 0;
      }
    this.d.onChange();
    void this.tick(true);
  }

  // ───────────────────────── running
  private sourceEnv(w: Loaded) {
    const root = this.d.root;
    const env: Record<string, string> = {};
    if (root) for (const [k, v] of readEnv(root)) if (process.env[k] === undefined) env[k] = v.value;
    this.claudeBin ??= findClaudeBin([vscode.extensions.getExtension('anthropic.claude-code')?.extensionPath ?? ''].filter(Boolean));
    return {
      root,
      widgetDir: w.dir,
      scope: w.scope,
      trusted: vscode.workspace.isTrusted,
      env,
      getSecret: (name: string) => Promise.resolve(this.d.ctx.secrets.get(SECRET_PREFIX + name)),
      claudeBin: this.claudeBin,
      allowAgent: true,
    };
  }

  /** Run whatever is due. `force` ignores the visibility gate (the user clicked something). */
  async tick(force = false) {
    if (this.disposed) return;
    this.ensureUserWatch();
    if (!force && !this.d.active()) return;
    const now = Date.now();
    const due = [...this.widgets.values()].filter((w) => w.spec && !w.loading && w.nextAt <= now && this.approved(w) && !(w.needsSecrets?.length));
    await Promise.all(due.map((w) => this.run(w)));
  }

  private async run(w: Loaded): Promise<SourceOutcome | undefined> {
    if (!w.spec) return undefined;
    const spec = w.spec;
    const t = spec.source.type;
    if ((t === 'command' || t === 'agent') && !vscode.workspace.isTrusted) {
      w.nextAt = Date.now() + 60_000;
      return undefined;
    }
    w.loading = true;
    this.d.onChange();
    const r = await runSource(spec, this.sourceEnv(w));
    w.loading = false;
    const every = Math.max(t === 'agent' ? WIDGET_LIMITS.minAgentEvery : WIDGET_LIMITS.minEvery, (spec.source as any).every ?? WIDGET_DEFAULT_EVERY[t]);
    if (r.ok) {
      w.data = r.data;
      w.fetchedAt = Date.now();
      w.ms = r.ms;
      w.error = undefined;
      w.needsSecrets = undefined;
      w.failures = r.data.kind === 'error' ? Math.min(w.failures + 1, 6) : 0;
    } else {
      w.error = r.error;
      w.needsSecrets = r.needsSecrets;
      w.failures = Math.min(w.failures + 1, 6);
      this.d.log(`widget ${w.id}: ${r.error}`);
    }
    // back off on errors: 2× per failure, at most an hour
    w.nextAt = Date.now() + Math.min(3600, every * 2 ** Math.min(w.failures, 5)) * 1000;
    this.d.onChange();
    return r;
  }

  refresh(id: string) {
    const w = this.widgets.get(id);
    if (!w) return;
    w.nextAt = 0;
    w.failures = 0;
    void this.tick(true);
  }

  /** Re-read one widget, run its source once and report. Used by the command and by agents. */
  async validate(id: string): Promise<{ ok: boolean; message: string }> {
    this.reload();
    const w = this.widgets.get(id);
    if (!w) return { ok: false, message: `No widget "${id}" in ${PROJECT_WIDGETS_REL} or ${USER_WIDGETS_DIR}.` };
    if (w.invalid) return { ok: false, message: `${path.basename(w.file)}: ${w.invalid}` };
    if (!this.approved(w)) return { ok: false, message: `${w.id}: the spec is valid. Its ${w.spec!.source.type} source needs your approval on the card before it runs.` };
    w.nextAt = 0;
    const r = await this.run(w);
    if (!r) return { ok: false, message: `${w.id}: did not run (workspace not trusted).` };
    if (!r.ok) return { ok: false, message: `${w.id}: ${r.error}` };
    const d = r.data;
    const n = 'items' in d ? `${d.items.length} items` : 'stats' in d ? `${d.stats.length} stats` : 'rows' in d ? `${d.rows.length} rows` : 'bars' in d ? `${d.bars.length} bars` : 'links' in d ? `${d.links.length} links` : 'text' in d ? `${d.text.length} chars` : 'url' in d ? `${d.url} can be embedded` : `notice: ${d.message}`;
    return { ok: d.kind !== 'error', message: `${w.id}: valid, ${n} in ${r.ms} ms.` };
  }

  // ───────────────────────── authoring flows
  private paths(): AuthoringPaths {
    return {
      projectDir: this.projectDir,
      userDir: USER_WIDGETS_DIR,
      validator: path.join(this.d.ctx.extensionPath, 'dist', 'widget-validate.js'),
      root: this.d.root,
      platform: `${process.platform === 'win32' ? 'Windows' : process.platform === 'linux' && /microsoft/i.test(os.release()) ? 'WSL' : process.platform}; shell commands run with ${process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'}`,
    };
  }

  private ensureAuthoring(dir: string) {
    try {
      const file = path.join(dir, 'AUTHORING.md');
      const doc = authoringDoc(this.paths());
      if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== doc) fs.writeFileSync(file, doc, 'utf8');
    } catch (e) {
      this.d.log(`AUTHORING.md: ${errMsg(e)}`);
    }
  }

  lastAgent(): 'claude' | 'copilot' {
    return this.d.ctx.globalState.get<'claude' | 'copilot'>(AGENT_KEY, 'claude');
  }

  /** "+ Add widget": write the guide, open the chosen agent with the request (and what the wizard already asked). */
  async add(ask: string, agent: 'claude' | 'copilot', scope: 'project' | 'user', kind: WidgetKind = 'custom', details: Record<string, string> = {}) {
    const text = ask.trim().slice(0, 500);
    if (!text) return;
    const dir = scope === 'user' ? USER_WIDGETS_DIR : this.projectDir;
    if (!dir) {
      void vscode.window.showWarningMessage('Open a folder first, or add the widget as a personal one.');
      return;
    }
    fs.mkdirSync(dir, { recursive: true });
    this.ensureAuthoring(dir);
    await this.d.ctx.globalState.update(AGENT_KEY, agent);
    const prompt = authoringPrompt(text, scope, this.paths(), authoringDoc(this.paths()), kind, details);
    await this.openAgent(agent, prompt);
  }

  /**
   * Write a widget file straight from the wizard (browser apps need no agent). The spec goes through
   * the same validator as a file an agent wrote; a bad one is refused with the reason.
   */
  async create(spec: unknown, scope: 'project' | 'user'): Promise<{ ok: boolean; message: string }> {
    const dir = scope === 'user' ? USER_WIDGETS_DIR : this.projectDir;
    if (!dir) return { ok: false, message: 'Open a folder first, or add the widget as a personal one.' };
    const id = typeof (spec as any)?.id === 'string' ? String((spec as any).id) : '';
    const text = JSON.stringify(spec, null, 2) + '\n';
    const r = parseSpec(text, id);
    if (!r.ok) return { ok: false, message: r.error };
    fs.mkdirSync(dir, { recursive: true });
    let file = path.join(dir, `${id}.widget.json`);
    if (fs.existsSync(file)) {
      // keep the existing one; a second widget with the same name gets -2, -3…
      let n = 2;
      while (fs.existsSync(path.join(dir, `${id}-${n}.widget.json`))) n++;
      const nid = `${id}-${n}`.slice(0, 40);
      file = path.join(dir, `${nid}.widget.json`);
      fs.writeFileSync(file, JSON.stringify({ ...(spec as object), id: nid }, null, 2) + '\n', 'utf8');
    } else fs.writeFileSync(file, text, 'utf8');
    this.ensureAuthoring(dir);
    this.scheduleReload();
    return { ok: true, message: `${path.basename(file)} added to ${scope === 'user' ? '~/.agent36/widgets' : PROJECT_WIDGETS_REL}.` };
  }

  async fix(id: string) {
    const w = this.widgets.get(id);
    if (!w) return;
    const reason = w.invalid ?? w.error ?? 'unknown problem';
    await this.openAgent(this.lastAgent(), fixPrompt(w.file, reason, w.dir));
  }

  private async openAgent(agent: 'claude' | 'copilot', prompt: string) {
    if (agent === 'copilot' && vscode.extensions.getExtension('github.copilot-chat')) {
      try {
        await vscode.commands.executeCommand('workbench.action.chat.open', { query: prompt });
        return;
      } catch (e) {
        this.d.log(`copilot chat: ${errMsg(e)}`);
      }
    }
    await this.d.openClaude(prompt);
  }

  async open(id: string) {
    const w = this.widgets.get(id);
    if (w) await this.d.openFile(w.file);
  }

  /** For the wizard: what each pasted page can be (shown inside, or a launcher) and which known app it is. */
  async probe(urls: string[]): Promise<ProbeResult[]> {
    const list = [...new Set(urls.map((u) => String(u).trim()).filter((u) => /^https:\/\//i.test(u)))].slice(0, 12);
    return Promise.all(
      list.map(async (url) => {
        const e = appEmbedUrl(url);
        const r = await probeFrame(e.url);
        return { url, embed: e.url, ok: r.ok, reason: r.reason, note: e.note, app: e.app ? { id: e.app.id, name: e.app.name, icon: e.app.icon, advice: appAdvice(e.app) } : undefined };
      }),
    );
  }

  ids() {
    return [...this.widgets.keys()];
  }

  // ───────────────────────── state for the dashboard
  list(): WidgetState[] {
    const trusted = vscode.workspace.isTrusted;
    return [...this.widgets.values()].map((w) => {
      const s = w.spec;
      const t = s?.source.type ?? 'static';
      const out: WidgetState = {
        id: w.id,
        scope: w.scope,
        title: s?.title ?? w.id,
        icon: s?.icon ?? 'extensions',
        column: s?.column ?? 'L',
        view: s?.view ?? 'text',
        source: t,
        every: s ? Math.max(t === 'agent' ? WIDGET_LIMITS.minAgentEvery : WIDGET_LIMITS.minEvery, (s.source as any).every ?? WIDGET_DEFAULT_EVERY[t]) : 0,
        sourceLabel: s ? sourceLabel(s.source).slice(0, 400) : '',
        file: w.scope === 'project' ? `${PROJECT_WIDGETS_REL}/${path.basename(w.file)}` : `~/.agent36/widgets/${path.basename(w.file)}`,
        description: s?.description,
        empty: s?.empty,
        actions: s?.actions,
        data: w.data,
        fetchedAt: w.fetchedAt,
        ms: w.ms,
        error: w.error,
        loading: w.loading,
        failures: w.failures,
        nextAt: w.nextAt,
      };
      if (w.invalid) out.invalid = w.invalid;
      else if (s && (t === 'command' || t === 'agent')) {
        if (!trusted) out.needsTrust = true;
        else if (!this.approved(w)) out.needsApproval = true;
      }
      if (s && t === 'http') {
        const names = secretNames(s.source);
        if (w.needsSecrets?.length) out.needsSecrets = w.needsSecrets;
        else if (names.length && !w.fetchedAt && !w.error) out.secretNames = names;
      }
      return out;
    });
  }

  dispose() {
    this.disposed = true;
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.userWatch?.close();
    this.disposables.forEach((x) => x.dispose());
  }
}
