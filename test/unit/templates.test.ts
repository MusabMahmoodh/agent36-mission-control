import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BUILTIN_TEMPLATES, looksLikeSecret, parseVars, renderTemplate, sanitizeTemplate } from '../../src/shared/templates';
import { buildContext, TemplateStore } from '../../src/templates';
import { Memento } from './vscode-stub';

// ───────────────────────── variables
test('parseVars: plain, default, choices, multi-line, auto-filled; each name once, in order', () => {
  const vars = parseVars('Fix {{what}} on {{branch}}.\nSteps: {{steps_long}}\nLevel {{level:low,medium,high}}, target {{goal|fast}}; again {{what}} and {{notes|textarea}}');
  assert.deepEqual(
    vars.map((v) => v.name),
    ['what', 'branch', 'steps_long', 'level', 'goal', 'notes'],
  );
  const by = Object.fromEntries(vars.map((v) => [v.name, v]));
  assert.equal(by.what.label, 'What');
  assert.equal(by.what.auto, false);
  assert.equal(by.branch.auto, true, 'branch is filled by the host');
  assert.equal(by.steps_long.long, true);
  assert.equal(by.steps_long.label, 'Steps');
  assert.deepEqual(by.level.choices, ['low', 'medium', 'high']);
  assert.equal(by.level.default, 'low', 'the first choice is the default');
  assert.equal(by.goal.default, 'fast');
  assert.equal(by.notes.long, true, '|textarea makes a multi-line field without a default');
  assert.equal(by.notes.default, undefined);
});

test('renderTemplate: values win, then defaults, unknown variables stay as written', () => {
  const body = 'Do {{thing}} at {{level:low,high}} by {{when|today}} for {{who}}';
  assert.equal(renderTemplate(body, { thing: 'tests', level: 'high', when: 'friday', who: 'me' }), 'Do tests at high by friday for me');
  assert.equal(renderTemplate(body, { thing: 'tests' }), 'Do tests at low by today for {{who}}');
  assert.equal(renderTemplate(body, { thing: '', who: 'x' }), 'Do {{thing}} at low by today for x', 'an empty value counts as not given');
  assert.equal(renderTemplate('no blanks here', {}), 'no blanks here');
  assert.equal(renderTemplate('keep {{ this }} and {{other}}', { this: 'A' }), 'keep A and {{other}}', 'spaces inside the braces are fine');
});

