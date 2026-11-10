# Troubleshooting & FAQ

**The Agents widget is empty.**
Mission Control shows Claude Code sessions whose working directory is the open folder (or a worktree under it). Start one with the command bar. If you run Claude Code with a custom `CLAUDE_CONFIG_DIR`, VS Code must be started with the same variable.

**An agent is waiting for permission but shows WORKING.**
Transcripts don't record permission prompts. Run **Agent36: Install Claude Code Live Hooks**; sessions started afterwards report "needs you" within a second.

**Pull requests say "Connect GitHub".**
Click it: VS Code asks once for GitHub access with the `repo` scope. If your remote isn't on github.com or gitlab.com, set `agent36.git.provider` and, for GitLab, `agent36.gitlab.host`.

**Deployments show an error.**
The token was rejected or lacks access to that team or project. Run **Agent36: Connect Deployment Platform** again and choose *Enter a new token*.

**Fix with agent opened Claude Code, but the prompt box is empty.**
Some Claude Code versions don't accept a prefilled prompt from other extensions. The prompt is always copied to your clipboard, so paste with <kbd>Ctrl</kbd>+<kbd>V</kbd>. You can also set `agent36.fixWith` to `terminal`.

**The Codebase map is huge or slow.**
It only expands folders with changes. Collapse folders by clicking them, use the filter box, or switch to List. Indexing is capped at 60k tracked files and 5k parsed sources. **Rebuild Architecture Map** re-indexes.

**Does it work in Cursor / Windsurf / VSCodium?**
They run VS Code extensions, so install the `.vsix` the same way. Agent Mode's Claude slot needs the Claude Code extension.

**Does it send data anywhere?**
No. There's no telemetry and no backend. Network calls go only to the providers you connect.

**Where are logs?**
Output panel → **Agent36 Mission Control**.

**How do I reset everything?**
Delete `.mission-control.json`, run **Forget Stored Token…** for each token, and remove the `agent36-hook` entries from `.claude/settings.local.json`.
