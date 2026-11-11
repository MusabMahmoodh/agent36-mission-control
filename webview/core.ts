import type { Health, WebviewMessage } from '../src/shared/types';

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): any; setState(s: any): void };

export const vscode = acquireVsCodeApi();
export type Mode = 'full' | 'compact' | 'notifications';
export const MODE = (document.body.dataset.mode as Mode) || 'full';

export interface UiState {
  filter: string; // PR filter
  expanded: Record<string, boolean>; // agent cards
  open: Record<string, boolean>; // codebase folders
  view: 'files' | 'hot' | 'insights' | 'disk' | 'list'; // codebase view ('list' = Changes, sidebar only)
  fopen: Record<string, boolean>; // Files tree folders
  brkMin: number; // break picker
  brkFx: string;
  v4?: boolean;
  tfilter: 'auto' | 'active' | 'all';
  ifilter: string; // inbox filter
  cbMode: 'tab' | 'terminal' | 'worktree';
  setupHidden: boolean;
  q: string; // codebase search
  sel?: string; // selected agent session (deck)
  pv?: boolean; // preview mode
  pvUrl?: string;
  pvAuto?: boolean;
  pvDev?: string;
}

const saved = vscode.getState() || {};
if (saved.view === 'tree') saved.view = 'list';
if (saved.view === 'graph') saved.view = 'deps';
if (['map', 'deps'].includes(saved.view)) saved.view = 'files'; // 0.5: Map / Deps were replaced
if (!saved.v4) {
  saved.view = 'files'; // 0.4: the Files tree is the default codebase view
  saved.v4 = true;
}

export const ui: UiState = {
  filter: 'all',
  expanded: {},
  open: {},
  view: 'files',
  fopen: {},
  brkMin: 5,
  brkFx: 'random',
  v4: true,
  tfilter: 'auto',
  ifilter: 'all',
  cbMode: 'tab',
  setupHidden: false,
  q: '',
  ...saved,
};

export const saveUi = () => vscode.setState(ui);
export const post = (m: WebviewMessage) => vscode.postMessage(m);

// ─────────────────────────── cached rendering: only touch the DOM when markup changed
const htmlCache = new Map<string, string>();
export function setHtml(id: string, html: string) {
  if (htmlCache.get(id) === html) return;
  const el = document.getElementById(id);
  if (!el) return;
  htmlCache.set(id, html);
  el.innerHTML = html;
}
export function invalidate(...ids: string[]) {
  for (const id of ids) htmlCache.delete(id);
}
export function invalidateAll() {
  htmlCache.clear();
}

// ─────────────────────────── helpers
export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function ago(iso?: string): string {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export const dot = (h: Health | string, title = '') => `<span class="dot ${esc(h)}" title="${esc(title || h)}"></span>`;

export function cmd(label: string, command: string, args: unknown[] = [], cls = '', title = '') {
  return `<button class="btn ${cls}" data-cmd="${esc(command)}" data-args="${esc(JSON.stringify(args))}"${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
}
export const link = (label: string, url?: string, cls = '') => (url ? `<a class="lnk ${cls}" data-url="${esc(url)}" title="${esc(url)}">${label}</a>` : label);
export const fileLink = (p: string, label = p) => `<a class="file" data-file="${esc(p)}" title="${esc(p)}">${esc(label)}</a>`;

export function shortPath(p: string, max = 52) {
  if (p.length <= max) return p;
  const parts = p.split('/');
  const file = parts.pop()!;
  let out = file;
  while (parts.length && out.length + parts[parts.length - 1].length + 4 < max) out = parts.pop() + '/' + out;
  return '…/' + out;
}

export const THEMES: [string, string][] = [
  ['vscode', 'Match VS Code'],
  ['neon', 'Neon'],
  ['aurora', 'Aurora'],
  ['ember', 'Ember'],
  ['matrix', 'Matrix'],
  ['daylight', 'Daylight'],
];
