import type { MissionState } from '../src/shared/types';
import { esc, post } from './core';

/**
 * Codebase focus mode: the Codebase card fills the dashboard (other widgets hidden) when the user
 * leaves the default Files tree for Map / List / Deps, or opens a file. Files open in a read-only
 * viewer next to the tree. A pulsing icon in the card header (or Esc) shrinks it back.
 */

let full = false;
let file: string | undefined;
let content: { path: string; text?: string; lines?: number; truncated?: boolean; error?: string } | undefined;

export const isCodeFull = () => full;

export function setCodeFull(on: boolean) {
  full = on;
  if (!on) {
    file = undefined;
    content = undefined;
  }
  sync();
}

export function openInViewer(path: string) {
  file = path;
  content = undefined;
  full = true;
  post({ type: 'readFile', path });
  sync();
}

export function onFile(m: NonNullable<typeof content>) {
  if (m.path !== file) return;
  content = m;
  sync();
}

const LANG_NOTE: Record<string, string> = { ts: 'TypeScript', tsx: 'TypeScript React', js: 'JavaScript', jsx: 'JavaScript React', py: 'Python', jac: 'Jac', md: 'Markdown', json: 'JSON', css: 'CSS', html: 'HTML', go: 'Go', rs: 'Rust', java: 'Java', yml: 'YAML', yaml: 'YAML', sh: 'Shell' };

let lastS: MissionState | undefined;
export function renderViewer(s?: MissionState) {
  if (s) lastS = s;
  const ed = document.getElementById('code-ed');
  if (!ed) return;
  if (!full || !file) {
    ed.innerHTML = '';
    return;
  }
  const key = `${file}|${content?.text?.length ?? -1}|${content?.error ?? ''}`;
  const f = lastS?.files.find((x) => x.path === file);
  const head = `<div class="ced-head"><i class="codicon codicon-file-code"></i><span class="ced-path" title="${esc(file)}">${esc(file)}</span>${
    f ? `<span class="add">+${f.added}</span><span class="del">−${f.removed}</span>${f.byAgent ? '<span class="tag bot">AGENT</span>' : ''}` : ''
  }<span class="ced-lang dim">${esc(LANG_NOTE[file.split('.').pop()?.toLowerCase() ?? ''] ?? '')}</span>
    <button class="btn xs" data-file-open="${esc(file)}" title="Open in the editor"><i class="codicon codicon-go-to-file"></i> Open in editor</button>
    ${f ? `<button class="btn xs" data-review="${esc(JSON.stringify([file]))}" data-title="${esc(file)}" title="Show the diff"><i class="codicon codicon-diff"></i> Diff</button>` : ''}
    <a class="lnk" data-ced-close="1" title="Close file"><i class="codicon codicon-close"></i></a></div>`;
  if (ed.dataset.key === key) {
    const h = ed.querySelector('.ced-head');
    if (h) h.outerHTML = head;
    return;
  }
  ed.dataset.key = key;
  let body: string;
  if (!content) body = `<div class="empty sm"><div class="scan"></div>Opening…</div>`;
  else if (content.error) body = `<div class="empty sm">${esc(content.error)}</div>`;
  else {
    const lines = (content.text ?? '').split('\n').slice(0, 8000);
    body = `<pre class="ced-code">${lines.map((l, i) => `<span class="cl2"><i>${i + 1}</i>${esc(l) || ' '}</span>`).join('')}</pre>${
      content.truncated ? '<div class="dim more-n">File truncated in the preview. Open it in the editor for the rest.</div>' : ''
    }`;
  }
  ed.innerHTML = head + `<div class="ced-body">${body}</div>`;
}

function sync() {
  const card = document.getElementById('w-code');
  if (!card) return;
  card.classList.toggle('full', full);
  card.classList.toggle('with-ed', full && !!file);
  document.body.classList.toggle('code-full', full);
  const t = document.getElementById('code-toggle');
  if (t) {
    t.innerHTML = `<i class="codicon codicon-${full ? 'screen-normal' : 'screen-full'}"></i>`;
    t.title = full ? 'Shrink back to the dashboard (Esc)' : 'Expand the codebase';
    t.classList.toggle('blink', full);
  }
  renderViewer();
}
