import type { MissionState } from '../src/shared/types';
import { esc, post } from './core';

/**
 * Codebase focus mode + editor. The Codebase card fills the dashboard (other widgets hidden) when
 * the user presses "Editor", leaves the Files tree for Map / List / Deps, or opens a file. Files
 * open in an editor next to the tree: edit, Ctrl+S to save (through VS Code, so undo and
 * format-on-save apply). If the file changed underneath (an agent edited it) the save is refused
 * and the user can reload. The pulsing icon in the card header (or Esc) shrinks it back; unsaved
 * edits are kept until the file is closed.
 */

interface Loaded {
  path: string;
  text?: string;
  hash?: string;
  truncated?: boolean;
  error?: string;
}

let full = false;
let file: string | undefined;
let loaded: Loaded | undefined;
let draft: string | undefined; // unsaved text
let status: { kind: 'saving' | 'saved' | 'error' | 'conflict'; msg?: string } | undefined;
let lastS: MissionState | undefined;

export const isCodeFull = () => full;
const dirty = () => draft !== undefined && loaded?.text !== undefined && draft !== loaded.text;

/** Turn focus mode on/off. Shrinking keeps the open file (and unsaved edits) unless `dropFile`. */
export function setCodeFull(on: boolean, dropFile = false) {
  full = on;
  if (dropFile) {
    file = undefined;
    loaded = undefined;
    draft = undefined;
    status = undefined;
  }
  sync();
}

export function openInViewer(path: string) {
  if (path !== file || !dirty()) {
    file = path;
    loaded = undefined;
    draft = undefined;
    status = undefined;
    post({ type: 'readFile', path });
  }
  full = true;
  sync();
}

/** "Editor" button: open focus mode on the file that is open already, else the most recently changed one. */
export function openEditor(s: MissionState) {
  if (file) return setCodeFull(true);
  const recent = [...s.files].filter((f) => f.status !== 'D').sort((a, b) => (b.lastTouched ?? '').localeCompare(a.lastTouched ?? ''))[0];
  if (recent) openInViewer(recent.path);
  else setCodeFull(true);
}

export function onFile(m: Loaded) {
  if (m.path !== file) return;
  loaded = m;
  draft = undefined;
  status = undefined;
  sync(true);
}

export function onSaved(m: { path: string; ok?: boolean; conflict?: boolean; text?: string; hash?: string; error?: string }) {
  if (m.path !== file) return;
  if (m.ok) {
    loaded = { path: m.path, text: m.text, hash: m.hash };
    const ta = textarea();
    // format-on-save may have changed the text: show what is on disk now
    if (ta && m.text !== undefined && ta.value !== m.text) {
      ta.value = m.text;
      gutter();
    }
    draft = undefined;
    status = { kind: 'saved' };
    setTimeout(() => {
      if (status?.kind === 'saved') {
        status = undefined;
        head();
      }
    }, 2000);
  } else status = { kind: m.conflict ? 'conflict' : 'error', msg: m.error };
  head();
}

export function saveFile() {
  if (!file || !loaded?.hash || !dirty() || loaded.truncated) return;
  status = { kind: 'saving' };
  post({ type: 'writeFile', path: file, text: draft!, base: loaded.hash });
  head();
}

const LANG: Record<string, string> = { ts: 'TypeScript', tsx: 'TypeScript React', js: 'JavaScript', jsx: 'JavaScript React', py: 'Python', jac: 'Jac', md: 'Markdown', json: 'JSON', css: 'CSS', html: 'HTML', go: 'Go', rs: 'Rust', java: 'Java', yml: 'YAML', yaml: 'YAML', sh: 'Shell', toml: 'TOML' };
const textarea = () => document.querySelector<HTMLTextAreaElement>('#code-ed .ced-ta');

