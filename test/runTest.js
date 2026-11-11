// Integration test: launches an isolated VS Code with this extension and the repo as workspace.
const path = require('path');
const os = require('os');
const { runTests } = require('@vscode/test-electron');

(async () => {
  const root = path.resolve(__dirname, '..');
  try {
    await runTests({
      // VSCODE_TEST_VERSION pins the VS Code build (e.g. 1.145.3); default: latest stable
      version: process.env.VSCODE_TEST_VERSION || undefined,
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(__dirname, 'suite.js'),
      extensionTestsEnv: { AGENT36_EVENTS_FILE: path.join(os.tmpdir(), 'agent36-test-events.jsonl') },
      launchArgs: [root, '--disable-extensions', '--user-data-dir', path.join(os.tmpdir(), 'agent36-test-user')],
    });
  } catch (e) {
    console.error('Integration test failed', e);
    process.exit(1);
  }
})();
