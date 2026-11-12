// Generates the VS Code color themes in ./themes from one palette per look.
// Run: node scripts/gen-themes.mjs   (also runs as part of `npm run build`)
import { writeFileSync, mkdirSync } from 'fs';

const PALETTES = {
  neon: {
    name: 'Vibenaut Neon', type: 'dark',
    bg0: '#05070d', bg1: '#070b14', bg2: '#0b1222', hl: '#0e172a',
    fg: '#d6e2fb', fg2: '#a9bbdb', dim: '#7f95bb', muted: '#5b6f92', faint: '#2a3a58', comment: '#4b5d80',
    accent: '#22d3ee', accent2: '#e879f9', green: '#34d399', amber: '#fbbf24', red: '#fb7185', blue: '#60a5fa', violet: '#a78bfa',
    string: '#a3e635', number: '#fbbf24', fn: '#22d3ee', type: '#a78bfa', keyword: '#e879f9', param: '#fda4af', prop: '#93c5fd', self: '#f472b6',
    button: '#0e7490',
  },
  aurora: {
    name: 'Vibenaut Aurora', type: 'dark',
    bg0: '#040a0c', bg1: '#061013', bg2: '#0b1b1f', hl: '#0d2024',
    fg: '#d9f5ef', fg2: '#a9d6cd', dim: '#7fb0a7', muted: '#5a8a82', faint: '#1f3d39', comment: '#4c7a73',
    accent: '#2dd4bf', accent2: '#a78bfa', green: '#4ade80', amber: '#fcd34d', red: '#fb7185', blue: '#38bdf8', violet: '#c4b5fd',
    string: '#86efac', number: '#fcd34d', fn: '#5eead4', type: '#c4b5fd', keyword: '#a78bfa', param: '#fda4af', prop: '#7dd3fc', self: '#f0abfc',
    button: '#0f766e',
  },
  ember: {
    name: 'Vibenaut Ember', type: 'dark',
    bg0: '#0b0705', bg1: '#110b08', bg2: '#1a110c', hl: '#1f140e',
    fg: '#f8e7da', fg2: '#dcc2ae', dim: '#b1927b', muted: '#8a6f5c', faint: '#3d2b20', comment: '#7a5f4d',
    accent: '#fb923c', accent2: '#f43f5e', green: '#a3e635', amber: '#fcd34d', red: '#f87171', blue: '#fbbf24', violet: '#f9a8d4',
    string: '#fde68a', number: '#fca5a5', fn: '#fdba74', type: '#f9a8d4', keyword: '#fb7185', param: '#fecaca', prop: '#fcd34d', self: '#f472b6',
    button: '#c2410c',
  },
  matrix: {
    name: 'Vibenaut Matrix', type: 'dark',
    bg0: '#010402', bg1: '#030905', bg2: '#06130b', hl: '#08180e',
    fg: '#c8f7d4', fg2: '#9fdcb2', dim: '#6fae83', muted: '#4c8a60', faint: '#173322', comment: '#3f7552',
    accent: '#22c55e', accent2: '#a3e635', green: '#4ade80', amber: '#facc15', red: '#f87171', blue: '#4ade80', violet: '#86efac',
    string: '#bef264', number: '#facc15', fn: '#4ade80', type: '#86efac', keyword: '#a3e635', param: '#d9f99d', prop: '#6ee7b7', self: '#bbf7d0',
    button: '#15803d',
  },
  daylight: {
    name: 'Vibenaut Daylight', type: 'light',
    bg0: '#eef2f8', bg1: '#ffffff', bg2: '#f4f7fb', hl: '#f1f5fb',
    fg: '#1e293b', fg2: '#334155', dim: '#55657e', muted: '#64748b', faint: '#cbd5e1', comment: '#94a3b8',
    accent: '#0891b2', accent2: '#c026d3', green: '#059669', amber: '#b45309', red: '#e11d48', blue: '#2563eb', violet: '#7c3aed',
    string: '#15803d', number: '#b45309', fn: '#0e7490', type: '#7c3aed', keyword: '#c026d3', param: '#be123c', prop: '#1d4ed8', self: '#db2777',
    button: '#0891b2',
  },
};

