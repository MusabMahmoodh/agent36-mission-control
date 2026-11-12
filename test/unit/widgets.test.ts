import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { applyMap, embedUrl, findSecret, frameAllowed, looksLikeHtml, parseSpec, safeRelPath, slugId, sourceKey, validateData, validateSpec, WIDGET_LIMITS } from '../../src/shared/widgets';
import { extractJson, parsePayload, runSource } from '../../src/widgets/sources';

const base = { $schema: 'agent36-widget/v1', id: 'w', title: 'W', view: 'list' as const };
const ok = (spec: unknown, id = 'w') => {
  const r = validateSpec(spec, id);
  assert.ok(r.ok, (r as any).error);
  return r;
};
const bad = (spec: unknown, re: RegExp, id = 'w') => {
  const r = validateSpec(spec, id);
  assert.ok(!r.ok, 'expected a rejection');
  assert.match((r as any).error, re);
};

test('a valid spec of every source type passes', () => {
  ok({ ...base, source: { type: 'static', data: { items: [{ title: 'a' }] } } });
  ok({ ...base, source: { type: 'file', path: 'data/x.json', every: 60 } });
  ok({ ...base, source: { type: 'command', command: 'node scripts/x.js', every: 30 } });
  ok({ ...base, source: { type: 'http', url: 'https://api.github.com/repos/a/b/issues', headers: { Authorization: { secret: 'gh-token' } }, map: { items: '$', title: 'title' } } });
  ok({ ...base, source: { type: 'agent', prompt: 'Read-only: list my next 5 meetings, do not change anything. Return {"items":[...]}', every: 300 }, actions: [{ label: 'Open', url: 'https://calendar.google.com' }] });
});

test('rule 1: HTML anywhere is rejected, and unknown keys are rejected', () => {
  bad({ ...base, title: 'Hi <b>there</b>', source: { type: 'static', data: { items: [] } } }, /HTML/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: '<img src=x onerror=alert(1)>' }] } } }, /HTML/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: '&lt;script&gt;' }] } } }, /HTML/);
  bad({ ...base, style: 'color:red', source: { type: 'static', data: { items: [] } } }, /unknown key "style"/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: 'a', html: '<b>' }] } } }, /unknown key "html"/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: 'a', class: 'x' }] } } }, /unknown key "class"/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: 'a', url: 'javascript:alert(1)' }] } } }, /https/);
  // an email address in angle brackets is not a tag
  assert.equal(looksLikeHtml('Re: invoice <no-reply@acme.dev>'), false);
  assert.equal(looksLikeHtml('<script>x</script>'), true);
  assert.equal(looksLikeHtml('<!-- c -->'), true);
});

test('rule 2: views, tones, icons and sizes come from the allow-lists', () => {
  bad({ ...base, view: 'iframe', source: { type: 'static', data: {} } }, /view must be one of/);
  bad({ ...base, icon: 'trash', source: { type: 'static', data: { items: [] } } }, /icon/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: 'a', badge: { text: 'x', tone: 'red' } }] } } }, /tone/);
  bad({ ...base, source: { type: 'static', data: { items: Array.from({ length: WIDGET_LIMITS.items + 1 }, () => ({ title: 'a' })) } } }, /too many items/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: 'x'.repeat(WIDGET_LIMITS.str + 1) }] } } }, /too long/);
  bad({ ...base, title: 'x'.repeat(61), source: { type: 'static', data: { items: [] } } }, /too long/);
  bad({ ...base, view: 'table', source: { type: 'static', data: { columns: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], rows: [] } } }, /columns/);
});

test('rule 3: actions are read-only: https, workspace file, copy or prompt; nothing else', () => {
  ok({ ...base, source: { type: 'static', data: { items: [] } }, actions: [{ label: 'a', url: 'https://x.dev' }, { label: 'b', file: 'src/a.ts' }, { label: 'c', copy: 'text' }, { label: 'd', prompt: 'look at x' }] });
  bad({ ...base, source: { type: 'static', data: { items: [] } }, actions: [{ label: 'a', command: 'rm -rf /' }] }, /unknown key "command"/);
  bad({ ...base, source: { type: 'static', data: { items: [] } }, actions: [{ label: 'a', url: 'http://x.dev' }] }, /https/);
  bad({ ...base, source: { type: 'static', data: { items: [] } }, actions: [{ label: 'a', url: 'https://x.dev', copy: 'b' }] }, /exactly one/);
  bad({ ...base, source: { type: 'static', data: { items: [] } }, actions: [{ label: 'a', file: '../../etc/passwd' }] }, /relative path/);
});

