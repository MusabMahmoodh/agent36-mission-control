import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, diffFor, fmtDur, fmtPace, QUIET_MS, rankSessions, STALL_MS } from '../../src/shared/board';
import type { AgentSession, FileActivity } from '../../src/shared/types';

const NOW = Date.parse('2026-11-12T10:00:00Z');
const at = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const sess = (p: Partial<AgentSession>): AgentSession => ({
  id: 'x', source: 'claude-code', title: 't', status: 'working', lastActivity: at(0), startedAt: at(30), filesTouched: [], events: [], toolCount: 0, live: true, ...p,
});

test('assess: attention follows status, silence and background work', () => {
  assert.equal(assess(sess({ status: 'waiting' }), NOW).attention, 'needs-you');
  assert.equal(assess(sess({ status: 'idle' }), NOW).attention, 'idle');
  assert.equal(assess(sess({ status: 'done' }), NOW).attention, 'done');
  assert.equal(assess(sess({ lastActivity: at(1) }), NOW).attention, 'working');
  assert.equal(assess(sess({ lastActivity: new Date(NOW - QUIET_MS).toISOString() }), NOW).attention, 'quiet');
  assert.equal(assess(sess({ lastActivity: new Date(NOW - STALL_MS).toISOString() }), NOW).attention, 'stalled');
  // Claude ended its turn on purpose: a background task will wake it, so a long silence is fine
  const bg = assess(sess({ lastActivity: at(25), bgTasks: 1, statusNote: 'Waiting on Bash: until ssh' }), NOW);
  assert.equal(bg.attention, 'background');
  assert.equal(bg.quietMs, 25 * 60_000);
});

test('assess: pace is the last 5 minutes, trend compares with the 5 before', () => {
  const up = assess(sess({ spark: [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 4, 4, 4, 4, 4] }), NOW);
  assert.equal(up.pace, 4);
  assert.equal(up.trend, 'up');
  assert.equal(assess(sess({ spark: [5, 5, 5, 5, 5, 1, 1, 1, 1, 1] }), NOW).trend, 'down');
  assert.equal(assess(sess({ spark: [3, 3, 3, 3, 3, 3, 3, 3, 3, 3] }), NOW).trend, 'flat');
  assert.equal(assess(sess({ spark: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }), NOW).trend, 'none');
  assert.equal(assess(sess({ spark: [1, 2] }), NOW).trend, 'none', 'too little history');
  assert.equal(assess(sess({}), NOW).pace, 0);
});

test('assess: plan progress with the current and next step', () => {
  const a = sess({
    todos: [
      { content: 'Read code', status: 'completed' },
      { content: 'Write fix', status: 'in_progress', activeForm: 'Writing the fix' },
      { content: 'Run tests', status: 'pending' },
      { content: 'Open PR', status: 'pending' },
    ],
  });
  const st = assess(a, NOW).steps!;
  assert.deepEqual(st, { done: 1, total: 4, pct: 25, current: 'Writing the fix', next: 'Run tests' });
  assert.equal(assess(sess({}), NOW).steps, null);
});

test('rankSessions: who needs you first, then the stuck, then the busy, most recent first within a group', () => {
  const list = [
    sess({ id: 'done', status: 'done', lastActivity: at(1) }),
    sess({ id: 'work-old', lastActivity: at(1) }),
    sess({ id: 'idle', status: 'idle', lastActivity: at(0) }),
    sess({ id: 'stalled', lastActivity: at(15) }),
    sess({ id: 'bg', bgTasks: 1, statusNote: 'Waiting on Monitor', lastActivity: at(20) }),
    sess({ id: 'work-new', lastActivity: at(0) }),
    sess({ id: 'wait', status: 'waiting', lastActivity: at(9) }),
  ];
  assert.deepEqual(
    rankSessions(list, NOW).map((a) => a.id),
    ['wait', 'stalled', 'work-new', 'work-old', 'bg', 'idle', 'done'],
  );
});

test('diffFor sums only the files git knows about for that session', () => {
  const files: FileActivity[] = [
    { path: 'a.ts', status: 'M', added: 10, removed: 2, events: 1 },
    { path: 'b.ts', status: 'M', added: 5, removed: 5, events: 1 },
    { path: 'c.ts', status: 'M', added: 99, removed: 99, events: 1 },
  ];
  assert.deepEqual(diffFor(sess({ filesTouched: ['a.ts', 'b.ts', 'new.ts'] }), files), { added: 15, removed: 7, known: 2 });
  assert.deepEqual(diffFor(sess({}), files), { added: 0, removed: 0, known: 0 });
});

test('formatting', () => {
  assert.equal(fmtPace(0), '0/min');
  assert.equal(fmtPace(0.4), '<1/min');
  assert.equal(fmtPace(4.26), '4.3/min');
  assert.equal(fmtPace(12.4), '12/min');
  assert.equal(fmtDur(20_000), 'just now');
  assert.equal(fmtDur(4 * 60_000), '4m');
  assert.equal(fmtDur(75 * 60_000), '1h 15m');
});