test('built-in templates parse and render with only the auto variables missing', () => {
  for (const t of BUILTIN_TEMPLATES) {
    const vars = parseVars(t.body);
    assert.ok(vars.length > 0, `${t.id} has blanks`);
    const values = Object.fromEntries(vars.filter((v) => !v.auto).map((v) => [v.name, `<${v.name}>`]));
    const out = renderTemplate(t.body, values);
    const left = [...out.matchAll(/\{\{([A-Za-z_]+)/g)].map((m) => m[1]);
    assert.ok(left.every((n) => vars.find((v) => v.name === n)?.auto), `${t.id}: only auto variables may be left: ${left.join(',')}`);
    assert.ok(/done when|verdict|don't change any code/i.test(t.body), `${t.id} says when it is done`);
  }
  assert.equal(new Set(BUILTIN_TEMPLATES.map((t) => t.id)).size, BUILTIN_TEMPLATES.length, 'ids are unique');
});

test('looksLikeSecret flags tokens and passwords, not ordinary prompts', () => {
  for (const bad of ['use ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz', 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456', 'password=hunter2hunter2', 'postgres://admin:s3cretpw@db.acme.dev/app', 'AKIAIOSFODNN7EXAMPLE'])
    assert.ok(looksLikeSecret(bad), bad);
  for (const ok of ['Fix the login bug on {{branch}}', 'The token refresh logic is wrong', 'rotate the API key loader', 'password reset flow: add tests'])
    assert.ok(!looksLikeSecret(ok), ok);
});

test('sanitizeTemplate: requires name and body, derives an id, drops odd icons', () => {
  const t = sanitizeTemplate({ name: '  Ship it! ', body: 'do {{x}}', icon: 'rocket', description: 'd' }, 'user');
  assert.deepEqual(t, { id: 'ship-it', name: 'Ship it!', body: 'do {{x}}', scope: 'user', description: 'd', icon: 'rocket' });
  assert.equal(sanitizeTemplate({ name: 'x' }, 'user'), undefined);
  assert.equal(sanitizeTemplate({ id: 'a b', name: 'n', body: 'b', icon: '<i>' }, 'project')?.id, 'n');
  assert.equal(sanitizeTemplate({ id: 'a b', name: 'n', body: 'b', icon: '<i>' }, 'project')?.icon, undefined);
});

// ───────────────────────── storage: user (globalState) and project (.mission-control.json)
test('TemplateStore saves and loads both scopes; project templates land in .mission-control.json', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a36-tpl-'));
  fs.writeFileSync(path.join(root, '.mission-control.json'), JSON.stringify({ git: { provider: 'auto' }, services: [{ name: 'API' }] }, null, 2));
  const store = new TemplateStore(new Memento(), root);
  assert.deepEqual(store.all(), []);

  await store.save({ id: 'mine', name: 'Mine', body: 'hello {{x}}' }, 'user');
  await store.save({ id: 'team', name: 'Team', body: 'hi {{branch}}', icon: 'rocket' }, 'project');
  assert.deepEqual(
    store.all().map((t) => [t.id, t.scope]),
    [
      ['team', 'project'],
      ['mine', 'user'],
    ],
  );
  const file = JSON.parse(fs.readFileSync(path.join(root, '.mission-control.json'), 'utf8'));
  assert.deepEqual(file.templates, [{ id: 'team', name: 'Team', icon: 'rocket', body: 'hi {{branch}}' }], 'only the template fields, no scope');
  assert.deepEqual(file.services, [{ name: 'API' }], 'other keys are untouched');

  // edit in place, then move it to the other scope
  await store.save({ id: 'team', name: 'Team 2', body: 'hi {{branch}} again' }, 'project');
  assert.equal(store.project().length, 1);
  assert.equal(store.project()[0].name, 'Team 2');
  await store.save({ id: 'team', name: 'Team 2', body: 'hi' }, 'user', 'project');
  assert.equal(store.project().length, 0);
  assert.equal(store.user().length, 2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.mission-control.json'), 'utf8')).templates, undefined, 'an empty list is removed from the file');

  await store.remove('mine', 'user');
  assert.deepEqual(
    store.user().map((t) => t.id),
    ['team'],
  );
  // a second store over the same places sees the same data (a fresh window)
  const again = new TemplateStore(new Memento(), root);
  assert.deepEqual(again.project(), []);
});

test('TemplateStore ignores broken entries and never writes a project template without a workspace', async () => {
  const m = new Memento();
  await m.update('agent36.templates', [{ id: 'ok', name: 'Ok', body: 'b' }, { name: 'no body' }, 'junk', null]);
  const store = new TemplateStore(m, undefined);
  assert.deepEqual(
    store.all().map((t) => t.id),
    ['ok'],
  );
  assert.equal(await store.save({ name: 'P', body: 'b' }, 'project'), undefined);
});

// ───────────────────────── auto-filled context
test('buildContext: branch, repo, changed files, capped selection, failing PR, date', () => {
  const ctx = buildContext({
    branch: 'feat/x',
    repo: 'acme/web',
    files: [
      { path: 'src/a.ts', status: 'M', added: 3, removed: 1, events: 0 },
      { path: 'new.ts', status: '?', added: 0, removed: 0, events: 0 },
    ],
    prs: [
      { id: '1', number: 7, title: 'ok', author: 'a', isBot: false, url: 'u1', branch: 'b', draft: false, ci: 'ok', ciSummary: '', reviews: '', reviewState: 'none', updatedAt: '' },
      { id: '2', number: 9, title: 'broken', author: 'a', isBot: false, url: 'https://x/9', branch: 'b', draft: false, ci: 'fail', ciSummary: '1 failing / 5', reviews: '', reviewState: 'none', updatedAt: '' },
    ],
    activeFile: 'src/a.ts',
    selection: 'x'.repeat(5000),
  });
  assert.equal(ctx.branch, 'feat/x');
  assert.equal(ctx.repo, 'acme/web');
  assert.equal(ctx.changedFiles, 'M src/a.ts (+3 −1)\nU new.ts');
  assert.equal(ctx.activeFile, 'src/a.ts');
  assert.ok(ctx.selection!.length < 4200 && ctx.selection!.endsWith('…'), 'selection is capped');
  assert.equal(ctx.failingPR, '#9 broken (https://x/9)');
  assert.equal(ctx.failingCI, '1 failing / 5');
  assert.match(ctx.date!, /^\d{4}-\d{2}-\d{2}$/);
  const empty = buildContext({ files: [], prs: [], workspace: 'folder' });
  assert.equal(empty.repo, 'folder');
  assert.equal(empty.changedFiles, undefined);
  assert.equal(empty.failingPR, undefined);
});
