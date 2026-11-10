import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseRemote } from '../../src/workspace/gitLocal';
import { toHealth, relTo } from '../../src/util';
import { ClaudeWatcher, encodeProjectDir } from '../../src/agents/claude';
import { HookFeed } from '../../src/agents/hooks';
import { Inbox } from '../../src/inbox';
import { Memento } from './vscode-stub';
import type { AgentSession, DeployTarget, InboxItem, PullRequest } from '../../src/shared/types';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'a36-'));

// ───────────────────────── git remotes
test('parseRemote handles ssh, https, nested groups and ports', () => {
  assert.deepEqual(parseRemote('git@github.com:acme/web.git'), { host: 'github.com', path: 'acme/web', webUrl: 'https://github.com/acme/web' });
  assert.equal(parseRemote('https://github.com/acme/web')?.path, 'acme/web');
  assert.equal(parseRemote('https://user@gitlab.com/grp/sub/proj.git')?.path, 'grp/sub/proj');
  assert.equal(parseRemote('ssh://git@gitlab.example.com:2222/a/b.git')?.host, 'gitlab.example.com');
  assert.equal(parseRemote('not a url'), undefined);
});

test('toHealth normalises provider states', () => {
  const cases: [string, string][] = [
    ['READY', 'ok'], ['success', 'ok'], ['live', 'ok'], ['failure', 'fail'], ['build_failed', 'fail'], ['ERROR', 'fail'],
    ['in_progress', 'running'], ['BUILDING', 'running'], ['queued', 'pending'], ['canceled', 'idle'], ['', 'unknown'],
  ];
  for (const [input, want] of cases) assert.equal(toHealth(input), want, input);
});

test('relTo keeps relative paths and relativises absolute ones', () => {
  const root = path.resolve('/work/app');
  assert.equal(relTo(root, 'src/a.ts'), 'src/a.ts');
  assert.equal(relTo(root, path.join(root, 'src', 'b.ts')), 'src/b.ts');
});

