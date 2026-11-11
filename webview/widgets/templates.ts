import type { MissionState } from '../../src/shared/types';
import { BUILTIN_TEMPLATES, CONTEXT_HELP, looksLikeSecret, parseVars, PromptTemplate, renderTemplate, slugify, TEMPLATE_ICONS, TemplateContext, TemplateVar } from '../../src/shared/templates';
import { esc, post, setHtml, ui } from '../core';

/**
 * Prompt templates: pick one, fill the blanks, put the prompt in the command bar or launch it.
 *   widget   → the list (right column, above Codebase)
 *   'tpl'    → fill popup: one field per variable, live preview, Put in task bar / Launch now
 *   'tpl-edit' → editor: name, description, icon, scope (Just me / This project), body
 *   'tpl-pick' → the picker the command bar's button opens
 * The filter box and the form fields are never inside re-rendered markup.
 */

const SCOPE_LABEL: Record<PromptTemplate['scope'], string> = { builtin: 'Built in', user: 'Just me', project: 'This project' };

export function allTemplates(s: MissionState | undefined): PromptTemplate[] {
  return [...(s?.templates ?? []), ...BUILTIN_TEMPLATES];
}

const find = (s: MissionState | undefined, id: string, scope?: string) => allTemplates(s).find((t) => t.id === id && (!scope || t.scope === scope));

// ───────── the list
let filter = '';
export function setTemplateFilter(q: string) {
  filter = q;
}

function matches(t: PromptTemplate, q: string) {
  if (!q) return true;
  return `${t.name} ${t.description ?? ''} ${t.scope}`.toLowerCase().includes(q);
}

function rowHtml(t: PromptTemplate, pick = false) {
  const own = t.scope !== 'builtin';
  const act = pick
    ? ''
    : own
      ? `<a class="btn xs icon tpl-act" data-tpl-edit="${esc(t.id)}" data-scope="${t.scope}" title="Edit"><i class="codicon codicon-edit"></i></a>`
      : `<a class="btn xs icon tpl-act" data-tpl-dup="${esc(t.id)}" title="Duplicate to edit"><i class="codicon codicon-copy"></i></a>`;
  return `<div class="tpl" data-tpl-use="${esc(t.id)}" data-scope="${t.scope}" title="${esc(t.description ?? t.name)}">
    <span class="tpl-ic"><i class="codicon codicon-${esc(t.icon || 'note')}"></i></span>
    <span class="tpl-m"><b>${esc(t.name)}</b><small><span class="tpl-desc">${esc(t.description ?? '')}</span>${own ? `<i class="tpl-scope">${SCOPE_LABEL[t.scope]}</i>` : ''}</small></span>
    ${act}<a class="btn xs primary tpl-use" data-tpl-use="${esc(t.id)}" data-scope="${t.scope}">Use</a>
  </div>`;
}

function listHtml(s: MissionState, pick = false) {
  const q = filter.trim().toLowerCase();
  const list = allTemplates(s).filter((t) => matches(t, q));
  if (!list.length) return `<div class="empty sm">No template matches “${esc(filter)}”.</div>`;
  return list.map((t) => rowHtml(t, pick)).join('');
}

/** The Templates card (dashboard). The filter input lives in the shell, outside this markup. */
export function renderTemplates(s: MissionState) {
  const n = allTemplates(s).length;
  const q = document.getElementById('tpl-q') as HTMLInputElement | null;
  if (q) q.hidden = n <= 6 && !filter;
  setHtml('b-d-templates', listHtml(s));
}

// ───────── fill popup
let fill: { t: PromptTemplate; vars: TemplateVar[]; key: number; ctx?: TemplateContext } | undefined;
let ctxKey = 0;

export function startFill(id: string, scope: string | undefined, s: MissionState) {
  const t = find(s, id, scope);
  if (!t) return false;
  fill = { t, vars: parseVars(t.body), key: ++ctxKey };
  if (fill.vars.some((v) => v.auto)) post({ type: 'templateContext', key: fill.key });
  return true;
}

export const fillTitle = () => fill?.t.name ?? 'Template';

