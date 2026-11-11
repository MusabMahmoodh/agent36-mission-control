import * as vscode from 'vscode';
import type { AgentTool, AgentToolAction } from '../shared/types';

interface Known {
  id: string;
  name: string;
  actions?: [string, string][];
}

// Coding-agent extensions we know how to dock. Anything else installed is opened via its view container.
const KNOWN: Known[] = [
  {
    id: 'anthropic.claude-code',
    name: 'Claude Code',
    actions: [
      ['New session', 'claude-vscode.editor.open'],
      ['Side panel', 'claude-vscode.sidebar.open'],
      ['Terminal', 'claude-vscode.terminal.open'],
      ['Worktree', 'claude-vscode.createWorktree'],
    ],
  },
  { id: 'github.copilot-chat', name: 'GitHub Copilot', actions: [['Chat', 'workbench.action.chat.open']] },
  { id: 'openai.chatgpt', name: 'Codex' },
  { id: 'saoudrizwan.claude-dev', name: 'Cline' },
  { id: 'rooveterinaryinc.roo-cline', name: 'Roo Code' },
  { id: 'kilocode.kilo-code', name: 'Kilo Code' },
  { id: 'continue.continue', name: 'Continue' },
  { id: 'google.geminicodeassist', name: 'Gemini Code Assist' },
  { id: 'amazonwebservices.amazon-q-vscode', name: 'Amazon Q' },
  { id: 'sourcegraph.cody-ai', name: 'Cody' },
  { id: 'augment.vscode-augment', name: 'Augment' },
];

function viewContainerCommand(ext: vscode.Extension<unknown>): string | undefined {
  const vc = (ext.packageJSON as any)?.contributes?.viewsContainers ?? {};
  const first = [...(vc.secondarySidebar ?? []), ...(vc.activitybar ?? []), ...(vc.panel ?? [])][0];
  return first?.id ? `workbench.view.extension.${first.id}` : undefined;
}

export function agentTools(): AgentTool[] {
  const tools: AgentTool[] = [];
  for (const k of KNOWN) {
    const ext = vscode.extensions.getExtension(k.id);
    if (!ext) continue;
    let actions: AgentToolAction[] = (k.actions ?? []).map(([label, command]) => ({ label, command }));
    if (!actions.length) {
      const cmd = viewContainerCommand(ext);
      if (cmd) actions = [{ label: 'Open', command: cmd }];
    }
    tools.push({ id: k.id, name: k.name, installed: true, actions });
  }
  if (!tools.some((t) => t.id === 'anthropic.claude-code')) {
    tools.unshift({
      id: 'anthropic.claude-code',
      name: 'Claude Code',
      installed: false,
      actions: [{ label: 'Install', command: 'workbench.extensions.search', args: ['anthropic.claude-code'] }],
    });
  }
  return tools;
}

/** Commands the webview is allowed to trigger. */
export function allowedCommands(tools: AgentTool[]): Set<string> {
  const s = new Set<string>(['workbench.extensions.search', 'workbench.action.openSettings', 'workbench.view.scm', 'git.pull', 'git.push', 'git.sync', 'git.fetch', 'git.checkout', 'git.commit', 'git.publish', 'git.viewHistory', 'git.stashPop', 'workbench.scm.history.focus', 'simpleBrowser.show']);
  for (const t of tools) for (const a of t.actions) s.add(a.command);
  return s;
}

export const AGENT_TERMINAL_RE = /claude|codex|aider|gemini|agent|cline|copilot|opencode|amp|goose|cursor/i;
