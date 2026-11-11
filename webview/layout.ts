import type { DeckLayout } from '../src/shared/types';
import { esc, post } from './core';

/**
 * Customizable dashboard: hide / show widgets and drag them to reorder or move between columns.
 * The arrangement is saved in the extension (globalState) so every window gets it.
 */

type Col = 'L' | 'C' | 'R';
// Default arrangement (fresh install): left = system · git · deployments · notifications,
// center = agents · command bar · the selected agent's work, right = files. Todo and the Sessions
// list start hidden (sessions live behind the + in the agent panel); Customize layout shows them.
export const WIDGETS: { id: string; label: string; icon: string; col: Col; hidden?: boolean; custom?: boolean }[] = [
  { id: 'd-sys', label: 'System', icon: 'pulse', col: 'L' },
  { id: 'd-git', label: 'Git', icon: 'source-control', col: 'L' },
  { id: 'd-deploys', label: 'Services', icon: 'server-process', col: 'L' },
  { id: 'rail', label: 'Notifications', icon: 'bell', col: 'L' },
  { id: 'd-todo', label: 'Todo', icon: 'checklist', col: 'L', hidden: true },
  { id: 'hero', label: 'Agents', icon: 'robot', col: 'C' },
  { id: 'cmdbar', label: 'Command bar', icon: 'sparkle', col: 'C' },
  { id: 'd-agent', label: 'Agent detail', icon: 'debug-console', col: 'C' },
  { id: 'd-sessions', label: 'Sessions', icon: 'history', col: 'C', hidden: true },
  { id: 'd-templates', label: 'Templates', icon: 'symbol-snippet', col: 'R' },
  { id: 'w-code', label: 'Codebase', icon: 'list-tree', col: 'R' },
];
const COLS: Record<Col, string> = { L: 'colL', C: 'colC', R: 'colR' };

/**
 * Custom widgets (from .mission-control/widgets) join the list at runtime, so they can be moved, hidden
 * and saved like the built-ins. Returns true when the set changed (the caller re-syncs the layout).
 * Ids a saved layout mentions but that no longer exist are simply skipped, so old layouts keep working.
 */
export function setCustomWidgets(list: { id: string; label: string; icon: string; col: Col }[]): boolean {
  const key = JSON.stringify(list);
  if (key === customKey) return false;
  customKey = key;
  for (let i = WIDGETS.length - 1; i >= 0; i--) if (WIDGETS[i].custom) WIDGETS.splice(i, 1);
  for (const w of list) WIDGETS.push({ ...w, custom: true });
  applied = ''; // force the next syncLayout
  return true;
}
let customKey = '[]';

let applied = '';
let editing = false;
let current: DeckLayout | null = null;

const colEl = (c: Col) => document.querySelector<HTMLElement>(`.deck3 > .${COLS[c]}`);

/** Put widgets where the saved layout says (no-op when nothing changed). */
export function syncLayout(layout: DeckLayout | null | undefined, force = false) {
  const key = JSON.stringify(layout ?? null);
  if (!force && key === applied && document.querySelector('.deck3')?.getAttribute('data-laid') === '1') return;
  applied = key;
  current = layout ?? null;
  const deck = document.querySelector('.deck3');
  if (!deck) return;
  deck.setAttribute('data-laid', '1');
  const placed = new Set<string>();
  for (const c of ['L', 'C', 'R'] as Col[]) {
    const host = colEl(c);
    if (!host) continue;
    const order = layout?.cols?.[c] ?? WIDGETS.filter((w) => w.col === c).map((w) => w.id);
    for (const id of order) {
      const el = document.getElementById(id);
      if (!el || placed.has(id)) continue;
      host.appendChild(el);
      placed.add(id);
    }
  }
  // widgets the saved layout doesn't know yet go to their default column, at their default position
  // (before the first default neighbour that is already there), so a new widget lands where a fresh install puts it
  for (const w of WIDGETS) {
    if (placed.has(w.id)) continue;
    const el = document.getElementById(w.id);
    const host = colEl(w.col);
    if (!el || !host) continue;
    const after = WIDGETS.slice(WIDGETS.indexOf(w) + 1).find((x) => x.col === w.col && document.getElementById(x.id)?.parentElement === host);
    host.insertBefore(el, after ? document.getElementById(after.id) : null);
    placed.add(w.id);
  }
  const hidden = new Set(layout?.hidden ?? WIDGETS.filter((w) => w.hidden).map((w) => w.id));
  for (const w of WIDGETS) document.getElementById(w.id)?.classList.toggle('w-off', hidden.has(w.id));
  decorate();
}