function fieldHtml(v: TemplateVar) {
  const id = `tv-${v.name}`;
  const hint = v.auto ? `<small>${esc(CONTEXT_HELP[v.name as keyof TemplateContext])}</small>` : v.default !== undefined && !v.choices ? `<small>default: ${esc(v.default.length > 40 ? v.default.slice(0, 39) + '…' : v.default)}</small>` : '';
  const label = `<span>${esc(v.label)}${hint}</span>`;
  if (v.choices) return `<label class="sv-f tpl-f"><span>${esc(v.label)}</span><select id="${id}" data-tv="${esc(v.name)}">${v.choices.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select></label>`;
  if (v.long || v.auto) return `<label class="sv-f tpl-f">${label}<textarea id="${id}" data-tv="${esc(v.name)}" rows="${v.long ? 3 : 1}" spellcheck="false" placeholder="${esc(v.default ?? (v.auto ? 'filled in from your workspace…' : ''))}"></textarea></label>`;
  return `<label class="sv-f tpl-f">${label}<input id="${id}" data-tv="${esc(v.name)}" type="text" autocomplete="off" spellcheck="false" placeholder="${esc(v.default ?? '')}" /></label>`;
}

export function fillBody(): string {
  if (!fill) return '';
  const { t, vars } = fill;
  const plain = vars.filter((v) => !v.auto);
  const auto = vars.filter((v) => v.auto);
  return `${t.description ? `<p class="cn-lead">${esc(t.description)}</p>` : ''}
    <div class="tpl-form">${plain.map(fieldHtml).join('') || ''}
    ${auto.length ? `<div class="sv-sec"><b><i class="codicon codicon-sparkle"></i> From your workspace</b> <small class="dim">pre-filled, edit as you like</small></div>${auto.map(fieldHtml).join('')}` : ''}</div>
    <div class="sv-sec"><b><i class="codicon codicon-eye"></i> Prompt</b></div>
    <pre class="tpl-prev" id="tpl-preview"></pre>
    <div class="cn-foot"><span class="dim tpl-foot-l">${vars.length ? `${vars.length} blank${vars.length === 1 ? '' : 's'}` : 'No blanks to fill'}${t.scope === 'builtin' ? ` · <a class="lnk" data-tpl-dup="${esc(t.id)}">duplicate to edit</a>` : ` · <a class="lnk" data-tpl-edit="${esc(t.id)}" data-scope="${t.scope}">edit</a>`}</span>
      <span class="tpl-foot-r"><a class="btn" data-tpl-put="1" title="Fill the command bar; you can still edit it and pick where it runs"><i class="codicon codicon-arrow-down"></i> Put in task bar</a><a class="btn primary" data-tpl-launch="1" title="Start an agent with this prompt now">Launch now</a></span></div>`;
}

/** Current values from the form (empty strings for untouched fields). */
function values(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('#dpop [data-tv]')) out[el.dataset.tv!] = el.value;
  return out;
}

export function fillPrompt(): string {
  return fill ? renderTemplate(fill.t.body, values()).trim() : '';
}

/** Redraw only the preview element (the form keeps focus and caret). */
export function fillPreview() {
  const el = document.getElementById('tpl-preview');
  if (!el || !fill) return;
  const text = fillPrompt();
  if (el.textContent !== text) el.textContent = text;
  // unfilled blanks stay visible as {{name}}: mark them so the user sees what is missing
  const missing = /\{\{[^}]+\}\}/.test(text);
  el.classList.toggle('has-missing', missing);
}

/** Called after the popup body is (re)drawn: put the known context values into empty fields. */
export function afterFillRender() {
  if (!fill) return;
  if (fill.ctx) applyContext(fill.ctx);
  fillPreview();
  const first = document.querySelector<HTMLElement>('#dpop [data-tv]');
  first?.focus();
}

function applyContext(ctx: TemplateContext) {
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('#dpop [data-tv]')) {
    const name = el.dataset.tv as keyof TemplateContext;
    const v = ctx[name];
    if (v === undefined || el.dataset.touched) continue;
    if (el.value !== v) el.value = v;
  }
}

/** Reply to a templateContext request. Replies for an older request (or a closed popup) are dropped. */
export function onTemplateContext(m: { key: number; ctx: TemplateContext }) {
  if (!fill || m.key !== fill.key) return;
  fill.ctx = m.ctx;
  applyContext(m.ctx);
  fillPreview();
}

