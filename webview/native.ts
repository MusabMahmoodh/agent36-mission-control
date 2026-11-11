/**
 * "Match VS Code" look. VS Code injects the active color theme into every webview as --vscode-* CSS
 * variables. Most tokens are mapped directly in native.css; the ones the stylesheet uses as
 * "r, g, b" triplets (for rgba(var(--x), alpha)) are computed here, and recomputed whenever the
 * user switches color theme.
 */

const TRIPLETS: [string, string[], string][] = [
  ['--a1', ['--vscode-textLink-foreground', '--vscode-focusBorder'], '#3794ff'],
  ['--a2', ['--vscode-charts-purple'], '#b180d7'],
  ['--a3', ['--vscode-foreground'], '#cccccc'],
  ['--surface', ['--vscode-editorWidget-background', '--vscode-sideBar-background', '--vscode-editor-background'], '#252526'],
  ['--deep', ['--vscode-textCodeBlock-background', '--vscode-editor-background'], '#1e1e1e'],
  ['--hi-rgb', ['--vscode-foreground'], '#cccccc'],
  ['--shadow-rgb', ['--vscode-widget-shadow'], '#000000'],
  ['--red-rgb', ['--vscode-charts-red', '--vscode-errorForeground'], '#f14c4c'],
  ['--amber-rgb', ['--vscode-charts-yellow', '--vscode-editorWarning-foreground'], '#cca700'],
  ['--green-rgb', ['--vscode-charts-green', '--vscode-testing-iconPassed'], '#89d185'],
  ['--blue-rgb', ['--vscode-charts-blue', '--vscode-textLink-foreground'], '#3794ff'],
  ['--violet-rgb', ['--vscode-charts-purple'], '#b180d7'],
  ['--lime-rgb', ['--vscode-charts-green'], '#89d185'],
  ['--dim-rgb', ['--vscode-descriptionForeground'], '#9d9d9d'],
];

let probe: HTMLSpanElement | undefined;
function rgb(color: string): string | undefined {
  if (!probe) {
    probe = document.createElement('span');
    probe.style.display = 'none';
    document.body.appendChild(probe);
  }
  probe.style.color = '';
  probe.style.color = color;
  const m = getComputedStyle(probe).color.match(/[\d.]+/g);
  return m && m.length >= 3 ? `${Math.round(+m[0])}, ${Math.round(+m[1])}, ${Math.round(+m[2])}` : undefined;
}

let on = false;
function apply() {
  const root = getComputedStyle(document.documentElement);
  for (const [name, sources, fallback] of TRIPLETS) {
    const v = sources.map((s) => root.getPropertyValue(s).trim()).find(Boolean) || fallback;
    const t = rgb(v);
    if (t) document.body.style.setProperty(name, t);
  }
}

let observer: MutationObserver | undefined;
export function syncNative(enabled: boolean) {
  if (enabled === on) return;
  on = enabled;
  if (!enabled) {
    for (const [name] of TRIPLETS) document.body.style.removeProperty(name);
    observer?.disconnect();
    return;
  }
  apply();
  // VS Code rewrites the variables on <html style> and the theme class on <body> when the theme changes
  observer ??= new MutationObserver(() => on && apply());
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
