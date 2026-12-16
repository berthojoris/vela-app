import { beforeEach, expect, it } from 'vitest';
import { DEFAULT_EDITOR_SETTINGS, sanitizeEditorSettings, useSettingsStore } from './useSettingsStore';

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.setState(useSettingsStore.getInitialState());
});

it('defaults to the Material icon theme and Vela Dark editor theme', () => {
  expect(useSettingsStore.getState().iconTheme).toBe('material');
  expect(useSettingsStore.getState().editor.theme).toBe('vela-dark');
  expect(useSettingsStore.getState().reviewDiffView).toBe('split');
});

it('rejects invalid persisted settings', () => {
  expect(
    sanitizeEditorSettings({ fontSize: 200, theme: 'nope', tabSize: 3, wordWrap: 'maybe', minimap: 'yes' })
  ).toEqual({ ...DEFAULT_EDITOR_SETTINGS, fontSize: 24 });
});

it('persists icon theme and editor changes', () => {
  useSettingsStore.getState().setIconTheme('vscode-icons');
  useSettingsStore.getState().updateEditor({ fontSize: 15, minimap: false });
  const saved = JSON.parse(localStorage.getItem('vela-settings')!);
  expect(saved.state.iconTheme).toBe('vscode-icons');
  expect(saved.state.editor).toMatchObject({ fontSize: 15, minimap: false });
});