test('rule 4: secrets in a file are rejected and described', () => {
  bad({ ...base, source: { type: 'http', url: 'https://api.github.com/user', headers: { Authorization: 'Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789' } } }, /secret/);
  bad({ ...base, source: { type: 'http', url: 'https://api.github.com/user', headers: { 'X-Api-Key': 'plain' } } }, /secret/);
  bad({ ...base, source: { type: 'http', url: 'https://api.example.com/x?token=abcdefghij' } }, /credential in a URL/);
  bad({ ...base, source: { type: 'command', command: 'curl -H "Authorization: Bearer sk-abcdefghijklmnopqrstuvwxyz" https://x' } }, /secret|API key/);
  const text = JSON.stringify({ ...base, description: 'xoxb-1234567890-abcdefghij', source: { type: 'static', data: { items: [] } } });
  const r = parseSpec(text, 'w');
  assert.ok(!r.ok && /Slack token/.test(r.error), JSON.stringify(r));
  assert.equal(findSecret('https://github.com/MusabMahmoodh/agent36-mission-control/issues'), undefined, 'a long URL path is not a token');
  assert.equal(findSecret('node .mission-control/widgets/scripts/outdated.js'), undefined);
  assert.match(findSecret('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U') ?? '', /JWT/);
});

test('http rule: only https URLs', () => {
  bad({ ...base, source: { type: 'http', url: 'http://api.example.com/x' } }, /https/);
  bad({ ...base, source: { type: 'http', url: 'ftp://api.example.com/x' } }, /https/);
  bad({ ...base, source: { type: 'static', data: { items: [{ title: 'a', url: 'http://x.dev' }] } } }, /https/);
});

test('file rule: paths stay inside the workspace or the widgets folder', () => {
  bad({ ...base, source: { type: 'file', path: '../secrets.json' } }, /relative path/);
  bad({ ...base, source: { type: 'file', path: '/etc/passwd' } }, /relative path/);
  bad({ ...base, source: { type: 'file', path: 'C:\\Users\\x\\.ssh\\id_rsa' } }, /relative path/);
  bad({ ...base, source: { type: 'file', path: '~/.aws/credentials' } }, /relative path/);
  assert.equal(safeRelPath('data/ok.json'), true);
  assert.equal(safeRelPath('a/../../b'), false);
});

test('file source at run time: a symlink-free path outside both folders is refused', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a36-w-'));
  const wdir = path.join(root, '.mission-control', 'widgets');
  fs.mkdirSync(wdir, { recursive: true });
  fs.writeFileSync(path.join(root, 'data.json'), JSON.stringify({ items: [{ title: 'from file' }] }));
  const spec = ok({ ...base, source: { type: 'file', path: 'data.json' } }).value;
  const env = { root, widgetDir: wdir, scope: 'project' as const, trusted: true, getSecret: async () => undefined };
  const r = await runSource(spec, env);
  assert.ok(r.ok && r.data.kind === 'list' && r.data.items[0].title === 'from file');
  // a valid-looking relative path that resolves above the root (through the widgets folder) is still refused
  // (the validator already rejects "..", so force a bad path past validation to exercise the runtime check)
  const spec2 = JSON.parse(JSON.stringify(ok({ ...base, source: { type: 'file', path: 'data.json' } }).value));
  spec2.source.path = 'x/../../../../../../etc/hosts';
  const r2 = await runSource(spec2, env);
  assert.ok(!r2.ok && /not found inside/.test(r2.error));
});

