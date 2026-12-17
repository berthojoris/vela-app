import type { editor } from 'monaco-editor';

export type EditorThemeId = 'vela-dark' | 'vela-light' | 'one-dark' | 'vs-dark' | 'vs' | 'hc-black';

export interface EditorThemeDefinition {
  id: EditorThemeId;
  label: string;
  kind: 'dark' | 'light' | 'high-contrast';
  /** Custom theme data; built-in Monaco themes have none. */
  data?: editor.IStandaloneThemeData;
  /** Palette used by the settings preview; mirrors Monaco's resolved colors for this theme. */
  preview: EditorThemePreview;
}

export interface EditorThemePreview {
  background: string;
  foreground: string;
  lineHighlight: string;
  lineNumber: string;
  comment: string;
  keyword: string;
  string: string;
  number: string;
  type: string;
  identifier: string;
  punctuation: string;
}

export const DEFAULT_EDITOR_THEME: EditorThemeId = 'vela-dark';

const velaDark: editor.IStandaloneThemeData = {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'c084fc' },
    { token: 'string', foreground: '86efac' },
    { token: 'number', foreground: 'fbbf24' },
    { token: 'type', foreground: '67e8f9' },
    { token: 'delimiter', foreground: 'a1a1aa' },
    { token: 'log.error', foreground: 'f43f5e', fontStyle: 'bold' },
    { token: 'log.warning', foreground: 'f59e0b' },
    { token: 'log.info', foreground: '60a5fa' },
    { token: 'log.debug', foreground: '8c8c9a' },
    { token: 'log.date', foreground: '10b981' },
  ],
  colors: {
    'editor.background': '#09090b',
    'editor.foreground': '#f4f4f6',
    'editorLineNumber.foreground': '#52525b',
    'editorLineNumber.activeForeground': '#a1a1aa',
    'editor.lineHighlightBackground': '#18181d',
    'editor.selectionBackground': '#1e3a5f',
    'editor.inactiveSelectionBackground': '#1e3a5f80',
    'editorCursor.foreground': '#3b82f6',
    'editorIndentGuide.background1': '#27272f',
    'editorWhitespace.foreground': '#353540',
    'editorWidget.background': '#141418',
    'editorWidget.border': '#27272f',
    'editorGutter.background': '#09090b',
    'minimap.background': '#0c0c0f',
    'scrollbarSlider.background': '#27272f99',
    'scrollbarSlider.hoverBackground': '#3b82f699',
    'diffEditor.insertedTextBackground': '#10b98126',
    'diffEditor.removedTextBackground': '#f43f5e26',
    'diffEditor.insertedLineBackground': '#10b98114',
    'diffEditor.removedLineBackground': '#f43f5e14',
  },
};

const velaLight: editor.IStandaloneThemeData = {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6b7280', fontStyle: 'italic' },
    { token: 'keyword', foreground: '7c3aed' },
    { token: 'string', foreground: '047857' },
    { token: 'number', foreground: 'b45309' },
    { token: 'type', foreground: '0e7490' },
    { token: 'log.error', foreground: 'be123c', fontStyle: 'bold' },
    { token: 'log.warning', foreground: 'b45309' },
    { token: 'log.info', foreground: '1d4ed8' },
    { token: 'log.debug', foreground: '6b7280' },
    { token: 'log.date', foreground: '047857' },
  ],
  colors: {
    'editor.background': '#fafafa',
    'editor.foreground': '#18181b',
    'editor.lineHighlightBackground': '#f0f0f3',
    'editorLineNumber.foreground': '#a1a1aa',
    'editorLineNumber.activeForeground': '#3f3f46',
    'editor.selectionBackground': '#bfdbfe',
    'editorCursor.foreground': '#2563eb',
  },
};

