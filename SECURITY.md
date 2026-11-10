# Security policy

## Reporting a vulnerability

Please **don't open a public issue**. Use [GitHub's private vulnerability reporting](https://github.com/MusabMahmoodh/agent36-mission-control/security/advisories/new) instead. You'll get a response within a few days, and credit in the release notes if you'd like it.

## Scope

In scope: anything that lets a workspace, a webview, a provider response or a hook event:

- run commands other than Mission Control's or known agent extensions'
- read or write files outside the workspace
- exfiltrate tokens from SecretStorage
- inject script into the dashboard

## Design notes

- Webviews use a nonce-based Content Security Policy and can only request an allow-listed set of commands.
- Provider data is HTML-escaped before rendering.
- API tokens are kept in VS Code SecretStorage and sent only to the provider they belong to.
- Hook events are read from a local file; no network listener is opened.