// ───────────────────────── Claude transcripts
test('ClaudeWatcher parses sessions, tools, edits and status from transcripts', async () => {
  const cfg = tmp();
  process.env.CLAUDE_CONFIG_DIR = cfg;
  const root = path.resolve('/work/my-app');
  const dir = path.join(cfg, 'projects', encodeProjectDir(root));
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const iso = (s: number) => new Date(now - s * 1000).toISOString();
  const lines = [
    { type: 'ai-title', aiTitle: 'Billing refactor', sessionId: 's1' },
    { type: 'user', sessionId: 's1', timestamp: iso(60), cwd: root, gitBranch: 'feat/billing', message: { role: 'user', content: 'Move billing to usage-based pricing' } },
    { type: 'assistant', sessionId: 's1', timestamp: iso(50), message: { model: 'claude-opus-5-5', stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: path.join(root, 'src', 'billing.ts') } }] } },
    { type: 'assistant', sessionId: 's1', timestamp: iso(40), message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } },
  ];
  fs.writeFileSync(path.join(dir, 's1.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');

  const w = new ClaudeWatcher(root, () => {});
  await w.poll();
  let [s] = w.snapshot();
  assert.equal(s.title, 'Billing refactor');
  assert.equal(s.status, 'working');
  assert.equal(s.branch, 'feat/billing');
  assert.equal(s.model, 'claude-opus-5-5');
  assert.equal(s.lastPrompt, 'Move billing to usage-based pricing');
  assert.deepEqual(s.filesTouched, ['src/billing.ts']);
  assert.equal(s.events[0].tool, 'Bash');
  assert.equal(w.agentEdits().get('src/billing.ts')?.by, 'Billing refactor');

  // turn ends → idle; then a permission notification via hooks → waiting
  fs.appendFileSync(path.join(dir, 's1.jsonl'), JSON.stringify({ type: 'assistant', sessionId: 's1', timestamp: iso(5), message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done — tests pass.' }] } }) + '\n');
  await w.poll();
  [s] = w.snapshot();
  assert.equal(s.status, 'idle');
  assert.equal(s.lastMessage, 'Done — tests pass.');
  w.hook({ session_id: 's1', hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash' });
  [s] = w.snapshot();
  assert.equal(s.status, 'waiting');
  assert.equal(s.live, true);
  delete process.env.CLAUDE_CONFIG_DIR;
});

test('ClaudeWatcher tolerates partial and malformed lines', async () => {
  const cfg = tmp();
  process.env.CLAUDE_CONFIG_DIR = cfg;
  const root = path.resolve('/work/x');
  const dir = path.join(cfg, 'projects', encodeProjectDir(root));
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'z.jsonl');
  const ts = new Date().toISOString();
  fs.writeFileSync(f, '{not json}\n' + JSON.stringify({ type: 'user', sessionId: 'z', timestamp: ts, message: { content: 'hi' } }) + '\n{"type":"assis');
  const w = new ClaudeWatcher(root, () => {});
  await w.poll();
  assert.equal(w.snapshot().length, 1);
  fs.appendFileSync(f, `tant","sessionId":"z","timestamp":"${ts}","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"a.ts"}}]}}\n`);
  await w.poll();
  assert.equal(w.snapshot()[0].events[0]?.tool, 'Read');
  delete process.env.CLAUDE_CONFIG_DIR;
});

// ───────────────────────── hook feed
test('HookFeed only delivers events for its workspace and survives rotation', () => {
  const f = path.join(tmp(), 'events.jsonl');
  process.env.AGENT36_EVENTS_FILE = f;
  fs.writeFileSync(f, JSON.stringify({ session_id: 'old', cwd: '/w' }) + '\n'); // history is not replayed
  const got: string[] = [];
  const feed = new HookFeed(path.resolve('/w/app'), (id) => id === 'known', (e) => got.push(e.session_id));
  feed.poll();
  const add = (e: object) => fs.appendFileSync(f, JSON.stringify(e) + '\n');
  add({ session_id: 'a', cwd: path.resolve('/w/app') });
  add({ session_id: 'b', cwd: path.resolve('/w/app/src') });
  add({ session_id: 'c', cwd: path.resolve('/w/other') });
  add({ session_id: 'known' });
  feed.poll();
  assert.deepEqual(got, ['a', 'b', 'known']);
  fs.writeFileSync(f, ''); // rotated by another window
  feed.poll();
  add({ session_id: 'd', cwd: path.resolve('/w/app') });
  feed.poll();
  assert.deepEqual(got.at(-1), 'd');
  delete process.env.AGENT36_EVENTS_FILE;
});

// ───────────────────────── inbox rules
const pr = (over: Partial<PullRequest>): PullRequest => ({
  id: '1', number: 7, title: 'feat: x', author: 'dev', isBot: false, url: 'https://x/7', branch: 'feat/x', draft: false,
  ci: 'ok', ciSummary: '3 passed', reviews: '', reviewState: 'none', updatedAt: new Date().toISOString(), ...over,
});

test('Inbox raises CI failures once, with a fix-with-agent prompt, and recovers', () => {
  const seen: InboxItem[] = [];
  const inbox = new Inbox(new Memento() as never, (i) => seen.push(i));
  inbox.observePRs([pr({ ci: 'running' })], 'github');
  assert.equal(seen.length, 0);
  inbox.observePRs([pr({ ci: 'fail', ciSummary: '1 failing / 3' })], 'github');
  inbox.observePRs([pr({ ci: 'fail' })], 'github'); // no duplicate
  assert.equal(seen.length, 1);
  assert.equal(seen[0].severity, 'error');
  const fix = seen[0].actions.find((a) => a.kind === 'fix');
  assert.match(fix!.prompt!, /gh pr checks 7/);
  inbox.observePRs([pr({ ci: 'ok' })], 'github');
  assert.equal(seen.at(-1)!.severity, 'success');
  assert.equal(inbox.items.length, 1, 'same PR collapses into one item');
});

test('Inbox flags review changes and new agent PRs (not on first load)', () => {
  const seen: InboxItem[] = [];
  const inbox = new Inbox(new Memento() as never, (i) => seen.push(i));
  inbox.observePRs([pr({ id: '1' })], 'github');
  inbox.observePRs([pr({ id: '1', reviewState: 'changes' }), pr({ id: '2', number: 8, isBot: true, author: 'claude[bot]' })], 'gitlab');
  assert.deepEqual(seen.map((i) => i.id).sort(), ['pr:2', 'review:1']);
  assert.match(seen.find((i) => i.id === 'review:1')!.actions[0].prompt!, /glab mr view/);
});

test('Inbox: deploy failures and production releases', () => {
  const seen: InboxItem[] = [];
  const inbox = new Inbox(new Memento() as never, (i) => seen.push(i));
  const t = (id: string, status: DeployTarget['deployments'][0]['status'], prod = true): DeployTarget => ({
    key: 'v', provider: 'vercel', label: 'Vercel · web', connected: true,
    deployments: [{ id, project: 'web', env: prod ? 'production' : 'preview', isProduction: prod, status, statusText: status, createdAt: new Date().toISOString(), inspectUrl: 'https://v/1' }],
  });
  inbox.observeDeploys([t('d1', 'ok')]); // first load: success is not news
  assert.equal(seen.length, 0);
  inbox.observeDeploys([t('d2', 'running')]);
  inbox.observeDeploys([t('d2', 'fail')]);
  assert.equal(seen.at(-1)!.severity, 'error');
  inbox.observeDeploys([t('d3', 'ok')]);
  assert.match(seen.at(-1)!.title, /Live in production/);
});

test('Inbox: agent transitions and persistence', () => {
  const mem = new Memento();
  const seen: InboxItem[] = [];
  const inbox = new Inbox(mem as never, (i) => seen.push(i));
  const a = (status: AgentSession['status']): AgentSession => ({
    id: 's', source: 'claude-code', title: 'Docs', status, lastActivity: '', startedAt: '', filesTouched: ['README.md'], events: [], toolCount: 3, live: true, statusNote: 'needs Bash',
  });
  inbox.observeAgents([a('working')]);
  inbox.observeAgents([a('waiting')]);
  inbox.observeAgents([a('working')]);
  inbox.observeAgents([a('idle')]);
  assert.deepEqual(seen.map((i) => i.severity), ['warn', 'success']);
  assert.equal(seen[1].actions[0].kind, 'review');
  inbox.op('readAll');
  const again = new Inbox(mem as never, () => {});
  assert.equal(again.items.length, 1);
  assert.equal(again.unread, 0);
});
