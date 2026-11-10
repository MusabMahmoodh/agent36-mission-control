import * as vscode from 'vscode';
import { IGNORED_DIR, relTo } from '../util';

/** Live file-system activity (who/what is touching files right now), independent of git. */
export class FileActivityTracker implements vscode.Disposable {
  private events = new Map<string, { count: number; last: number; deleted?: boolean; created?: boolean }>();
  private watcher: vscode.FileSystemWatcher;

  constructor(private root: string, private onChange: () => void) {
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
    const rec = (kind: 'c' | 'm' | 'd') => (uri: vscode.Uri) => {
      const rel = relTo(this.root, uri.fsPath);
      if (IGNORED_DIR.test(rel) || rel.startsWith('.claude/') || /\.(log|lock|tmp)$/.test(rel)) return;
      const e = this.events.get(rel) ?? { count: 0, last: 0 };
      e.count++;
      e.last = Date.now();
      if (kind === 'd') e.deleted = true;
      if (kind === 'c') e.created = true;
      this.events.set(rel, e);
      this.onChange();
    };
    this.watcher.onDidCreate(rec('c'));
    this.watcher.onDidChange(rec('m'));
    this.watcher.onDidDelete(rec('d'));
  }

  snapshot(): Map<string, { count: number; last: number; deleted?: boolean; created?: boolean }> {
    const cutoff = Date.now() - 6 * 3600_000;
    for (const [k, v] of this.events) if (v.last < cutoff) this.events.delete(k);
    return this.events;
  }

  dispose() {
    this.watcher.dispose();
  }
}