/** Typing in a field: remember it was touched (context must not overwrite it) and refresh the preview. */
export function fillInput(el: HTMLElement) {
  el.dataset.touched = '1';
  fillPreview();
}

export function putInTaskBar(text: string) {
  const input = document.getElementById('cb-input') as HTMLInputElement | null;
  if (!input) return;
  input.value = text;
  input.focus();
  input.setSelectionRange(text.length, text.length);
  input.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

export function launchPrompt(text: string) {
  if (!text.trim()) return;
  const sel = document.getElementById('cb-mode') as HTMLSelectElement | null;
  const mode = (sel?.value as typeof ui.cbMode) || ui.cbMode;
  post({ type: 'launch', prompt: text, mode });
}

// ───────── editor popup
let edit: { draft: PromptTemplate; previousScope?: 'user' | 'project'; isNew: boolean; warned: boolean } | undefined;

export function startEdit(which: 'new' | 'dup' | 'edit', id: string | undefined, scope: string | undefined, s: MissionState, body?: string) {
  if (which === 'new') {
    edit = { draft: { id: '', name: '', body: body ?? '', scope: 'user', icon: 'note' }, isNew: true, warned: false };
    return true;
  }
  const t = id ? find(s, id, which === 'edit' ? scope : undefined) : undefined;
  if (!t) return false;
  if (which === 'dup') {
    edit = { draft: { ...t, id: '', name: `${t.name} (copy)`, scope: 'user' }, isNew: true, warned: false };
    return true;
  }
  if (t.scope === 'builtin') return false;
  edit = { draft: { ...t }, previousScope: t.scope, isNew: false, warned: false };
  return true;
}

export const editTitle = () => (edit?.isNew ? 'New template' : `Edit · ${edit?.draft.name ?? ''}`);

export function editBody(s: MissionState): string {
  if (!edit) return '';
  const d = edit.draft;
  const hasProject = s.hasWorkspace;
  return `<div class="sv-row"><label class="sv-f"><span>Name</span><input id="te-name" type="text" value="${esc(d.name)}" placeholder="Fix a flaky test" autocomplete="off" spellcheck="false" /></label>
      <label class="sv-f"><span>Icon</span><select id="te-icon">${TEMPLATE_ICONS.map((i) => `<option value="${i}" ${(d.icon || 'note') === i ? 'selected' : ''}>${i}</option>`).join('')}</select></label></div>
    <label class="sv-f"><span>Description<small>one line, shown in the list</small></span><input id="te-desc" type="text" value="${esc(d.description ?? '')}" placeholder="What this prompt is for" autocomplete="off" /></label>
    <label class="sv-f"><span>Prompt<small>blanks: {{name}} · {{name|default}} · {{level:low,medium,high}} · {{notes_long}} for a multi-line field</small></span><textarea id="te-body" rows="10" spellcheck="false" placeholder="Fix {{what}} on branch {{branch}}…">${esc(d.body)}</textarea></label>
    <div class="tpl-vars" id="te-vars"></div>
    <div class="sv-sec"><b><i class="codicon codicon-account"></i> Who sees it</b></div>
    <div class="tpl-scope-pick">
      <label class="cn-opt ${d.scope !== 'project' ? 'rec' : ''}"><input type="radio" name="te-scope" value="user" ${d.scope !== 'project' ? 'checked' : ''}/><span><b>Just me</b><small>every project on this machine</small></span></label>
      <label class="cn-opt ${d.scope === 'project' ? 'rec' : ''} ${hasProject ? '' : 'off'}"><input type="radio" name="te-scope" value="project" ${d.scope === 'project' ? 'checked' : ''} ${hasProject ? '' : 'disabled'}/><span><b>This project</b><small>saved in .mission-control.json, shared with the team</small></span></label>
    </div>
    <div class="err sv-err" id="te-err" hidden></div>
    <div class="cn-foot">${edit.isNew ? '<span></span>' : `<a class="lnk bad" data-tpl-remove="${esc(d.id)}" data-scope="${d.scope}">Delete</a>`}<a class="btn primary" data-tpl-save="1">Save</a></div>`;
}

/** The detected-variables line under the body, updated without touching the form. */
export function editLive() {
  const el = document.getElementById('te-vars');
  const body = (document.getElementById('te-body') as HTMLTextAreaElement | null)?.value ?? '';
  if (!el) return;
  const vars = parseVars(body);
  const html = vars.length
    ? `<span class="dim">Blanks:</span> ${vars.map((v) => `<code title="${esc(v.auto ? CONTEXT_HELP[v.name as keyof TemplateContext] : v.choices ? `choice of ${v.choices.join(', ')}` : v.default !== undefined ? `default: ${v.default}` : v.long ? 'multi-line' : 'text')}" class="${v.auto ? 'auto' : ''}">${esc(v.name)}${v.auto ? ' ✦' : ''}</code>`).join(' ')}<span class="dim tiny-h"> ✦ filled in automatically</span>`
    : '<span class="dim">No blanks yet. Write <code>{{something}}</code> to add one; <code>{{branch}}</code>, <code>{{changedFiles}}</code>, <code>{{activeFile}}</code>, <code>{{selection}}</code> fill themselves.</span>';
  if (el.innerHTML !== html) el.innerHTML = html;
}

const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value ?? '').trim();

