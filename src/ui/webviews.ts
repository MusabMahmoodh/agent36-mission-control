import * as vscode from 'vscode';
import type { MissionState, WebviewMessage } from '../shared/types';

export type ViewMode = 'full' | 'compact' | 'notifications';
export type MessageHandler = (msg: WebviewMessage, reply: (m: unknown) => void) => void;

function nonce() {
  let s = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function getHtml(webview: vscode.Webview, extUri: vscode.Uri, mode: ViewMode, theme: string): string {
  const js = webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'dist', 'webview.js'));
  const css = webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'dist', 'webview.css'));
  const icons = webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'dist', 'codicon.css'));
  const n = nonce();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; frame-src http: https:; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${icons}" rel="stylesheet">
<link href="${css}" rel="stylesheet">
<title>Mission Control</title>
</head>
<body data-mode="${mode}" data-theme="${theme}">
<div id="app"><div class="boot"><div class="boot-ring"></div><span>INITIALISING MISSION CONTROL</span></div></div>
<script nonce="${n}" src="${js}"></script>
</body>
</html>`;
}

/**
 * Sends only the top-level state slices that changed since the last post.
 * Large slices (architecture, files) are serialised once per change instead of on every tick,
 * and the webview re-renders only the widgets whose data moved.
 */
export class StateSync {
  private last = new Map<string, string>();
  constructor(private webview: vscode.Webview) {}

  post(s: MissionState, full = false) {
    if (full) this.last.clear();
    const patch: Record<string, unknown> = {};
    let changed = 0;
    for (const [k, v] of Object.entries(s)) {
      const json = JSON.stringify(v) ?? 'null';
      if (this.last.get(k) === json) continue;
      this.last.set(k, json);
      // postMessage drops undefined: send null so cleared values (e.g. an ended break) reach the webview
      patch[k] = v === undefined ? null : v;
      changed++;
    }
    if (changed) void this.webview.postMessage({ type: 'patch', patch, full });
  }

  reset() {
    this.last.clear();
  }
}

export class DashboardPanel implements vscode.Disposable {
  static current: DashboardPanel | undefined;
  private disposables: vscode.Disposable[] = [];
  private sync: StateSync;

  static show(extUri: vscode.Uri, getState: () => MissionState, onMessage: MessageHandler, onState: vscode.Event<MissionState>, preserveFocus = false, column?: vscode.ViewColumn) {
    if (DashboardPanel.current) {
      DashboardPanel.current.panel.reveal(column, preserveFocus);
      return DashboardPanel.current;
    }
    const panel = vscode.window.createWebviewPanel(
      'agent36.dashboard',
      'Mission Control',
      { viewColumn: column ?? vscode.ViewColumn.One, preserveFocus },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(extUri, 'dist'), vscode.Uri.joinPath(extUri, 'media')] },
    );
    panel.iconPath = vscode.Uri.joinPath(extUri, 'media', 'tab.svg');
    DashboardPanel.current = new DashboardPanel(panel, extUri, getState, onMessage, onState);
    return DashboardPanel.current;
  }

  private constructor(readonly panel: vscode.WebviewPanel, extUri: vscode.Uri, getState: () => MissionState, onMessage: MessageHandler, onState: vscode.Event<MissionState>) {
    panel.webview.html = getHtml(panel.webview, extUri, 'full', getState().theme);
    this.sync = new StateSync(panel.webview);
    // A hidden panel (another tab in front) gets no state traffic: nothing to serialise, nothing for
    // the webview to draw. It tells the webview to pause its timers, and catches up when revealed.
    let stale = false;
    let lastStatus = new Map(getState().agents.sessions.map((a) => [a.id, a.status] as const));
    this.disposables.push(
      panel.webview.onDidReceiveMessage((m: WebviewMessage) => (m.type === 'ready' ? this.sync.post(getState(), true) : onMessage(m, (x) => void panel.webview.postMessage(x)))),
      onState((s) => {
        // agents that just finished / started needing you: while hidden the panel gets no state,
        // but it still plays the chime (the robot celebrates when the tab is shown again)
        const done: string[] = [];
        const needs: string[] = [];
        for (const a of s.agents.sessions) {
          const before = lastStatus.get(a.id);
          if (before === 'working' && (a.status === 'idle' || a.status === 'done') && !a.bgTasks) done.push(a.id);
          else if (before && before !== 'waiting' && a.status === 'waiting') needs.push(a.id);
        }
        lastStatus = new Map(s.agents.sessions.map((a) => [a.id, a.status] as const));
        if (panel.visible) this.sync.post(s);
        else {
          stale = true;
          if (s.sound !== false && (done.length || needs.length)) void panel.webview.postMessage({ type: 'sound', done, needs });
        }
      }),
      panel.onDidChangeViewState(() => {
        this.post({ type: 'visibility', visible: panel.visible });
        if (panel.visible && stale) {
          stale = false;
          this.sync.post(getState());
        }
      }),
      panel.onDidDispose(() => this.dispose()),
    );
  }

  post(msg: unknown) {
    void this.panel.webview.postMessage(msg);
  }

  dispose() {
    DashboardPanel.current = undefined;
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
  }
}

/** Sidebar views: the compact dashboard and the notification center. */
export class SideViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private disposables: vscode.Disposable[] = [];
  view?: vscode.WebviewView;

  constructor(
    private extUri: vscode.Uri,
    private mode: Exclude<ViewMode, 'full'>,
    private getState: () => MissionState,
    private onMessage: MessageHandler,
    private onState: vscode.Event<MissionState>,
    private withBadge: boolean,
    /** Called when the user brings the view on screen (not when VS Code restores it at startup). */
    private onShow?: () => void,
  ) {}
  private readonly created = Date.now();

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    if (this.onShow && Date.now() - this.created > 5000) this.onShow();
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extUri, 'dist')] };
    view.webview.html = getHtml(view.webview, this.extUri, this.mode, this.getState().theme);
    const sync = new StateSync(view.webview);
    const badge = (s: MissionState) => {
      if (!this.withBadge) return;
      const unread = s.inbox.filter((i) => !i.read).length;
      view.badge = unread ? { value: unread, tooltip: `${unread} unread notification${unread > 1 ? 's' : ''}` } : undefined;
    };
    badge(this.getState());
    this.disposables.push(
      view.webview.onDidReceiveMessage((m: WebviewMessage) => (m.type === 'ready' ? sync.post(this.getState(), true) : this.onMessage(m, (x) => void view.webview.postMessage(x)))),
      this.onState((s) => {
        badge(s);
        if (view.visible) sync.post(s);
      }),
      view.onDidChangeVisibility(() => {
        if (!view.visible) return;
        sync.post(this.getState());
        this.onShow?.();
      }),
      view.onDidDispose(() => (this.view = undefined)),
    );
  }

  post(msg: unknown) {
    void this.view?.webview.postMessage(msg);
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }
}
