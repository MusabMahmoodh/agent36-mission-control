import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dbCandidates, detectServices, resolveDb } from '../../src/workspace/services';

const project = (files: Record<string, string>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a36-svc-'));
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), body);
  }
  return root;
};

test('database targets never include credentials', () => {
  const root = project({ '.env': 'DATABASE_URL="postgres://admin:hunter2@db.acme.dev:6543/app?sslmode=require"\n' });
  const d = resolveDb(root, 'DATABASE_URL');
  assert.equal(d.kind, 'PostgreSQL');
  assert.equal(d.target, 'db.acme.dev:6543');
  const shown = JSON.stringify(dbCandidates(root));
  assert.ok(!shown.includes('hunter2') && !shown.includes('admin'), shown);
});

test('database styles: URL default ports, HOST + PORT, SQLite, Supabase key from the same file', () => {
  const root = project({
    '.env': 'REDIS_URL=redis://localhost\nMONGO_URI=mongodb+srv://u:p@cluster0.x.mongodb.net/db\nDB_PATH=./app.sqlite\nSUPABASE_URL=https://abc.supabase.co\nSUPABASE_ANON_KEY=root-key\n',
    'api/.env.local': 'DB_HOST=10.0.0.5\nDB_PORT=3306\n',
    'mobile/.env': 'EXPO_PUBLIC_SUPABASE_URL=https://xyz.supabase.co\nEXPO_PUBLIC_SUPABASE_ANON_KEY=mobile-key\n',
  });
  assert.equal(resolveDb(root, 'REDIS_URL').target, 'localhost:6379');
  assert.equal(resolveDb(root, 'MONGO_URI').how, 'srv');
  assert.deepEqual([resolveDb(root, 'DB_HOST').kind, resolveDb(root, 'DB_HOST').target], ['MySQL', '10.0.0.5:3306']);
  assert.equal(resolveDb(root, 'DB_PATH').kind, 'SQLite');
  assert.equal(resolveDb(root, 'SUPABASE_URL').key, 'root-key');
  assert.equal(resolveDb(root, 'EXPO_PUBLIC_SUPABASE_URL').key, 'mobile-key');
  assert.match(resolveDb(root, 'NOPE').error ?? '', /isn't set/);
});

test('detection: app URLs by name, not vendor *_BASE_URL or dev tunnels; databases proposed by variable name', () => {
  const root = project({
    '.env.local': 'NOMUPAY_BASE_URL=https://api.nomupay.com\nNEXT_PUBLIC_APP_URL=https://abc.ngrok-free.dev\nNEXT_PUBLIC_API_URL=https://api.acme.dev/v1\nDATABASE_URL=postgres://u:p@db.acme.dev/app\n',
  });
  const p = detectServices(root);
  const urls = p.map((x) => x.health?.url).filter(Boolean);
  assert.deepEqual(urls, ['https://api.acme.dev/v1']);
  const db = p.find((x) => x.db);
  assert.deepEqual(db?.db, { env: 'DATABASE_URL' });
  assert.ok(!JSON.stringify(p).includes('u:p@'));
});

test('MCP: plugin servers and claude.ai connectors are listed like /mcp', async () => {
  const { pluginServers, readMcp } = await import('../../src/agents/mcp');
  const home = project({
    '.claude/settings.json': JSON.stringify({ enabledPlugins: { 'figma@dir': true, 'off@dir': false } }),
    '.claude/plugins/installed_plugins.json': '{}',
  });
  const inst = path.join(home, 'figma');
  fs.mkdirSync(inst);
  fs.writeFileSync(path.join(inst, '.mcp.json'), JSON.stringify({ mcpServers: { figma: { type: 'http', url: 'https://mcp.figma.com/mcp?token=x' } } }));
  fs.writeFileSync(path.join(home, '.claude/plugins/installed_plugins.json'), JSON.stringify({ plugins: { 'figma@dir': [{ scope: 'user', installPath: inst }] } }));
  assert.deepEqual(pluginServers(undefined, home).map((p) => p.name), ['plugin:figma:figma']);
  const m = readMcp(undefined, { claudeAiMcpEverConnected: ['claude.ai Google Drive'] }, new Map([['claude_ai_Google_Drive', { calls: 2, last: Date.now(), tools: new Map([['search', 2]]) }]]));
  const gd = m.servers.find((s) => s.name === 'claude.ai Google Drive');
  assert.equal(gd?.scope, 'claude.ai');
  assert.equal(gd?.calls, 2, 'usage merges into the connector');
});
