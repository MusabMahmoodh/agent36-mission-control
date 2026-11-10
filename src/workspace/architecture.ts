import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import type { ArchEdge, ArchNode, DirNode } from '../shared/types';
import { git, relTo } from '../util';

const SOURCE_GLOB = '**/*.{ts,tsx,js,jsx,mjs,cjs,vue,svelte,py,go,rs,java,kt,cs,rb,php,swift,dart}';
const EXCLUDE =
  '{**/.claude/**,**/node_modules/**,**/.vscode-test/**,**/dist/**,**/out/**,**/build/**,**/.git/**,**/.next/**,**/.nuxt/**,**/coverage/**,**/.venv/**,**/venv/**,**/__pycache__/**,**/target/**,**/vendor/**,**/*.min.js,**/*.d.ts}';
const MAX_FILES = 5000;
const MAX_DIRS = 1500;
const TREE_DEPTH = 6;
const MAX_NODES = 42;

const JS_IMPORT = /(?:import|export)\s[^'"`]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
const PY_IMPORT = /^\s*(?:from\s+([.\w]+)\s+import|import\s+([\w.]+))/gm;

const LANG: Record<string, string> = {
  ts: 'ts', tsx: 'ts', js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', vue: 'vue', svelte: 'svelte', py: 'py', go: 'go',
  rs: 'rs', java: 'java', kt: 'kt', cs: 'cs', rb: 'rb', php: 'php', swift: 'swift', dart: 'dart',
};

export interface ArchGraph {
  nodes: ArchNode[];
  edges: ArchEdge[];
  dirs: DirNode[];
  fileCount: number;
  moduleOf: (rel: string) => string;
}

function moduleAt(rel: string, depth: number): string {
  const parts = rel.split('/');
  parts.pop();
  if (!parts.length) return '(root)';
  return parts.slice(0, depth).join('/');
}

const SOURCE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|vue|svelte|py|go|rs|java|kt|cs|rb|php|swift|dart)$/i;
const SKIP_RE = /(^|\/)(node_modules|\.claude|\.vscode-test|dist|out|build|\.next|\.nuxt|coverage|\.venv|venv|__pycache__|target|vendor|third_party)(\/|$)|\.min\.js$|\.d\.ts$/;

/** Source files to index. Prefers `git ls-files` (fast, respects .gitignore), falls back to a workspace glob. */
async function listSources(root: string): Promise<string[]> {
  try {
    const out = await git(root, 'ls-files', '-co', '--exclude-standard');
    const files = out.split(/\r?\n/).filter((f) => f && SOURCE_RE.test(f) && !SKIP_RE.test(f));
    return files.slice(0, MAX_FILES);
  } catch {
    const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(root, SOURCE_GLOB), EXCLUDE, MAX_FILES);
    return uris.map((u) => relTo(root, u.fsPath)).filter((r) => !r.startsWith('/') && !/^[a-zA-Z]:/.test(r));
  }
}

export async function buildArchitecture(root: string): Promise<ArchGraph> {
  const files = await listSources(root);
  const fileSet = new Set(files);
  const dirSet = new Set(files.map((f) => path.posix.dirname(f)));

  // choose module depth adaptively: as deep as possible while staying readable
  let depth = 3;
  while (depth > 1 && new Set(files.map((f) => moduleAt(f, depth))).size > MAX_NODES) depth--;
  const moduleOf = (rel: string) => moduleAt(rel, depth);

  const nodes = new Map<string, ArchNode & { langs: Record<string, number> }>();
  const edges = new Map<string, number>();
  const dirs = new Map<string, { files: number; lines: number }>();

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

  const resolvePy = (from: string, spec: string): string | undefined => {
    let base: string;
    if (spec.startsWith('.')) {
      const dots = spec.match(/^\.+/)![0].length;
      let dir = path.posix.dirname(from);
      for (let i = 1; i < dots; i++) dir = path.posix.dirname(dir);
      base = path.posix.join(dir, spec.slice(dots).replace(/\./g, '/'));
    } else base = spec.replace(/\./g, '/');
    for (const cand of [base + '.py', base + '/__init__.py', 'src/' + base + '.py']) if (fileSet.has(cand)) return cand;
    if (dirSet.has(base)) return base + '/x';
    return undefined;
  };

  await Promise.all(
    chunk(files, 64).map(async (batch) => {
      for (const rel of batch) {
        await new Promise((r) => setImmediate(r)); // keep the extension host responsive
        const ext = rel.split('.').pop()!.toLowerCase();
        let text = '';
        try {
          const abs = path.join(root, rel);
          const st = await fs.promises.stat(abs);
          if (st.size > 250_000 || /\.min\.|bundle|vendor/.test(rel)) continue;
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
          const dir = parts.slice(0, d).join('/');
          const e = dirs.get(dir) ?? { files: 0, lines: 0 };
          e.files++;
          e.lines += lineCount;
          dirs.set(dir, e);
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
            const t = resolvePy(rel, m[1] || m[2]);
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
  return { nodes: nodeList, edges: edgeList, dirs: dirList, fileCount: files.length, moduleOf };
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  const size = Math.ceil(arr.length / n) || 1;
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