test('oversize payloads are rejected', () => {
  const big = parsePayload('{"text":"' + 'x'.repeat(WIDGET_LIMITS.payload) + '"}', 'the command output');
  assert.ok(!big.ok && /too big/.test(big.error));
  const text = JSON.stringify({ ...base, view: 'text', source: { type: 'static', data: { text: 'x'.repeat(WIDGET_LIMITS.spec) } } });
  const r = parseSpec(text, 'w');
  assert.ok(!r.ok && /too big/.test(r.error));
  const d = validateData('text', { text: 'x'.repeat(WIDGET_LIMITS.text + 1) });
  assert.ok(!d.ok && /too long/.test(d.error));
});

test('command and agent sources do not run in an untrusted workspace', async () => {
  const spec = ok({ ...base, source: { type: 'command', command: 'echo {"items":[]}' } }).value;
  const env = { widgetDir: os.tmpdir(), scope: 'project' as const, trusted: false, getSecret: async () => undefined };
  const r = await runSource(spec, env);
  assert.ok(!r.ok && /trusted/.test(r.error));
  const a = ok({ ...base, source: { type: 'agent', prompt: 'read-only: do not change anything; list x' } }).value;
  const r2 = await runSource(a, { ...env, allowAgent: true });
  assert.ok(!r2.ok && /trusted/.test(r2.error));
});

test('command source: runs with the project .env, parses stdout, enforces the contract', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a36-w-'));
  const spec = ok({ ...base, view: 'stats', source: { type: 'command', command: `node -e "console.log(JSON.stringify({stats:[{label:'env',value:process.env.A36_T||'missing'}]}))"` } }).value;
  const env = { root, widgetDir: root, scope: 'project' as const, trusted: true, env: { A36_T: 'yes' }, getSecret: async () => undefined };
  const r = await runSource(spec, env);
  assert.ok(r.ok && r.data.kind === 'stats' && r.data.stats[0].value === 'yes', JSON.stringify(r));
  const wrong = ok({ ...base, view: 'stats', source: { type: 'command', command: `node -e "console.log(JSON.stringify({items:[]}))"` } }).value;
  const r2 = await runSource(wrong, env);
  assert.ok(!r2.ok && /contract/.test(r2.error));
  const fails = ok({ ...base, source: { type: 'command', command: `node -e "console.error('boom');process.exit(3)"` } }).value;
  const r3 = await runSource(fails, env);
  assert.ok(!r3.ok && /exit 3: boom/.test(r3.error), r3.ok ? '' : r3.error);
});

test('agent prompts must ask for read-only work and intervals have floors', () => {
  bad({ ...base, source: { type: 'agent', prompt: 'Send an email to everyone' } }, /read-only/);
  bad({ ...base, source: { type: 'agent', prompt: 'read-only: list my meetings', every: 60 } }, /between 300/);
  bad({ ...base, source: { type: 'command', command: 'ls', every: 5 } }, /between 30/);
  // prompts and commands are never rendered as markup, so <placeholders> are allowed there (but not in titles)
  ok({ ...base, source: { type: 'agent', prompt: 'Read-only, do not change anything. Return {"items":[{"title":"<event title>","time":"<ISO start>"}]}' } });
  ok({ ...base, source: { type: 'command', command: 'node x.js > /dev/null 2>&1; cat out.json' } });
  const a = ok({ ...base, source: { type: 'agent', prompt: 'read-only: list my meetings' } }).value;
  const b = ok({ ...base, source: { type: 'agent', prompt: 'read-only: list my emails' } }).value;
  assert.notEqual(sourceKey(a.source), sourceKey(b.source), 'a changed prompt needs a new approval');
});

test('id must match the file name and $schema must be v1', () => {
  bad({ ...base, id: 'other', source: { type: 'static', data: { items: [] } } }, /match the file name/);
  bad({ ...base, id: 'Bad Id', source: { type: 'static', data: { items: [] } } }, /id must be/, 'Bad Id');
  bad({ ...base, $schema: 'agent36-widget/v2', source: { type: 'static', data: { items: [] } } }, /\$schema/);
});

