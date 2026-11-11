import * as fs from 'fs';
import * as path from 'path';
import { CONFIG_FILE, patchConfigFile, readConfigFile } from './config';
import { PromptTemplate, sanitizeTemplate, SELECTION_CAP, TemplateContext } from './shared/templates';
import type { FileActivity, PullRequest } from './shared/types';

/**
 * Where prompt templates live.
 *   user     → globalState (every project on this machine)
 *   project  → .mission-control.json "templates" (shared with the team)
 * Built-ins ship in the webview bundle; they are never stored.
 */
const KEY = 'agent36.templates';

export interface MementoLike {
  get<T>(key: string, def: T): T;
  update(key: string, value: unknown): Thenable<void>;
}

export class TemplateStore {
  constructor(
    private memento: MementoLike,
    private root: string | undefined,
  ) {}

  user(): PromptTemplate[] {
    const raw = this.memento.get<unknown[]>(KEY, []);
    return (Array.isArray(raw) ? raw : []).map((x) => sanitizeTemplate(x, 'user')).filter((x): x is PromptTemplate => !!x);
  }

  project(): PromptTemplate[] {
    const j = readConfigFile(this.root);
    const raw = Array.isArray(j?.templates) ? j.templates : [];
    return raw.map((x: unknown) => sanitizeTemplate(x, 'project')).filter((x: PromptTemplate | undefined): x is PromptTemplate => !!x);
  }

  /** Project templates first (the team's), then the user's own. */
  all(): PromptTemplate[] {
    return [...this.project(), ...this.user()];
  }

  /** Add or replace one template in its scope. Moving between scopes removes it from the old one. */
  async save(input: unknown, scope: 'user' | 'project', previousScope?: 'user' | 'project'): Promise<PromptTemplate | undefined> {
    const t = sanitizeTemplate(input, scope);
    if (!t) return undefined;
    if (previousScope && previousScope !== scope) await this.remove(t.id, previousScope);
    if (scope === 'project') {
      if (!this.root) return undefined;
      patchConfigFile(this.root, (j) => {
        const list: unknown[] = Array.isArray(j.templates) ? j.templates : [];
        const stored = { id: t.id, name: t.name, ...(t.description ? { description: t.description } : {}), ...(t.icon ? { icon: t.icon } : {}), body: t.body };
        const i = list.findIndex((x: any) => x && x.id === t.id);
        if (i >= 0) list[i] = stored;
        else list.push(stored);
        j.templates = list;
      });
      return t;
    }
    const list = this.user().filter((x) => x.id !== t.id);
    list.push(t);
    await this.memento.update(KEY, list.slice(-100));
    return t;
  }

  async remove(id: string, scope: 'user' | 'project'): Promise<void> {
    if (scope === 'project') {
      if (!this.root || !fs.existsSync(path.join(this.root, CONFIG_FILE))) return;
      patchConfigFile(this.root, (j) => {
        if (!Array.isArray(j.templates)) return;
        j.templates = j.templates.filter((x: any) => !x || x.id !== id);
        if (!j.templates.length) delete j.templates;
      });
      return;
    }
    await this.memento.update(
      KEY,
      this.user().filter((x) => x.id !== id),
    );
  }
}

/** The auto-filled variables, from what the controller already knows plus the active editor. */
export function buildContext(input: {
  branch?: string;
  repo?: string;
  workspace?: string;
  files: FileActivity[];
  prs: PullRequest[];
  activeFile?: string;
  selection?: string;
}): TemplateContext {
  const ctx: TemplateContext = { date: new Date().toISOString().slice(0, 10) };
  if (input.branch) ctx.branch = input.branch;
  ctx.repo = input.repo || input.workspace || undefined;
  if (input.files.length) {
    const lines = input.files.slice(0, 40).map((f) => `${f.status === '?' ? 'U' : f.status} ${f.path}${f.added || f.removed ? ` (+${f.added} −${f.removed})` : ''}`);
    if (input.files.length > 40) lines.push(`… and ${input.files.length - 40} more`);
    ctx.changedFiles = lines.join('\n');
  }
  if (input.activeFile) ctx.activeFile = input.activeFile;
  if (input.selection?.trim()) ctx.selection = input.selection.length > SELECTION_CAP ? input.selection.slice(0, SELECTION_CAP) + '\n…' : input.selection;
  const failing = input.prs.find((p) => p.ci === 'fail');
  if (failing) {
    ctx.failingPR = `#${failing.number} ${failing.title} (${failing.url})`;
    ctx.failingCI = failing.ciSummary || 'CI failing';
  }
  return ctx;
}
