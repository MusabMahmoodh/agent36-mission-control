// Prompt templates: shared by the extension host and the webview. Pure functions, no vscode import.

/** A reusable prompt. Built-ins ship here; users add their own (globalState) or the project's (.mission-control.json). */
export interface PromptTemplate {
  id: string;
  name: string;
  description?: string;
  /** codicon name */
  icon?: string;
  body: string;
  scope: 'builtin' | 'user' | 'project';
}

/** One blank in a template: `{{name}}`, `{{name|default}}`, `{{name:a,b,c}}`. */
export interface TemplateVar {
  name: string;
  /** "changed_files" → "Changed files" */
  label: string;
  default?: string;
  /** rendered as a select */
  choices?: string[];
  /** multi-line field: the name ends in `_long`, or the token is `{{name|textarea}}` */
  long: boolean;
  /** pre-filled by the extension host (branch, changed files, selection…) */
  auto: boolean;
}

/** Values the extension host can fill in. Every one is editable in the form. */
export interface TemplateContext {
  branch?: string;
  changedFiles?: string;
  activeFile?: string;
  selection?: string;
  repo?: string;
  failingPR?: string;
  failingCI?: string;
  date?: string;
}

export const CONTEXT_VARS: (keyof TemplateContext)[] = ['branch', 'changedFiles', 'activeFile', 'selection', 'repo', 'failingPR', 'failingCI', 'date'];
export const CONTEXT_HELP: Record<keyof TemplateContext, string> = {
  branch: 'current git branch',
  changedFiles: 'uncommitted changes, one per line',
  activeFile: 'the file open in the editor',
  selection: 'the selected text (up to 4 KB)',
  repo: 'owner/repo, or the folder name',
  failingPR: 'the first open pull request with failing CI',
  failingCI: 'what failed on that pull request',
  date: 'today, YYYY-MM-DD',
};

/** Max length of the editor selection sent to a template. */
export const SELECTION_CAP = 4096;

const TOKEN = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:(:)\s*([^}]*?)|(\|)\s*([^}]*?))?\s*\}\}/g;

const LABELS: Record<string, string> = { failingPR: 'Failing PR', failingCI: 'Failing CI', changedFiles: 'Changed files', activeFile: 'Active file' };
const labelOf = (name: string) => {
  if (LABELS[name]) return LABELS[name];
  const words = name
    .replace(/_long$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim()
    .toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : name;
};

/** The variables in a body, in order of first appearance (one entry per name). */
export function parseVars(body: string): TemplateVar[] {
  const seen = new Map<string, TemplateVar>();
  for (const m of body.matchAll(TOKEN)) {
    const [, name, colon, list, pipe, def] = m;
    let v = seen.get(name);
    if (!v) {
      v = { name, label: labelOf(name), long: /_long$/i.test(name), auto: (CONTEXT_VARS as string[]).includes(name) };
      seen.set(name, v);
    }
    if (colon && list !== undefined) {
      const choices = list.split(',').map((x) => x.trim()).filter(Boolean);
      if (choices.length) {
        v.choices = choices;
        v.default ??= choices[0];
      }
    } else if (pipe && def !== undefined) {
      if (def.trim() === 'textarea') v.long = true;
      else if (v.default === undefined) v.default = def;
    }
    if (name === 'selection' || name === 'changedFiles') v.long = true;
  }
  return [...seen.values()];
}

/**
 * Fill a body. A variable with a value (or a default) is replaced; one with neither stays as written
 * (a `|textarea` hint is dropped), so a half-filled prompt still shows what is missing.
 */
export function renderTemplate(body: string, values: Record<string, string | undefined>): string {
  const vars = new Map(parseVars(body).map((v) => [v.name, v]));
  return body.replace(TOKEN, (whole, name: string, _c, _list, pipe, def) => {
    const given = values[name];
    if (given !== undefined && given !== '') return given;
    const d = vars.get(name)?.default;
    if (d !== undefined) return d;
    return pipe && def?.trim() === 'textarea' ? `{{${name}}}` : whole;
  });
}

/** Something that looks like a credential: templates are shared files, so warn before saving one. */
export function looksLikeSecret(text: string): boolean {
  return [
    /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})\b/,
    /\b(sk|rk)-[A-Za-z0-9_-]{20,}\b/, // OpenAI / Anthropic / Stripe style
    /\b(nfp|rnd|glpat|xox[abp]|npm)_[A-Za-z0-9_-]{16,}\b/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bAIza[0-9A-Za-z_-]{30,}\b/,
    /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // JWT
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['"]?[^\s'"{}]{8,}/i,
    /\bBearer\s+[A-Za-z0-9._-]{20,}/,
    /:\/\/[^\s/:@]+:[^\s/@]{4,}@/, // user:pass@host in a URL
  ].some((re) => re.test(text));
}