function save() {
  const cols = { L: [], C: [], R: [] } as Record<Col, string[]>;
  for (const c of ['L', 'C', 'R'] as Col[]) {
    const host = colEl(c);
    if (!host) continue;
    for (const el of host.children) if (WIDGETS.some((w) => w.id === el.id)) cols[c].push(el.id);
  }
  const hidden = WIDGETS.filter((w) => document.getElementById(w.id)?.classList.contains('w-off')).map((w) => w.id);
  current = { cols, hidden };
  applied = JSON.stringify(current);
  post({ type: 'deckLayout', layout: current });
  banner();
}

export const isEditing = () => editing;

export function toggleEdit(on = !editing) {
  editing = on;
  document.body.classList.toggle('layout-edit', on);
  decorate();
  banner();
}

/** In edit mode every widget gets a handle bar: drag it, or hide it. */
function decorate() {
  for (const w of WIDGETS) {
    const el = document.getElementById(w.id);
    if (!el) continue;
    let bar = el.querySelector<HTMLElement>(':scope > .w-handle');
    if (!editing) {
      bar?.remove();
      el.removeAttribute('draggable');
      continue;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'w-handle';
      el.prepend(bar);
    }
    const off = el.classList.contains('w-off');
    bar.innerHTML = `<i class="codicon codicon-gripper"></i><i class="codicon codicon-${w.icon}"></i><b>${esc(w.label)}</b><a class="lnk" data-w-toggle="${w.id}" title="${off ? 'Show' : 'Hide'} this widget"><i class="codicon codicon-${off ? 'eye-closed' : 'eye'}"></i> ${off ? 'hidden' : 'visible'}</a>`;
    el.setAttribute('draggable', 'true');
  }
}

function banner() {
  let b = document.getElementById('layout-banner');
  if (!editing) {
    b?.remove();
    return;
  }
  if (!b) {
    b = document.createElement('div');
    b.id = 'layout-banner';
    b.className = 'layout-banner';
    document.querySelector('.deck3')?.before(b);
  }
  const hidden = WIDGETS.filter((w) => document.getElementById(w.id)?.classList.contains('w-off'));
  b.innerHTML = `<i class="codicon codicon-layout-panel"></i><b>Customize layout</b><span class="dim">Drag a widget by its bar to move it (any column). Use the eye to hide or show it.</span>${
    hidden.length ? `<span class="lb-hidden">Hidden: ${hidden.map((w) => `<a class="chip" data-w-toggle="${w.id}"><i class="codicon codicon-${w.icon}"></i> ${esc(w.label)}</a>`).join('')}</span>` : ''
  }<a class="btn xs" data-pop="addw" title="Add your own widget: say what it should show and an agent writes it"><i class="codicon codicon-add"></i> Add widget</a><a class="btn xs" data-layout-reset="1"><i class="codicon codicon-discard"></i> Reset</a><a class="btn xs primary" data-layout-edit="0"><i class="codicon codicon-check"></i> Done</a>`;
}

export function toggleWidget(id: string) {
  document.getElementById(id)?.classList.toggle('w-off');
  decorate();
  save();
}

export function resetLayout() {
  post({ type: 'deckLayout', layout: null });
  syncLayout(null, true);
  banner();
}

// ───────── drag & drop between columns
let dragging: HTMLElement | null = null;
const marker = document.createElement('div');
marker.className = 'w-drop';

document.addEventListener('dragstart', (e) => {
  if (!editing) return;
  const el = (e.target as HTMLElement).closest<HTMLElement>('[draggable="true"]');
  if (!el || !WIDGETS.some((w) => w.id === el.id)) return;
  dragging = el;
  el.classList.add('w-dragging');
  e.dataTransfer?.setData('text/plain', el.id);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
});

document.addEventListener('dragover', (e) => {
  if (!dragging) return;
  const col = (e.target as HTMLElement).closest<HTMLElement>('.colL, .colC, .colR');
  if (!col) return;
  e.preventDefault();
  const items = [...col.children].filter((c) => c !== dragging && c !== marker && WIDGETS.some((w) => w.id === c.id)) as HTMLElement[];
  const after = items.find((c) => e.clientY < c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2);
  if (after) col.insertBefore(marker, after);
  else col.appendChild(marker);
});

document.addEventListener('drop', (e) => {
  if (!dragging) return;
  e.preventDefault();
  if (marker.parentElement) marker.replaceWith(dragging);
  finishDrag(true);
});

document.addEventListener('dragend', () => finishDrag(false));

function finishDrag(dropped: boolean) {
  if (!dragging) return;
  dragging.classList.remove('w-dragging');
  marker.remove();
  dragging = null;
  if (dropped) save();
}

export { current as currentLayout };
