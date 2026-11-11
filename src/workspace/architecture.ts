import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import type { ArchEdge, ArchNode, DirNode } from '../shared/types';
import { git, relTo } from '../util';

/**
 * Architecture indexer.
 *  - Folder tree: every tracked file (from `git ls-files`, nothing is read) → sizes for the Codebase map.
 *  - Modules + imports: source files only (read, capped) → dependency edges for the Deps view.
 */

const EXT = 'ts,tsx,js,jsx,mjs,cjs,vue,svelte,py,jac,go,rs,java,kt,scala,cs,rb,php,swift,dart,c,h,cc,cpp,hpp,ex,exs,lua,zig';
const SOURCE_GLOB = `**/*.{${EXT}}`;
const SOURCE_RE = new RegExp(`\\.(${EXT.split(',').join('|')})$`, 'i');
const SKIP_RE = /(^|\/)(node_modules|\.git|\.claude|\.vscode-test|dist|out|build|\.next|\.nuxt|coverage|\.venv|venv|__pycache__|target|vendor|third_party|\.jac\/cache)(\/|$)|\.min\.(js|css)$|\.d\.ts$|\.map$/;
const EXCLUDE =
  '{**/.claude/**,**/node_modules/**,**/.vscode-test/**,**/dist/**,**/out/**,**/build/**,**/.git/**,**/.next/**,**/.nuxt/**,**/coverage/**,**/.venv/**,**/venv/**,**/__pycache__/**,**/target/**,**/vendor/**,**/*.min.js,**/*.d.ts}';

const MAX_TRACKED = 60_000; // files counted for the folder tree
const MAX_SOURCES = 5_000; // files read for imports
const MAX_DIRS = 2_000;
const TREE_DEPTH = 6;
const MAX_NODES = 42;
const MAX_READ_BYTES = 250_000;

const JS_IMPORT = /(?:import|export)\s[^'"`]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
const PY_IMPORT = /^\s*(?:from\s+([.\w]+)\s+import|import\s+([\w.]+))/gm;
// Jac: `import from a.b { x }`, `import a.b;`, `import:py a;`, `include a.b;`
const JAC_IMPORT = /^\s*(?:import\s+from\s+([.\w]+)|import(?::\w+)?\s+([.\w]+)\s*[;,]|include\s+([.\w]+))/gm;

const LANG: Record<string, string> = {
  ts: 'ts', tsx: 'ts', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', vue: 'vue', svelte: 'svelte', py: 'py', jac: 'jac', go: 'go',
  rs: 'rs', java: 'java', kt: 'kt', scala: 'scala', cs: 'cs', rb: 'rb', php: 'php', swift: 'swift', dart: 'dart',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', ex: 'ex', exs: 'ex', lua: 'lua', zig: 'zig',
};

export interface ArchGraph {
  nodes: ArchNode[];
  edges: ArchEdge[];
  dirs: DirNode[];
  fileCount: number;
  /** Every tracked file (repo-relative, posix), for the Files tree. */
  files: string[];
  moduleOf: (rel: string) => string;
}

function moduleAt(rel: string, depth: number): string {
  const parts = rel.split('/');
  parts.pop();
  if (!parts.length) return '(root)';
  return parts.slice(0, depth).join('/');
}

/** Tracked files (gitignore-aware) and the source subset. Falls back to a glob outside git. */
async function listFiles(root: string): Promise<{ all: string[]; sources: string[] }> {
  try {
    const out = await git(root, 'ls-files', '-co', '--exclude-standard');
    const all = out
      .split(/\r?\n/)
      .filter((f) => f && !SKIP_RE.test(f))
      .slice(0, MAX_TRACKED);
    return { all, sources: all.filter((f) => SOURCE_RE.test(f)).slice(0, MAX_SOURCES) };
  } catch {
    const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(root, SOURCE_GLOB), EXCLUDE, MAX_SOURCES);
    const sources = uris.map((u) => relTo(root, u.fsPath)).filter((r) => !r.startsWith('/') && !/^[a-zA-Z]:/.test(r));
    return { all: sources, sources };
  }
}