/** Validate and build the template to save; `error` to show, `warn` asks for a second click. */
export function editSave(s: MissionState): { template?: PromptTemplate; previousScope?: 'user' | 'project'; error?: string; warn?: string } {
  if (!edit) return { error: 'Nothing to save.' };
  const name = val('te-name');
  const body = ((document.getElementById('te-body') as HTMLTextAreaElement | null)?.value ?? '').trim();
  const scope = (document.querySelector<HTMLInputElement>('input[name="te-scope"]:checked')?.value as 'user' | 'project') || 'user';
  if (!name) return { error: 'Give the template a name.' };
  if (!body) return { error: 'The prompt is empty.' };
  if (looksLikeSecret(body) && !edit.warned) {
    edit.warned = true;
    return { warn: 'This looks like it contains a token or password. Templates are plain text (project ones are committed). Click Save again to keep it anyway.' };
  }
  let id = edit.draft.id || slugify(name);
  if (edit.isNew) {
    // keep ids unique within the scope it goes to
    const taken = new Set(allTemplates(s).filter((t) => t.scope === scope || t.scope === 'builtin').map((t) => t.id));
    let n = 2;
    const base = id;
    while (taken.has(id)) id = `${base}-${n++}`;
  }
  const template: PromptTemplate = { id, name, body, scope, icon: val('te-icon') || 'note' };
  const desc = val('te-desc');
  if (desc) template.description = desc;
  return { template, previousScope: edit.previousScope };
}

export const saveTemplate = (template: PromptTemplate, previousScope?: 'user' | 'project') => post({ type: 'templates', op: 'save', template, previousScope });
export const removeTemplate = (id: string, scope: 'user' | 'project') => post({ type: 'templates', op: 'remove', id, scope });

// ───────── command bar picker
export function pickHead() {
  return `<i class="codicon codicon-symbol-snippet"></i><b>Prompt templates</b><input id="tpl-q2" class="sess-q" placeholder="Filter…" autocomplete="off" />`;
}

export function pickBody(s: MissionState) {
  const typed = ((document.getElementById('cb-input') as HTMLInputElement | null)?.value ?? '').trim();
  return `${listHtml(s, true)}<div class="svc-foot"><a class="lnk" data-tpl-new="1"><i class="codicon codicon-add"></i> New template</a>${typed ? `<a class="lnk" data-tpl-save-bar="1" title="Turn what you typed into a template"><i class="codicon codicon-save"></i> Save what I typed as a template</a>` : '<span class="dim">Type in the bar first to save it as a template</span>'}</div>`;
}

/** Keep the two filter boxes (card header, picker) in sync without re-rendering them. */
export function syncFilterInputs() {
  for (const el of document.querySelectorAll<HTMLInputElement>('#tpl-q, #tpl-q2')) if (document.activeElement !== el && el.value !== filter) el.value = filter;
}

export const templateFilter = () => filter;
