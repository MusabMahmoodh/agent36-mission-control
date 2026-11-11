import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ClaudeWatcher, encodeProjectDir } from '../../src/agents/claude';
import { liveProcesses } from '../../src/agents/live';
import { StateSync } from '../../src/ui/webviews';
import type { MissionState } from '../../src/shared/types';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'a36-live-'));

test('StateSync sends null for values that were cleared (an ended break reaches the webview)', () => {
  const sent: any[] = [];
  const sync = new StateSync({ postMessage: (m: unknown) => (sent.push(m), Promise.resolve(true)) } as any);
  const s = { workspace: 'w', breakTime: { startedAt: 1, until: 2, minutes: 1, fx: 'warp' } } as unknown as MissionState;
  sync.post(s, true);
  s.breakTime = undefined;
  sync.post(s);
  assert.equal(sent.length, 2);
  assert.ok('breakTime' in sent[1].patch, 'cleared key is sent');
  assert.equal(sent[1].patch.breakTime, null);
  // JSON round trip (what postMessage does) keeps it
  assert.equal(JSON.parse(JSON.stringify(sent[1])).patch.breakTime, null);
});

test('live processes: only alive pids inside the workspace', () => {
  const home = tmp();
  process.env.CLAUDE_CONFIG_DIR = home;
  const dir = path.join(home, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const root = path.join(home, 'repo');
  fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 's-alive', cwd: path.join(root, 'pkg'), name: 'amplify-9', status: 'busy' }));
  fs.writeFileSync(path.join(dir, '999999.json'), JSON.stringify({ pid: 999999, sessionId: 's-dead', cwd: root, status: 'busy' }));
  fs.writeFileSync(path.join(dir, '1.json'), JSON.stringify({ pid: process.pid, sessionId: 's-other', cwd: path.join(home, 'elsewhere'), status: 'idle' }));
  const live = liveProcesses([root]);
  assert.deepEqual(live.map((p) => p.sessionId), ['s-alive']);
  delete process.env.CLAUDE_CONFIG_DIR;
});

test('background Monitor keeps a finished turn "working" until its task reports a status', async () => {
  const home = tmp();
  process.env.CLAUDE_CONFIG_DIR = home;
  const root = path.join(home, 'repo');
  const pdir = path.join(home, 'projects', encodeProjectDir(root));
  fs.mkdirSync(pdir, { recursive: true });
  const file = path.join(pdir, 's1.jsonl');
  const ts = new Date().toISOString();
  const rec = (r: object) => JSON.stringify({ sessionId: 's1', timestamp: ts, cwd: root, ...r }) + '\n';
  fs.writeFileSync(
    file,
    rec({ type: 'user', message: { content: 'build kit A and tell me when it is done' } }) +
      rec({ type: 'assistant', message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu1', name: 'Monitor', input: { description: 'kit A rig build', command: 'watch' } }] } }) +
      rec({ type: 'user', toolUseResult: { taskId: 'task1', timeoutMs: 1800000, persistent: false }, message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'started' }] } }) +
      rec({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Still waiting on the kit A result.' }] } }),
  );
  const w = new ClaudeWatcher(root, () => {});
  w.setLive([{ pid: process.pid, sessionId: 's1', cwd: root, status: 'idle' }]);
  await w.poll();
  let s = w.snapshot().find((x) => x.id === 's1')!;
  assert.equal(s.status, 'working');
  assert.equal(s.bgTasks, 1);
  assert.match(s.statusNote ?? '', /Monitor: kit A rig build/);

  // a Monitor event (no <status>) does not end it
  fs.appendFileSync(file, rec({ type: 'user', message: { content: '<task-notification>\n<task-id>task1</task-id>\n<summary>Monitor event: "kit A"</summary>\n<event>STEP vendor rc=0</event>\n</task-notification>' } }));
  await w.poll();
  s = w.snapshot().find((x) => x.id === 's1')!;
  assert.equal(s.status, 'working');
  assert.match(s.statusNote ?? '', /STEP vendor rc=0/);

  // the end notice (with <status>) does
  fs.appendFileSync(file, rec({ type: 'user', message: { content: '<task-notification>\n<task-id>task1</task-id>\n<status>completed</status>\n</task-notification>' } }));
  await w.poll();
  s = w.snapshot().find((x) => x.id === 's1')!;
  assert.equal(s.bgTasks, 0);
  assert.equal(s.status, 'idle');
  assert.equal(s.alive, true);
  delete process.env.CLAUDE_CONFIG_DIR;
});

test('a live busy process is working even when the transcript has been quiet for a long time', async () => {
  const home = tmp();
  process.env.CLAUDE_CONFIG_DIR = home;
  const root = path.join(home, 'repo');
  const pdir = path.join(home, 'projects', encodeProjectDir(root));
  fs.mkdirSync(pdir, { recursive: true });
  const old = new Date(Date.now() - 40 * 60_000).toISOString();
  fs.writeFileSync(path.join(pdir, 's2.jsonl'), JSON.stringify({ type: 'assistant', sessionId: 's2', timestamp: old, message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'npm run long-suite' } }] } }) + '\n');
  const w = new ClaudeWatcher(root, () => {});
  w.setLive([{ pid: process.pid, sessionId: 's2', cwd: root, status: 'busy' }]);
  await w.poll();
  assert.equal(w.snapshot().find((x) => x.id === 's2')?.status, 'working');
  delete process.env.CLAUDE_CONFIG_DIR;
});

test('sessions are scoped to the project: sibling folders and empty new chats are left out', async () => {
  const home = tmp();
  process.env.CLAUDE_CONFIG_DIR = home;
  const root = path.join(home, 'repo');
  const sibling = path.join(home, 'repo-other'); // encodes to "<repo>-other": same prefix, different project
  const ts = new Date().toISOString();
  const write = (cwd: string, id: string) => {
    const dir = path.join(home, 'projects', encodeProjectDir(cwd));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), JSON.stringify({ type: 'user', sessionId: id, timestamp: ts, cwd, message: { content: `work in ${id}` } }) + '\n');
  };
  write(root, 'mine');
  write(path.join(root, 'pkg'), 'mine-sub');
  write(sibling, 'theirs');
  const w = new ClaudeWatcher(root, () => {});
  w.setRoots([root]);
  w.setLive([{ pid: process.pid, sessionId: 'empty-tab', cwd: root, status: 'idle' }]);
  await w.poll();
  const ids = w.snapshot().map((x) => x.id).sort();
  assert.deepEqual(ids, ['mine', 'mine-sub']);
  assert.equal(w.emptyOpen, 1, 'the empty open chat is counted, not listed');
  delete process.env.CLAUDE_CONFIG_DIR;
});