const a = (hex, alpha) => hex + alpha; // #rrggbb + aa

function theme(p) {
  const light = p.type === 'light';
  const onAccent = light ? '#ffffff' : p.bg0;
  return {
    $schema: 'vscode://schemas/color-theme',
    name: p.name,
    type: p.type,
    colors: {
      focusBorder: a(p.accent, '80'), foreground: p.fg, descriptionForeground: p.dim, errorForeground: p.red,
      'selection.background': a(p.accent, '40'), 'widget.shadow': light ? '#0f172a1f' : '#00000080', 'icon.foreground': p.fg2,
      'textLink.foreground': p.accent, 'textLink.activeForeground': p.accent,
      'editor.background': p.bg1, 'editor.foreground': p.fg,
      'editorLineNumber.foreground': p.faint, 'editorLineNumber.activeForeground': p.accent,
      'editorCursor.foreground': p.accent, 'editor.selectionBackground': a(p.blue, light ? '30' : '40'), 'editor.inactiveSelectionBackground': a(p.blue, '22'),
      'editor.selectionHighlightBackground': a(p.accent, '1f'), 'editor.wordHighlightBackground': a(p.violet, '22'),
      'editor.findMatchBackground': a(p.accent2, '55'), 'editor.findMatchHighlightBackground': a(p.accent2, '25'),
      'editor.lineHighlightBackground': p.hl, 'editor.lineHighlightBorder': '#00000000',
      'editorIndentGuide.background1': light ? '#e2e8f0' : p.faint + '80', 'editorIndentGuide.activeBackground1': a(p.accent, '55'),
      'editorWhitespace.foreground': p.faint, 'editorBracketMatch.background': a(p.accent, '22'), 'editorBracketMatch.border': a(p.accent, '88'),
      'editorBracketHighlight.foreground1': p.accent, 'editorBracketHighlight.foreground2': p.accent2, 'editorBracketHighlight.foreground3': p.string,
      'editorBracketHighlight.foreground4': p.amber, 'editorBracketHighlight.foreground5': p.violet, 'editorBracketHighlight.foreground6': p.blue,
      'editorGutter.addedBackground': p.green, 'editorGutter.modifiedBackground': p.accent, 'editorGutter.deletedBackground': p.red,
      'editorError.foreground': p.red, 'editorWarning.foreground': p.amber, 'editorInfo.foreground': p.accent,
      'editorWidget.background': p.bg2, 'editorWidget.border': a(p.accent, '33'),
      'editorSuggestWidget.background': p.bg2, 'editorSuggestWidget.border': a(p.accent, '33'), 'editorSuggestWidget.selectedBackground': a(p.accent, '22'), 'editorSuggestWidget.highlightForeground': p.accent,
      'editorHoverWidget.background': p.bg2, 'editorHoverWidget.border': a(p.accent, '33'),
      'editorGroup.border': a(p.accent, '1a'), 'editorGroupHeader.tabsBackground': p.bg0, 'editorGroupHeader.tabsBorder': a(p.accent, '1a'),
      'editorOverviewRuler.border': '#00000000', 'minimap.background': p.bg1,
      'diffEditor.insertedTextBackground': a(p.green, '22'), 'diffEditor.removedTextBackground': a(p.red, '22'),
      'tab.activeBackground': p.bg1, 'tab.inactiveBackground': p.bg0, 'tab.activeForeground': p.fg, 'tab.inactiveForeground': p.muted,
      'tab.border': p.bg0, 'tab.activeBorderTop': p.accent, 'tab.activeBorder': '#00000000', 'tab.hoverBackground': p.bg2, 'tab.unfocusedActiveBorderTop': a(p.accent, '55'),
      'titleBar.activeBackground': p.bg0, 'titleBar.activeForeground': p.fg2, 'titleBar.inactiveBackground': p.bg0, 'titleBar.border': a(p.accent, '1a'),
      'commandCenter.background': p.bg2, 'commandCenter.border': a(p.accent, '33'), 'commandCenter.activeBorder': a(p.accent, '88'),
      'activityBar.background': p.bg0, 'activityBar.foreground': p.accent, 'activityBar.inactiveForeground': p.muted, 'activityBar.border': a(p.accent, '14'),
      'activityBar.activeBorder': p.accent, 'activityBar.activeBackground': a(p.accent, '10'), 'activityBarBadge.background': p.accent2, 'activityBarBadge.foreground': onAccent,
      'sideBar.background': p.bg1, 'sideBar.foreground': p.fg2, 'sideBar.border': a(p.accent, '14'), 'sideBarTitle.foreground': p.accent,
      'sideBarSectionHeader.background': p.bg0, 'sideBarSectionHeader.foreground': p.dim, 'sideBarSectionHeader.border': a(p.accent, '14'),
      'list.activeSelectionBackground': a(p.accent, '24'), 'list.activeSelectionForeground': p.fg, 'list.inactiveSelectionBackground': a(p.accent, '14'),
      'list.hoverBackground': a(p.accent, '0d'), 'list.focusOutline': a(p.accent, '66'), 'list.highlightForeground': p.accent, 'tree.indentGuidesStroke': p.faint,
      'gitDecoration.modifiedResourceForeground': p.amber, 'gitDecoration.untrackedResourceForeground': p.green, 'gitDecoration.addedResourceForeground': p.green,
      'gitDecoration.deletedResourceForeground': p.red, 'gitDecoration.ignoredResourceForeground': p.muted, 'gitDecoration.conflictingResourceForeground': p.accent2,
      'statusBar.background': p.bg0, 'statusBar.foreground': p.dim, 'statusBar.border': a(p.accent, '1f'), 'statusBar.debuggingBackground': p.accent2,
      'statusBar.debuggingForeground': onAccent, 'statusBar.noFolderBackground': p.bg0, 'statusBarItem.hoverBackground': a(p.accent, '1f'),
      'statusBarItem.remoteBackground': p.accent, 'statusBarItem.remoteForeground': onAccent, 'statusBarItem.prominentBackground': a(p.accent2, '33'),
      'panel.background': p.bg1, 'panel.border': a(p.accent, '1f'), 'panelTitle.activeBorder': p.accent, 'panelTitle.activeForeground': p.fg, 'panelTitle.inactiveForeground': p.muted,
      'terminal.background': p.bg1, 'terminal.foreground': p.fg, 'terminalCursor.foreground': p.accent,
      'terminal.ansiBlack': light ? '#334155' : p.bg2, 'terminal.ansiRed': p.red, 'terminal.ansiGreen': p.green, 'terminal.ansiYellow': p.amber, 'terminal.ansiBlue': p.blue,
      'terminal.ansiMagenta': p.accent2, 'terminal.ansiCyan': p.accent, 'terminal.ansiWhite': light ? '#64748b' : p.fg2,
      'terminal.ansiBrightBlack': p.muted, 'terminal.ansiBrightRed': p.red, 'terminal.ansiBrightGreen': p.green, 'terminal.ansiBrightYellow': p.amber,
      'terminal.ansiBrightBlue': p.blue, 'terminal.ansiBrightMagenta': p.accent2, 'terminal.ansiBrightCyan': p.accent, 'terminal.ansiBrightWhite': light ? '#0f172a' : '#f8fafc',
      'input.background': p.bg2, 'input.border': a(p.accent, '2a'), 'input.foreground': p.fg, 'input.placeholderForeground': p.muted, 'inputOption.activeBorder': p.accent,
      'dropdown.background': p.bg2, 'dropdown.border': a(p.accent, '2a'), 'quickInput.background': p.bg2, 'quickInputList.focusBackground': a(p.accent, '24'),
      'pickerGroup.foreground': p.accent2, 'pickerGroup.border': a(p.accent, '22'),
      'button.background': p.button, 'button.foreground': '#ffffff', 'button.hoverBackground': p.accent, 'button.secondaryBackground': light ? '#e2e8f0' : p.bg2,
      'badge.background': p.accent2, 'badge.foreground': onAccent, 'progressBar.background': p.accent,
      'scrollbarSlider.background': a(p.accent, '1a'), 'scrollbarSlider.hoverBackground': a(p.accent, '33'), 'scrollbarSlider.activeBackground': a(p.accent, '55'),
      'notifications.background': p.bg2, 'notifications.border': a(p.accent, '33'), 'notificationToast.border': a(p.accent, '33'),
      'menu.background': p.bg2, 'menu.selectionBackground': a(p.accent, '24'), 'menu.border': a(p.accent, '22'),
      'breadcrumb.foreground': p.muted, 'breadcrumb.focusForeground': p.accent,
      'peekView.border': p.accent2, 'peekViewEditor.background': p.bg2, 'peekViewResult.background': p.bg1, 'peekViewTitle.background': p.bg2,
    },
    tokenColors: [
      { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: p.comment, fontStyle: 'italic' } },
      { scope: ['keyword', 'storage.type', 'storage.modifier', 'keyword.control'], settings: { foreground: p.keyword } },
      { scope: ['keyword.operator', 'punctuation.separator', 'punctuation.terminator'], settings: { foreground: p.dim } },
      { scope: ['string', 'string.quoted', 'string.template'], settings: { foreground: p.string } },
      { scope: ['constant.numeric', 'constant.language', 'constant.character'], settings: { foreground: p.number } },
      { scope: ['entity.name.function', 'support.function', 'meta.function-call entity.name.function'], settings: { foreground: p.fn } },
      { scope: ['entity.name.type', 'entity.name.class', 'support.class', 'support.type', 'entity.other.inherited-class'], settings: { foreground: p.type } },
      { scope: ['variable', 'meta.definition.variable'], settings: { foreground: p.fg } },
      { scope: ['variable.parameter'], settings: { foreground: p.param } },
      { scope: ['variable.other.property', 'meta.object-literal.key', 'support.variable.property'], settings: { foreground: p.prop } },
      { scope: ['variable.language', 'variable.language.this'], settings: { foreground: p.self, fontStyle: 'italic' } },
      { scope: ['entity.name.tag'], settings: { foreground: p.fn } },
      { scope: ['entity.other.attribute-name'], settings: { foreground: p.type, fontStyle: 'italic' } },
      { scope: ['punctuation.definition.tag'], settings: { foreground: p.comment } },
      { scope: ['support.type.property-name.json'], settings: { foreground: p.fn } },
      { scope: ['markup.heading', 'entity.name.section'], settings: { foreground: p.accent, fontStyle: 'bold' } },
      { scope: ['markup.bold'], settings: { fontStyle: 'bold', foreground: p.accent2 } },
      { scope: ['markup.italic'], settings: { fontStyle: 'italic' } },
      { scope: ['markup.inline.raw', 'markup.fenced_code'], settings: { foreground: p.string } },
      { scope: ['markup.underline.link'], settings: { foreground: p.blue } },
      { scope: ['markup.inserted'], settings: { foreground: p.green } },
      { scope: ['markup.deleted'], settings: { foreground: p.red } },
      { scope: ['invalid'], settings: { foreground: p.red } },
    ],
    semanticHighlighting: true,
  };
}

mkdirSync('themes', { recursive: true });
for (const [id, p] of Object.entries(PALETTES)) {
  writeFileSync(`themes/agent36-${id}-color-theme.json`, JSON.stringify(theme(p), null, 2) + '\n');
}
console.log(`generated ${Object.keys(PALETTES).length} themes`);
