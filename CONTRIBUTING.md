# Contributing

Thanks for helping make agent-first development calmer. Bug reports, providers, themes, docs and ideas are all welcome.

## Dev setup

```bash
git clone https://github.com/MusabMahmoodh/agent36-mission-control
cd agent36-mission-control
npm install
npm run watch        # rebuilds extension + webview on change
```

Open the folder in VS Code and press <kbd>F5</kbd> to launch an Extension Development Host. Reload that window (<kbd>Ctrl+R</kbd>) after a rebuild.

| Script | |
|---|---|
| `npm run typecheck` | `tsc --noEmit` over extension + webview |
| `npm run test:unit` | Fast logic tests (`node:test`) with `vscode` stubbed |
| `npm run test:integration` | Launches a throwaway VS Code and drives the real extension |
| `npm run package` | Typecheck, generate themes, production build, then `.vsix` |

> Running the integration test from *inside* VS Code's integrated terminal? Unset `ELECTRON_RUN_AS_NODE` first.

## Where to start

- 🟢 **Good first issues:** a new deployment provider ([guide](docs/providers.md#add-a-deployment-platform)), a new theme, docs.
- 🟡 **Medium:** inbox rules, a git host, the Deps view.
- 🔴 **Big:** live activity for other coding agents, an MCP server, PR actions.

## Guidelines

- **Keep the webview framework-free.** It's plain TypeScript and template strings for a ~25 KB bundle. Render through `setHtml(id, html)` so unchanged regions don't touch the DOM.
- **Never block the extension host.** Yield in loops over files, cap work, and prefer incremental reads.
- **No new network destinations** beyond the provider being integrated, and no telemetry.
- **Use theme variables** (`var(--cyan)`, `rgba(var(--a1), .2)`) instead of hard-coded colors so all five themes keep working. Check UI changes in Neon *and* Daylight.
- **Test the logic.** New inbox rules, parsers and providers should get a unit test in `test/unit/`.
- Keep PRs focused, and add a line to `CHANGELOG.md` under **Unreleased**.

## Releasing (maintainers)

1. Move **Unreleased** notes in `CHANGELOG.md` under a version heading and bump `version` in `package.json`.
2. `git tag vX.Y.Z && git push --tags`. The Release workflow builds the `.vsix`, creates a GitHub Release and, if `VSCE_PAT` / `OVSX_PAT` secrets are set, publishes to the Marketplace and Open VSX.

By contributing you agree that your contributions are licensed under the MIT License and that you'll follow the [Code of Conduct](CODE_OF_CONDUCT.md).
