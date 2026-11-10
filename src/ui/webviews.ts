import * as vscode from 'vscode';
import type { MissionState, WebviewMessage } from '../shared/types';

export type MessageHandler = (msg: WebviewMessage, post: (s: MissionState) => void) => void;

function nonce() {
  let s = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function getHtml(webview: vscode.Webview, extUri: vscode.Uri, mode: 'full' | 'compact'): string {
  const js = webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'dist', 'webview.js'));
  const css = webview.asWebviewUri(vscode.Uri.joinPath(extUri, 'dist', 'webview.css'));
  const n = nonce();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${n}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${css}" rel="stylesheet">
<title>Mission Control</title>
</head>
<body data-mode="${mode}">
<div id="app"><div class="boot"><div class="boot-ring"></div><span>INITIALISING MISSION CONTROL</span></div></div>
<script nonce="${n}" src="${js}"></script>
</body>
</html>`;
}

export class DashboardPanel implements vscode.Disposable {
  static current: DashboardPanel | undefined;
  private disposables: vscode.Disposable[] = [];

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

  private constructor(
    readonly panel: vscode.WebviewPanel,
    extUri: vscode.Uri,
    getState: () => MissionState,
    onMessage: MessageHandler,
    onState: vscode.Event<MissionState>,
  ) {
    panel.webview.html = getHtml(panel.webview, extUri, 'full');
    const post = (s: MissionState) => void panel.webview.postMessage({ type: 'state', state: s });
    this.disposables.push(
      panel.webview.onDidReceiveMessage((m: WebviewMessage) => (m.type === 'ready' ? post(getState()) : onMessage(m, post))),
      onState(post),
      panel.onDidDispose(() => this.dispose()),
    );
  }

  dispose() {
    DashboardPanel.current = undefined;
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
  }
}

export class SidebarProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private disposables: vscode.Disposable[] = [];

  constructor(
    private extUri: vscode.Uri,
    private getState: () => MissionState,
    private onMessage: MessageHandler,
    private onState: vscode.Event<MissionState>,
  ) {}

  resolveWebviewView(view: vscode.WebviewView) {
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extUri, 'dist')] };
    view.webview.html = getHtml(view.webview, this.extUri, 'compact');
    const post = (s: MissionState) => void view.webview.postMessage({ type: 'state', state: s });
    this.disposables.push(
      view.webview.onDidReceiveMessage((m: WebviewMessage) => (m.type === 'ready' ? post(this.getState()) : this.onMessage(m, post))),
      this.onState((s) => {
        const unread = s.inbox.filter((i) => !i.read).length;
        view.badge = unread ? { value: unread, tooltip: `${unread} unread in Mission Control inbox` } : undefined;
        if (view.visible) post(s);
      }),
      view.onDidChangeVisibility(() => view.visible && post(this.getState())),
    );
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }
}