/** A valid, trimmed template or undefined (used for anything read from a file or a message). */
export function sanitizeTemplate(x: unknown, scope: PromptTemplate['scope']): PromptTemplate | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const t = x as Record<string, unknown>;
  const name = typeof t.name === 'string' ? t.name.trim().slice(0, 80) : '';
  const body = typeof t.body === 'string' ? t.body.trim().slice(0, 20_000) : '';
  if (!name || !body) return undefined;
  const id = typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(t.id) ? t.id : slugify(name);
  const out: PromptTemplate = { id, name, body, scope };
  if (typeof t.description === 'string' && t.description.trim()) out.description = t.description.trim().slice(0, 200);
  if (typeof t.icon === 'string' && /^[a-z0-9-]{1,40}$/.test(t.icon)) out.icon = t.icon;
  return out;
}

export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'template';
}

/** Icons offered in the editor (all codicons that ship with VS Code). */
export const TEMPLATE_ICONS = ['note', 'bug', 'rocket', 'tools', 'beaker', 'git-pull-request', 'book', 'search', 'zap', 'lightbulb', 'checklist', 'shield', 'wrench', 'comment-discussion', 'flame', 'sparkle'];

export const BUILTIN_TEMPLATES: PromptTemplate[] = [
  {
    id: 'fix-bug',
    name: 'Fix a bug',
    description: 'Reproduce, find the cause, fix it, add a regression test.',
    icon: 'bug',
    scope: 'builtin',
    body: `Fix this bug: {{summary}}

How to see it: {{steps_long|textarea}}
Expected: {{expected}}

Context: branch {{branch}} in {{repo}}. Uncommitted changes:
{{changedFiles|none}}

Constraints:
- Find the root cause before changing anything; explain it in one or two sentences.
- Keep the fix as small as possible. Don't refactor nearby code.
- Add a regression test that fails before the fix and passes after.

Done when: the test suite passes, the new test covers the bug, and you've listed the files you changed.`,
  },
  {
    id: 'build-feature',
    name: 'Build a feature',
    description: 'Goal, scope, constraints and a definition of done.',
    icon: 'rocket',
    scope: 'builtin',
    body: `Build this feature: {{feature}}

Why: {{why}}
In scope: {{scope_long|textarea}}
Out of scope: {{out_of_scope|nothing specific}}

Context: branch {{branch}} in {{repo}}.

Constraints:
- Follow the patterns already in the codebase (look at a similar feature first).
- Keep changes narrow; don't restructure files you don't need to touch.
- Add tests for the new behaviour. Update docs if the feature is user-facing.
- Size: {{size:small,medium,large}}. Check in with me before going beyond that.

Done when: it works end to end, tests pass, and you've summarised what changed and how to try it.`,
  },
  {
    id: 'refactor',
    name: 'Refactor safely',
    description: 'Behaviour-preserving changes with tests as the safety net.',
    icon: 'tools',
    scope: 'builtin',
    body: `Refactor {{target}} so that {{goal}}.

Context: branch {{branch}} in {{repo}}. Start from {{activeFile|the relevant files}}.

Rules:
- Behaviour must not change. Run the existing tests first and make sure they pass; if coverage is thin, add characterisation tests before refactoring.
- Work in small steps; keep the code building after each one.
- Don't rename public APIs or change file layout unless the goal needs it. If it does, list every call site you touched.
- No drive-by changes outside {{target}}.

Done when: tests pass unchanged (plus any you added), and you've written a short before/after summary with the trade-offs.`,
  },
  {
    id: 'write-tests',
    name: 'Write tests for…',
    description: 'Cover a module: happy paths, edges, failures.',
    icon: 'beaker',
    scope: 'builtin',
    body: `Write tests for {{target}}. Start from {{activeFile|the file I named}}.

Focus: {{focus:behaviour,edge cases,error handling,regressions}}
Framework and style: the one already used in {{repo}} (look at the existing tests first).

Cover:
- the main happy paths
- edge cases (empty input, limits, unusual but valid input)
- failure modes (bad input, errors from dependencies)

Constraints:
- Test behaviour, not implementation details; no asserting on private internals.
- Mock only what's slow or external. Keep each test independent.
- Don't change production code except to make it testable, and tell me when you do.

Done when: the tests run green, each test name says what it checks, and you've noted anything that looked like a real bug.`,
  },
  {
    id: 'review-changes',
    name: 'Review my changes',
    description: 'A careful review of the working tree or a pull request.',
    icon: 'git-pull-request',
    scope: 'builtin',
    body: `Review {{what|my uncommitted changes}} on branch {{branch}} in {{repo}}.

Changed files:
{{changedFiles|see git status}}

Look for, in this order: correctness bugs, security problems, missing error handling, behaviour changes that aren't covered by tests, and anything that would surprise the next reader.
Depth: {{depth:quick,normal,thorough}}.

For each finding give the file and line, what's wrong, why it matters and a concrete fix. Rank by severity. Skip style nits unless they hide a bug.

End with a one-line verdict: ready to merge, or what must change first.`,
  },
  {
    id: 'explain-code',
    name: 'Explain this code',
    description: 'What it does, how it fits, and what to watch out for.',
    icon: 'book',
    scope: 'builtin',
    body: `Explain {{activeFile|this code}}.

Selected part, if any:
{{selection}}

Audience: {{audience:a new teammate,me (I know the stack),a non-engineer}}.

Cover:
1. What it does and why it exists (one paragraph).
2. How data flows through it and what calls it.
3. The non-obvious parts: invariants, gotchas, anything that would break if changed carelessly.
4. Open questions or smells you notice.

Keep it concrete: quote the lines you refer to. Don't change any code.`,
  },
  {
    id: 'failing-ci',
    name: 'Investigate failing CI',
    description: 'Read the logs, find the cause, fix or report.',
    icon: 'debug',
    scope: 'builtin',
    body: `CI is failing on {{failingPR|this pull request}}: {{failingCI|see the checks}}.

Branch: {{branch}} in {{repo}}.

Steps:
1. Read the failing job's log and identify the first real error (not the fallout after it).
2. Reproduce it locally if you can. If it's flaky, say how you know.
3. Fix the cause. If the fix is outside this change (infra, a flaky test, a secret), stop and tell me what you found instead of working around it.

Constraints: don't disable tests, retry blindly or loosen checks to make it pass.

Done when: you've explained the cause in two sentences, pushed a fix or told me why not, and said how to confirm it's green.`,
  },
  {
    id: 'performance',
    name: 'Performance pass',
    description: 'Measure first, then fix the biggest cost.',
    icon: 'zap',
    scope: 'builtin',
    body: `Make {{target}} faster. Symptom: {{symptom}}
Target: {{goal|noticeably faster, with numbers}}

Context: branch {{branch}} in {{repo}}.

Method:
1. Measure before you change anything (timing, profiler, counts). Write the numbers down.
2. Find the single biggest cost. Fix that first; don't micro-optimise elsewhere.
3. Measure again with the same method.

Constraints:
- Behaviour must not change; tests must still pass.
- No new dependencies without asking.
- Prefer doing less work (caching, skipping, batching) over clever code.

Done when: you report before/after numbers, what you changed and why, and what you'd try next if more is needed.`,
  },
];