test('data contracts: every view, plus the soft error', () => {
  assert.ok(validateData('stats', { stats: [{ label: 'Open', value: 7, tone: 'warn' }] }).ok);
  assert.ok(validateData('table', { columns: ['a', 'b'], rows: [['1', 2], [true, null]] }).ok);
  assert.ok(validateData('progress', { bars: [{ label: 'x', value: 3, max: 10 }] }).ok);
  assert.ok(validateData('links', { links: [{ label: 'x', url: 'https://x.dev', icon: 'link' }] }).ok);
  assert.ok(validateData('text', { text: 'line 1\nline 2' }).ok);
  const e = validateData('list', { error: "Connect Gmail in Claude Code's /mcp first" });
  assert.ok(e.ok && e.value.kind === 'error');
  assert.ok(!validateData('progress', { bars: [{ label: 'x', value: 'three' }] }).ok);
  assert.ok(!validateData('list', { items: [{ title: 'a' }], extra: 1 }).ok);
});

test('http map shapes any response without code', () => {
  const resp = [{ title: 'Bug', user: { login: 'maya' }, html_url: 'https://github.com/a/b/issues/1', state: 'open', body: '<p>html</p>' }];
  const shaped = applyMap('list', resp, { items: '$', title: 'title', subtitle: 'user.login', url: 'html_url', badge: 'state' }) as any;
  assert.deepEqual(shaped.items[0], { title: 'Bug', subtitle: 'maya', url: 'https://github.com/a/b/issues/1', badge: { text: 'open' } });
  assert.ok(validateData('list', shaped).ok);
  const stats = applyMap('stats', { open_issues_count: 4, nested: { n: 2 } }, { stats: [{ label: 'Open', value: 'open_issues_count' }, { label: 'N', value: 'nested.n' }] }) as any;
  assert.deepEqual(stats.stats.map((s: any) => s.value), ['4', '2']);
  const notArr = applyMap('list', { data: {} }, { items: 'data', title: 't' }) as any;
  assert.match(notArr.error, /did not point at an array/);
});

test('the exact spec the wizard writes for a browser app is valid (icons included)', () => {
  // mirrors finish() in webview/widgets/custom.ts: a YouTube link and a plain site
  for (const [url, icon] of [
    ['https://www.youtube.com/embed/videoseries?list=PL123', 'play'],
    ['https://docs.acme.dev/guide', 'browser'],
  ])
    ok({ $schema: 'agent36-widget/v1', id: 'focus-music', title: 'Focus music', icon, column: 'R', view: 'browser', source: { type: 'browser', url, height: 340 }, actions: [{ label: 'Open in browser', icon: 'link-external', url: 'https://www.youtube.com/watch?v=abc' }] }, 'focus-music');
});

test('browser apps: https pages inside the card, view and source must match, pages and height are capped', () => {
  ok({ ...base, view: 'browser', source: { type: 'browser', url: 'https://www.youtube.com/embed/videoseries?list=PL123', height: 320, pages: [{ label: 'Lo-fi', url: 'https://www.youtube.com/embed/videoseries?list=PL123' }] } });
  bad({ ...base, view: 'browser', source: { type: 'static', data: { url: 'https://x.dev' } } }, /browser view needs/);
  bad({ ...base, view: 'list', source: { type: 'browser', url: 'https://x.dev' } }, /needs "view": "browser"/);
  bad({ ...base, view: 'browser', source: { type: 'browser', url: 'http://x.dev' } }, /https/);
  bad({ ...base, view: 'browser', source: { type: 'browser', url: 'https://x.dev', height: 20 } }, /height/);
  bad({ ...base, view: 'browser', source: { type: 'browser', url: 'https://x.dev', pages: Array.from({ length: 9 }, (_, i) => ({ label: `p${i}`, url: 'https://x.dev' })) } }, /pages/);
  bad({ ...base, view: 'browser', source: { type: 'browser', url: 'https://x.dev', script: 'alert(1)' } }, /unknown key/);
  const d = validateData('browser', { url: 'https://x.dev' });
  assert.ok(d.ok && d.value.kind === 'browser' && d.value.height === 340 && d.value.pages.length === 0);
});

