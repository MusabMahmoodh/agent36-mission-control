const vscode = require('vscode');
const assert = require('assert');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

exports.run = async function () {
  const ext = vscode.extensions.getExtension('agent36.agent36-mission-control');
  assert.ok(ext, 'extension present');
  const api = await ext.activate();
  const all = await vscode.commands.getCommands(true);
  const ours = all.filter((c) => c.startsWith('agent36.'));
  console.log('commands:', ours.join(', '));
  assert.ok(ours.length >= 11, 'all commands registered');

  await vscode.commands.executeCommand('agent36.openDashboard');
  await vscode.commands.executeCommand('agent36.refresh');
  await wait(9000);

  const s = api.getState();
  const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);
  console.log('tabs:', tabs.join(' | '));
  assert.ok(tabs.includes('Mission Control'), 'dashboard tab open');

  console.log('workspace:', s.workspace, 'branch:', s.git.branch);
  console.log('git:', JSON.stringify({ provider: s.git.provider, repo: s.git.repo, needsAuth: s.git.needsAuth, error: s.git.error }));
  console.log('deploys:', JSON.stringify(s.deploys.map((d) => ({ label: d.label, error: d.error }))));
  console.log('agents: sessions', s.agents.sessions.length, s.agents.sessions.slice(0, 2).map((x) => `${x.status}:${x.title}`).join(' ; '));
  console.log('tools:', s.agents.tools.map((t) => `${t.name}(${t.installed})`).join(', '));
  console.log('files:', s.files.length, s.files.slice(0, 3).map((f) => `${f.status} ${f.path}${f.byAgent ? ' [agent]' : ''}`).join(' ; '));
  console.log('arch:', s.arch.nodes.length, 'nodes', s.arch.edges.length, 'edges', s.arch.fileCount, 'files', s.arch.nodes.map((n) => n.id).join(','));
  console.log('arch edges:', s.arch.edges.map((e) => `${e.from}->${e.to}(${e.weight})`).join(' '));

  assert.strictEqual(s.git.provider, 'github');
  assert.ok(s.arch.nodes.length > 0, 'architecture built');
  // hook feed end-to-end: append events exactly like the installed hook command does
  const fs = require('fs');
  const feed = process.env.AGENT36_EVENTS_FILE;
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const NL = String.fromCharCode(10);
  fs.appendFileSync(feed, JSON.stringify({ session_id: 'test-hook-session', hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', cwd: root }) + NL);
  fs.appendFileSync(feed, JSON.stringify({ session_id: 'test-hook-session-2', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'src/extension.ts' }, cwd: root + '/src' }) + NL);
  fs.appendFileSync(feed, JSON.stringify({ session_id: 'other-project', hook_event_name: 'Notification', message: 'x', cwd: '/somewhere/else' }) + NL);
  await wait(2500);

  const s2 = api.getState();
  const hs = s2.agents.sessions.find((x) => x.id === 'test-hook-session');
  const hs2 = s2.agents.sessions.find((x) => x.id === 'test-hook-session-2');
  console.log('hook sessions:', hs && `${hs.status} / ${hs.statusNote}`, '|', hs2 && `${hs2.status} / ${hs2.events[0]?.tool}:${hs2.events[0]?.target}`);
  assert.strictEqual(hs?.status, 'waiting');
  assert.strictEqual(hs2?.status, 'working');
  assert.ok(!s2.agents.sessions.some((x) => x.id === 'other-project'), 'events from other projects are ignored');
  assert.ok(s2.agents.hooksLive, 'hooks marked live');

  // inbox: a working agent that starts waiting must raise a "needs you" notification
  fs.appendFileSync(feed, JSON.stringify({ session_id: 'test-hook-session-2', hook_event_name: 'Notification', message: 'Claude needs your permission to use Edit', cwd: root }) + NL);
  await wait(2500);
  const s3 = api.getState();
  const note = s3.inbox.find((i) => i.id === 'agent:test-hook-session-2');
  console.log('inbox:', s3.inbox.length, 'items;', note && `${note.severity} "${note.title}" actions=${note.actions.map((a) => a.label).join('/')}`);
  assert.ok(note && note.severity === 'warn', 'needs-you notification created');
  console.log('layout:', s3.layout.join(','), '| dirs:', s3.arch.dirs.length, s3.arch.dirs.slice(0, 4).map((d) => `${d.path}(${d.files})`).join(' '));
  assert.ok(s3.layout.includes('inbox') && s3.layout.includes('code'), 'new layout');
  assert.ok(s3.arch.dirs.length > 0, 'directory tree built');

  // themes: setting drives the dashboard theme
  await vscode.workspace.getConfiguration('agent36').update('theme', 'ember', vscode.ConfigurationTarget.Global);
  await wait(500);
  console.log('theme after setting ember:', api.getState().theme);
  assert.strictEqual(api.getState().theme, 'ember');
  await vscode.workspace.getConfiguration('agent36').update('theme', undefined, vscode.ConfigurationTarget.Global);

  // notification center view opens
  await vscode.commands.executeCommand('agent36.openNotifications');
  await wait(800);
  console.log('notifications view opened, unread:', api.getState().inbox.filter((i) => !i.read).length);
  for (const c of ['agent36.selectTheme', 'agent36.snooze', 'agent36.markAllRead', 'agent36.openNotifications'])
    assert.ok((await vscode.commands.getCommands(true)).includes(c), `command ${c}`);
  await vscode.commands.executeCommand('agent36.markAllRead');
  await wait(300);
  assert.strictEqual(api.getState().inbox.filter((i) => !i.read).length, 0, 'mark all read');

  // agent mode on: dashboard left, [agent / terminal] right; the user's color theme is left alone by default
  const themeBefore = vscode.workspace.getConfiguration().get('workbench.colorTheme');
  await vscode.commands.executeCommand('agent36.toggleAgentMode');
  await wait(2000);
  const theme = vscode.workspace.getConfiguration().get('workbench.colorTheme');
  const minimap = vscode.workspace.getConfiguration().get('editor.minimap.enabled');
  console.log('agent mode on → theme:', theme, 'minimap:', minimap);
  assert.strictEqual(theme, themeBefore, 'color theme unchanged');
  const groups = vscode.window.tabGroups.all.map((g) => `${g.viewColumn}:[${g.tabs.map((t) => t.label).join(', ')}]`);
  console.log('agent mode groups:', groups.join('  '));
  const g1 = vscode.window.tabGroups.all.find((g) => g.viewColumn === 1);
  const g3 = vscode.window.tabGroups.all.find((g) => g.viewColumn === 3);
  assert.ok(vscode.window.tabGroups.all.length >= 3, 'three editor groups');
  assert.ok(g1?.tabs.some((t) => t.label === 'Mission Control'), 'dashboard on the left');
  assert.ok(g3?.tabs.some((t) => t.input instanceof vscode.TabInputTerminal), 'terminal bottom-right');
  await vscode.commands.executeCommand('agent36.toggleAgentMode');
  await wait(800);
  console.log('agent mode off → minimap:', vscode.workspace.getConfiguration().get('editor.minimap.enabled'));

  // breaks: start (with length + effect), extend, end
  assert.ok(api.getState().nextBreakIn > 0, 'break reminder countdown');
  await vscode.commands.executeCommand('agent36.takeBreak', 1, 'shatter');
  await wait(600);
  const b = api.getState().breakTime;
  console.log('break:', b && `${b.minutes} min, fx=${b.fx}, ends in ${Math.round((b.until - Date.now()) / 1000)}s`);
  assert.ok(b && b.fx === 'shatter' && b.minutes === 1, 'break started');
  await vscode.commands.executeCommand('agent36.extendBreak', 2);
  assert.strictEqual(api.getState().breakTime.minutes, 3, 'break extended');
  await vscode.commands.executeCommand('agent36.endBreak');
  await wait(400);
  assert.strictEqual(api.getState().breakTime, undefined, 'break ended');

  // deck data: personal todos, usage from local transcripts, agent plan fields
  const s4 = api.getState();
  assert.ok(Array.isArray(s4.todos), 'todos list');
  assert.strictEqual(s4.theme, 'vscode', 'matches VS Code by default');
  assert.ok(Array.isArray(s4.git.commits) && s4.git.commits.length > 0, 'recent commits');
  console.log('git:', JSON.stringify({ upstream: s4.git.upstream, ahead: s4.git.ahead, behind: s4.git.behind, commits: s4.git.commits.length }));
  assert.ok(s4.usage && s4.usage.daily.length === 7, 'usage computed');
  console.log('usage:', JSON.stringify({ available: s4.usage.available, session: s4.usage.session, week: s4.usage.week, plan: s4.usage.plan && s4.usage.plan.limits.map((l) => `${l.label} ${l.percent}%`).join(', ') }));
  console.log('spark:', JSON.stringify(s4.agents.sessions.find((x) => x.id === 'test-hook-session-2')?.spark?.slice(-3)));
  // dashboard round trips: folder listing, editor read / save / conflict
  const dir = await api.message({ type: 'listDir', path: '' });
  console.log('listDir root:', dir.dirs.length, 'dirs', dir.files.length, 'files');
  assert.ok(dir.type === 'dir' && dir.files.includes('package.json'), 'listDir replies');
  const rel = 'out-test/editor-check.txt';
  fs.mkdirSync(require('path').join(root, 'out-test'), { recursive: true });
  fs.writeFileSync(require('path').join(root, rel), 'one' + NL);
  const f1 = await api.message({ type: 'readFile', path: rel });
  assert.ok(f1.text === 'one' + NL && f1.hash, 'readFile replies');
  const sv = await api.message({ type: 'writeFile', path: rel, text: 'two' + NL, base: f1.hash });
  assert.ok(sv.ok, 'save ok: ' + sv.error);
  assert.strictEqual(fs.readFileSync(require('path').join(root, rel), 'utf8'), 'two' + NL, 'saved to disk');
  const stale = await api.message({ type: 'writeFile', path: rel, text: 'three' + NL, base: f1.hash });
  assert.ok(stale.conflict, 'stale save refused');
  const outside = await api.message({ type: 'readFile', path: '../../etc/passwd' });
  assert.ok(outside.error, 'outside the workspace refused');
  console.log('editor: read/save/conflict/outside OK');
  console.log('ALL INTEGRATION CHECKS PASSED');
};