export async function buildArchitecture(root: string): Promise<ArchGraph> {
  const { all, sources } = await listFiles(root);
  const fileSet = new Set(sources);
  const dirSet = new Set(all.map((f) => path.posix.dirname(f)));

  // skip a dominant shared prefix (monorepos where ~everything lives under one folder)
  let base = 0;
  while (base < 3 && sources.length) {
    const counts = new Map<string, number>();
    for (const f of sources) {
      const seg = f.split('/').slice(0, base + 1).join('/');
      if (f.split('/').length > base + 1) counts.set(seg, (counts.get(seg) ?? 0) + 1);
    }
    const top = Math.max(0, ...counts.values());
    if (top / sources.length >= 0.85) base++;
    else break;
  }
  // module depth: as deep as possible while staying readable
  let depth = 3;
  while (depth > 1 && new Set(sources.map((f) => moduleAt(f, base + depth))).size > MAX_NODES) depth--;
  const moduleOf = (rel: string) => moduleAt(rel, base + depth);

  // folder tree from every tracked file
  const dirs = new Map<string, { files: number; lines: number }>();
  for (const rel of all) {
    const parts = rel.split('/');
    for (let d = 1; d < parts.length && d <= TREE_DEPTH; d++) {
      const dir = parts.slice(0, d).join('/');
      const e = dirs.get(dir);
      if (e) e.files++;
      else dirs.set(dir, { files: 1, lines: 0 });
    }
  }

  const nodes = new Map<string, ArchNode & { langs: Record<string, number> }>();
  const edges = new Map<string, number>();

  const resolveJs = (from: string, spec: string): string | undefined => {
    let target: string;
    if (spec.startsWith('.')) target = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    else if (spec.startsWith('@/') || spec.startsWith('~/')) target = 'src/' + spec.slice(2);
    else if (spec.startsWith('src/')) target = spec;
    else return undefined;
    for (const cand of [target, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue', '.svelte'].map((e) => target + e), target + '/index.ts', target + '/index.js', target + '/index.tsx']) {
      if (fileSet.has(cand)) return cand;
    }
    if (dirSet.has(target)) return target + '/x';
    return undefined;
  };

  // Suffix index so dotted imports resolve regardless of the package root (e.g. `jaclang.compiler` → jac/jaclang/compiler/…).
  const suffix = new Map<string, string>();
  const indexPath = (key: string, target: string) => {
    const parts = key.split('/');
    for (let i = 0; i < parts.length; i++) {
      const k = parts.slice(i).join('/');
      const prev = suffix.get(k);
      if (!prev || target.length < prev.length) suffix.set(k, target);
    }
  };
  for (const f of sources) if (/\.(py|jac)$/.test(f)) indexPath(f.replace(/(\/__init__)?\.(py|jac)$/, ''), f);
  for (const d of dirSet) if (d !== '.') indexPath(d, d + '/x');

  /** Python-style dotted modules (also used for Jac, which shares the package layout). */
  const resolveDotted = (from: string, spec: string): string | undefined => {
    if (!spec) return undefined;
    if (spec.startsWith('.')) {
      const dots = spec.match(/^\.+/)![0].length;
      let dir = path.posix.dirname(from);
      for (let i = 1; i < dots; i++) dir = path.posix.dirname(dir);
      const base = path.posix.join(dir, spec.slice(dots).replace(/\./g, '/'));
      for (const e of ['.py', '.jac']) if (fileSet.has(base + e)) return base + e;
      return dirSet.has(base) ? base + '/x' : undefined;
    }
    // longest dotted prefix that exists (a.b.c may be module a.b + symbol c)
    const parts = spec.split('.');
    for (let n = parts.length; n > 0; n--) {
      const hit = suffix.get(parts.slice(0, n).join('/'));
      if (hit) return hit;
    }
    return undefined;
  };

  await Promise.all(
    chunk(sources, 64).map(async (batch) => {
      for (const rel of batch) {
        await new Promise((r) => setImmediate(r)); // keep the extension host responsive
        const ext = rel.split('.').pop()!.toLowerCase();
        let text = '';
        try {
          const abs = path.join(root, rel);
          const st = await fs.promises.stat(abs);
          if (st.size > MAX_READ_BYTES || /\.min\.|bundle|vendor/.test(rel)) continue;
          text = await fs.promises.readFile(abs, 'utf8');
        } catch {
          continue;
        }
        const mod = moduleOf(rel);
        const n = nodes.get(mod) ?? { id: mod, label: mod, files: 0, lines: 0, hot: 0, agent: false, lang: '', langs: {} };
        n.files++;
        const lineCount = text.split('\n').length;
        n.lines += lineCount;
        const parts = rel.split('/');
        for (let d = 1; d < parts.length && d <= TREE_DEPTH; d++) {
          const e = dirs.get(parts.slice(0, d).join('/'));
          if (e) e.lines += lineCount;
        }
        const lang = LANG[ext] ?? ext;
        n.langs[lang] = (n.langs[lang] ?? 0) + 1;
        nodes.set(mod, n);

        const targets: string[] = [];
        if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte'].includes(ext)) {
          for (const m of text.matchAll(JS_IMPORT)) {
            const t = resolveJs(rel, m[1] || m[2] || m[3] || m[4]);
            if (t) targets.push(t);
          }
        } else if (ext === 'py') {
          for (const m of text.matchAll(PY_IMPORT)) {
            const t = resolveDotted(rel, m[1] || m[2]);
            if (t) targets.push(t);
          }
        } else if (ext === 'jac') {
          for (const m of text.matchAll(JAC_IMPORT)) {
            const t = resolveDotted(rel, m[1] || m[2] || m[3]);
            if (t) targets.push(t);
          }
        }
        for (const t of targets) {
          const tm = moduleOf(t);
          if (tm === mod) continue;
          const key = `${mod}\u0000${tm}`;
          edges.set(key, (edges.get(key) ?? 0) + 1);
        }
      }
    }),
  );

  const nodeList = [...nodes.values()].map(({ langs, ...n }) => ({
    ...n,
    lang: Object.entries(langs).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
  }));
  const edgeList: ArchEdge[] = [...edges.entries()]
    .map(([k, w]) => {
      const [from, to] = k.split('\u0000');
      return { from, to, weight: w };
    })
    .filter((e) => nodes.has(e.from) && nodes.has(e.to));
  const dirList: DirNode[] = [...dirs.entries()]
    .sort((a, b) => b[1].files - a[1].files)
    .slice(0, MAX_DIRS)
    .map(([p, v]) => ({ path: p, files: v.files, lines: v.lines, module: moduleOf(p + '/x') }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { nodes: nodeList, edges: edgeList, dirs: dirList, fileCount: all.length, files: all, moduleOf };
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  const size = Math.ceil(arr.length / n) || 1;
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