test('launchers view: same contract as links; the app catalog recognises URLs and names and knows embed variants', async () => {
  const d = validateData('launchers', { links: [{ label: 'Discord', url: 'https://discord.com/app', icon: 'comment-discussion' }] });
  assert.ok(d.ok && d.value.kind === 'launchers');
  const { appEmbedUrl, matchApp, KNOWN_APPS } = await import('../../src/shared/apps');
  const { WIDGET_ICONS } = await import('../../src/shared/widgets');
  for (const a of KNOWN_APPS) assert.ok((WIDGET_ICONS as readonly string[]).includes(a.icon), `${a.id} icon ${a.icon} must be allowed`);
  assert.equal(matchApp('https://discord.com/channels/1/2')?.id, 'discord');
  assert.equal(matchApp('https://acme.atlassian.net/browse/X-1')?.id, 'jira');
  assert.equal(matchApp('my discord dms')?.id, 'discord');
  assert.equal(matchApp('https://example.com'), undefined);
  assert.equal(appEmbedUrl('https://open.spotify.com/playlist/37i9dQZF1DX8NTLI2TtZa6?si=x').url, 'https://open.spotify.com/embed/playlist/37i9dQZF1DX8NTLI2TtZa6');
  assert.equal(appEmbedUrl('https://www.loom.com/share/abc123def').url, 'https://www.loom.com/embed/abc123def');
  assert.match(appEmbedUrl('https://www.figma.com/design/KEY/Name?node-id=1').url, /^https:\/\/www\.figma\.com\/embed\?embed_host=agent36&url=/);
  assert.equal(appEmbedUrl('https://www.youtube.com/watch?v=jfKfPfyJRdk').url, 'https://www.youtube.com/embed/jfKfPfyJRdk');
  assert.equal(appEmbedUrl('https://github.com/a/b').changed, false);
});

test('browser apps: YouTube links become embed URLs; framing refusals are read from headers', () => {
  assert.equal(embedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').url, 'https://www.youtube.com/embed/dQw4w9WgXcQ');
  assert.equal(embedUrl('https://youtu.be/dQw4w9WgXcQ?list=PLabc').url, 'https://www.youtube.com/embed/dQw4w9WgXcQ?list=PLabc');
  assert.equal(embedUrl('https://www.youtube.com/playlist?list=PLabc').url, 'https://www.youtube.com/embed/videoseries?list=PLabc');
  assert.equal(embedUrl('https://www.youtube.com/shorts/abcdefghijk').url, 'https://www.youtube.com/embed/abcdefghijk');
  assert.match(embedUrl('https://www.youtube.com/').note ?? '', /can't be embedded/);
  assert.deepEqual(embedUrl('https://docs.acme.dev/guide'), { url: 'https://docs.acme.dev/guide', changed: false });
  assert.equal(frameAllowed({}).ok, true);
  assert.equal(frameAllowed({ 'x-frame-options': 'SAMEORIGIN' }).ok, false);
  assert.equal(frameAllowed({ 'x-frame-options': 'DENY' }).ok, false);
  assert.equal(frameAllowed({ 'content-security-policy': "default-src 'self'; frame-ancestors 'self' https://app.acme.dev" }).ok, false);
  assert.equal(frameAllowed({ 'content-security-policy': "frame-ancestors *" }).ok, true);
  assert.equal(frameAllowed({ 'content-security-policy': "default-src 'self'" }).ok, true, 'no frame-ancestors directive = allowed');
  assert.equal(slugId('My YouTube · Focus music!!'), 'my-youtube-focus-music');
  assert.equal(slugId('   '), 'widget');
});

test('agent answers: JSON is pulled out of prose or a fence', () => {
  assert.deepEqual(extractJson('{"items":[]}'), { items: [] });
  assert.deepEqual(extractJson('Here you go:\n```json\n{"items":[{"title":"a"}]}\n```'), { items: [{ title: 'a' }] });
  assert.deepEqual(extractJson('Sure. {"error":"Connect Gmail first"} Let me know.'), { error: 'Connect Gmail first' });
  assert.equal(extractJson('no json here'), undefined);
});
