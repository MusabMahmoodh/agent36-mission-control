import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export type DeployProviderId = 'vercel' | 'netlify' | 'render' | 'github-actions' | 'gitlab-ci';

export interface DeployConfig {
  provider: DeployProviderId;
  project?: string;
  team?: string;
  label?: string;
}

import type { PromptTemplate, ServiceConfig } from './shared/types';
import { sanitizeTemplate } from './shared/templates';

export interface MCConfig {
  services: ServiceConfig[];
  /** project prompt templates (shared with the team) */
  templates: PromptTemplate[];
  git: { provider: 'auto' | 'github' | 'gitlab' | 'none'; host: string };
  deploy: DeployConfig[];
  layout: string[];
  refreshSeconds: number;
  openOnStartup: boolean;
}

export const CONFIG_FILE = '.mission-control.json';
export const DEFAULT_LAYOUT = ['inbox', 'agents', 'prs', 'deploys', 'code'];

/** 'files' and 'arch' were merged into 'code'. */
function normalizeLayout(l: string[]): string[] {
  const out = l.map((w) => (w === 'files' || w === 'arch' ? 'code' : w));
  if (!out.includes('inbox')) out.unshift('inbox');
  return [...new Set(out)];
}

export function loadConfig(root: string | undefined): MCConfig {
  const c = vscode.workspace.getConfiguration('agent36');
  const cfg: MCConfig = {
    git: { provider: c.get('git.provider', 'auto'), host: c.get('gitlab.host', 'https://gitlab.com') },
    deploy: c.get<DeployConfig[]>('deploy', []),
    services: [],
    templates: [],
    layout: c.get<string[]>('layout', DEFAULT_LAYOUT),
    refreshSeconds: Math.max(20, c.get<number>('refreshSeconds', 60)),
    openOnStartup: c.get<boolean>('openOnStartup', true),
  };
  const j = readConfigFile(root);
  if (j) {
    if (j.git && typeof j.git === 'object') cfg.git = { ...cfg.git, ...j.git };
    if (Array.isArray(j.deploy)) cfg.deploy = j.deploy;
    if (Array.isArray(j.services)) cfg.services = j.services.filter((x: any) => x && typeof x.name === 'string');
    if (Array.isArray(j.templates)) cfg.templates = j.templates.map((x: unknown) => sanitizeTemplate(x, 'project')).filter(Boolean) as PromptTemplate[];
    if (Array.isArray(j.layout)) cfg.layout = j.layout;
    if (typeof j.refreshSeconds === 'number') cfg.refreshSeconds = Math.max(20, j.refreshSeconds);
  }
  cfg.layout = normalizeLayout(cfg.layout);
  cfg.git.host = cfg.git.host.replace(/\/+$/, '');
  return cfg;
}

export function readConfigFile(root: string | undefined): any | undefined {
  if (!root) return undefined;
  try {
    return JSON.parse(fs.readFileSync(path.join(root, CONFIG_FILE), 'utf8'));
  } catch {
    return undefined;
  }
}

export function patchConfigFile(root: string, fn: (j: any) => void): void {
  const j = readConfigFile(root) ?? {};
  fn(j);
  fs.writeFileSync(path.join(root, CONFIG_FILE), JSON.stringify(j, null, 2) + '\n', 'utf8');
}