function headHtml() {
  if (!file) return '';
  const f = lastS?.files.find((x) => x.path === file);
  const st = status
    ? status.kind === 'saving'
      ? '<span class="ced-st">saving…</span>'
      : status.kind === 'saved'
        ? '<span class="ced-st ok"><i class="codicon codicon-check"></i> saved</span>'
        : `<span class="ced-st bad" title="${esc(status.msg ?? '')}"><i class="codicon codicon-warning"></i> ${status.kind === 'conflict' ? 'changed on disk' : 'save failed'}</span>${
            status.kind === 'conflict' ? `<button class="btn xs" data-ced-reload="${esc(file)}" title="Discard your edits and load the current file">Reload</button>` : ''
          }`
    : dirty()
      ? '<span class="ced-st dirty">● unsaved</span>'
      : '';
  const ro = loaded?.truncated || loaded?.error;
  return `<i class="codicon codicon-file-code"></i><span class="ced-path" title="${esc(file)}">${esc(file)}</span>${
    f ? `<span class="add">+${f.added}</span><span class="del">−${f.removed}</span>${f.byAgent ? '<span class="tag bot">AGENT</span>' : ''}` : ''
  }${st}<span class="ced-lang dim">${esc(LANG[file.split('.').pop()?.toLowerCase() ?? ''] ?? '')}${loaded?.truncated ? ' · read-only (large file)' : ''}</span>
    ${ro ? '' : `<button class="btn xs ${dirty() ? 'primary' : ''}" data-ced-save="1" ${dirty() ? '' : 'disabled'} title="Save (Ctrl+S)"><i class="codicon codicon-save"></i> Save</button>`}
    <button class="btn xs" data-file-open="${esc(file)}" title="Open in a VS Code editor"><i class="codicon codicon-go-to-file"></i> Open</button>
    ${f ? `<button class="btn xs" data-review="${esc(JSON.stringify([file]))}" data-title="${esc(file)}" title="Show the diff"><i class="codicon codicon-diff"></i> Diff</button>` : ''}
    <a class="lnk" data-ced-close="1" title="Close file"><i class="codicon codicon-close"></i></a>`;
}

function head() {
  const h = document.querySelector('#code-ed .ced-head');
  if (h) h.innerHTML = headHtml();
  document.getElementById('code-toggle')?.classList.toggle('has-dirty', dirty());
}

function gutter() {
  const ta = textarea();
  const g = document.querySelector<HTMLElement>('#code-ed .ced-gutter');
  if (!ta || !g) return;
  const n = ta.value.split('\n').length;
  if (Number(g.dataset.n) !== n) {
    g.dataset.n = String(n);
    g.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
  }
  g.scrollTop = ta.scrollTop;
}

/** Draw the editor pane. `force` replaces the text (new file loaded). */
export function renderViewer(s?: MissionState, force = false) {
  if (s) lastS = s;
  const ed = document.getElementById('code-ed');
  if (!ed) return;
  if (!full) return;
  if (!file) {
    ed.innerHTML = `<div class="ced-empty"><i class="codicon codicon-edit"></i><b>Editor</b><span>Click a file in the tree to open it here. Edit, then <kbd>Ctrl</kbd>+<kbd>S</kbd> to save.</span></div>`;
    ed.dataset.key = '';
    return;
  }
  const key = `${file}|${loaded ? (loaded.error ?? loaded.hash) : 'loading'}`;
  if (!force && ed.dataset.key === key) {
    head();
    return;
  }
  ed.dataset.key = key;
  let body: string;
  if (!loaded) body = `<div class="empty sm"><div class="scan"></div>Opening…</div>`;
  else if (loaded.error) body = `<div class="empty sm">${esc(loaded.error)}</div>`;
  else
    body = `<div class="ced-wrap"><pre class="ced-gutter" aria-hidden="true"></pre><textarea class="ced-ta" spellcheck="false" wrap="off" ${loaded.truncated ? 'readonly' : ''}>${esc(draft ?? loaded.text ?? '')}</textarea></div>`;
  ed.innerHTML = `<div class="ced-head">${headHtml()}</div><div class="ced-body">${body}</div>`;
  const ta = textarea();
  if (ta) {
    ta.addEventListener('input', () => {
      draft = ta.value;
      if (status?.kind !== 'conflict') status = undefined;
      gutter();
      head();
    });
    ta.addEventListener('scroll', gutter);
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveFile();
      } else if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        const { selectionStart: a, selectionEnd: b } = ta;
        ta.setRangeText('  ', a, b, 'end');
        ta.dispatchEvent(new Event('input'));
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        ta.blur();
      }
    });
    gutter();
  }
}

function sync(force = false) {
  const card = document.getElementById('w-code');
  if (!card) return;
  card.classList.toggle('full', full);
  card.classList.toggle('with-ed', full);
  document.body.classList.toggle('code-full', full);
  const t = document.getElementById('code-toggle');
  if (t) {
    t.innerHTML = full ? '<i class="codicon codicon-screen-normal"></i>' : `<i class="codicon codicon-edit"></i> Editor${file && dirty() ? ' ●' : ''}`;
    t.title = full ? 'Shrink back to the dashboard (Esc). Unsaved edits are kept.' : 'Open the editor: the codebase takes the whole dashboard';
    t.classList.toggle('blink', full);
    t.classList.toggle('icon', full);
  }
  renderViewer(undefined, force);
}