const oneDark: editor.IStandaloneThemeData = {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '7f848e', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'c678dd' },
    { token: 'string', foreground: '98c379' },
    { token: 'number', foreground: 'd19a66' },
    { token: 'type', foreground: 'e5c07b' },
    { token: 'identifier', foreground: 'e06c75' },
    { token: 'delimiter', foreground: 'abb2bf' },
    { token: 'log.error', foreground: 'e06c75', fontStyle: 'bold' },
    { token: 'log.warning', foreground: 'e5c07b' },
    { token: 'log.info', foreground: '61afef' },
    { token: 'log.debug', foreground: '7f848e' },
    { token: 'log.date', foreground: '98c379' },
  ],
  colors: {
    'editor.background': '#282c34',
    'editor.foreground': '#abb2bf',
    'editor.lineHighlightBackground': '#2c313c',
    'editorLineNumber.foreground': '#495162',
    'editorLineNumber.activeForeground': '#abb2bf',
    'editor.selectionBackground': '#3e4451',
    'editorCursor.foreground': '#528bff',
  },
};

const velaDarkPreview: EditorThemePreview = {
  background: '#09090b',
  foreground: '#f4f4f6',
  lineHighlight: '#18181d',
  lineNumber: '#52525b',
  comment: '#6b7280',
  keyword: '#c084fc',
  string: '#86efac',
  number: '#fbbf24',
  type: '#67e8f9',
  identifier: '#f4f4f6',
  punctuation: '#a1a1aa',
};

const oneDarkPreview: EditorThemePreview = {
  background: '#282c34',
  foreground: '#abb2bf',
  lineHighlight: '#2c313c',
  lineNumber: '#495162',
  comment: '#7f848e',
  keyword: '#c678dd',
  string: '#98c379',
  number: '#d19a66',
  type: '#e5c07b',
  identifier: '#e06c75',
  punctuation: '#abb2bf',
};

const velaLightPreview: EditorThemePreview = {
  background: '#fafafa',
  foreground: '#18181b',
  lineHighlight: '#f0f0f3',
  lineNumber: '#a1a1aa',
  comment: '#6b7280',
  keyword: '#7c3aed',
  string: '#047857',
  number: '#b45309',
  type: '#0e7490',
  identifier: '#18181b',
  punctuation: '#71717a',
};

const vsDarkPreview: EditorThemePreview = {
  background: '#1e1e1e',
  foreground: '#d4d4d4',
  lineHighlight: '#2a2d2e',
  lineNumber: '#858585',
  comment: '#6a9955',
  keyword: '#569cd6',
  string: '#ce9178',
  number: '#b5cea8',
  type: '#4ec9b0',
  identifier: '#9cdcfe',
  punctuation: '#d4d4d4',
};

const vsLightPreview: EditorThemePreview = {
  background: '#ffffff',
  foreground: '#000000',
  lineHighlight: '#f5f5f5',
  lineNumber: '#237893',
  comment: '#008000',
  keyword: '#0000ff',
  string: '#a31515',
  number: '#098658',
  type: '#267f99',
  identifier: '#001080',
  punctuation: '#000000',
};

const highContrastPreview: EditorThemePreview = {
  background: '#000000',
  foreground: '#ffffff',
  lineHighlight: '#212121',
  lineNumber: '#6fc3df',
  comment: '#7ca668',
  keyword: '#569cd6',
  string: '#ce9178',
  number: '#b5cea8',
  type: '#4ec9b0',
  identifier: '#ffffff',
  punctuation: '#ffffff',
};

export const EDITOR_THEMES: EditorThemeDefinition[] = [
  { id: 'vela-dark', label: 'Vela Dark', kind: 'dark', data: velaDark, preview: velaDarkPreview },
  { id: 'one-dark', label: 'One Dark', kind: 'dark', data: oneDark, preview: oneDarkPreview },
  { id: 'vs-dark', label: 'Dark Modern (VS Code)', kind: 'dark', preview: vsDarkPreview },
  { id: 'vela-light', label: 'Vela Light', kind: 'light', data: velaLight, preview: velaLightPreview },
  { id: 'vs', label: 'Light (VS Code)', kind: 'light', preview: vsLightPreview },
  { id: 'hc-black', label: 'High Contrast Dark', kind: 'high-contrast', preview: highContrastPreview },
];

export const isEditorThemeId = (value: unknown): value is EditorThemeId =>
  EDITOR_THEMES.some((theme) => theme.id === value);
