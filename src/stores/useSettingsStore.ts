import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_ICON_THEME, isIconThemeId } from '../lib/iconThemes/resolver';
import type { IconThemeId } from '../lib/iconThemes/types';
import { DEFAULT_EDITOR_THEME, isEditorThemeId, type EditorThemeId } from '../lib/monaco/themes';

export interface EditorSettings {
  theme: EditorThemeId;
  fontSize: number;
  fontLigatures: boolean;
  minimap: boolean;
  wordWrap: 'off' | 'on';
  tabSize: number;
  insertSpaces: boolean;
  lineNumbers: 'on' | 'relative' | 'off';
  renderWhitespace: 'none' | 'selection' | 'all';
  bracketPairColorization: boolean;
  stickyScroll: boolean;
  /** Reload files that have no unsaved edits when they change on disk. */
  autoReload: boolean;
  /** Keep the view pinned to the end of a reloaded file when the cursor was on its last line. */
  followTail: boolean;
}

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  theme: DEFAULT_EDITOR_THEME,
  fontSize: 13,
  fontLigatures: true,
  minimap: true,
  wordWrap: 'off',
  tabSize: 2,
  insertSpaces: true,
  lineNumbers: 'on',
  renderWhitespace: 'selection',
  bracketPairColorization: true,
  stickyScroll: false,
  autoReload: true,
  followTail: true,
};

export const FONT_SIZE_RANGE = { min: 10, max: 24 } as const;
export const TAB_SIZES = [2, 4, 8] as const;

export type ReviewDiffView = 'split' | 'inline' | 'patch';
export const REVIEW_DIFF_VIEWS: readonly ReviewDiffView[] = ['split', 'inline', 'patch'];

interface SettingsState {
  iconTheme: IconThemeId;
  editor: EditorSettings;
  /** How the Visual Diff & Review dialog shows a changed file. */
  reviewDiffView: ReviewDiffView;
  setIconTheme: (theme: IconThemeId) => void;
  setReviewDiffView: (view: ReviewDiffView) => void;
  updateEditor: (changes: Partial<EditorSettings>) => void;
  resetEditor: () => void;
}

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;
const bool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

/** Accepts persisted or partial input and returns only valid settings. */
export function sanitizeEditorSettings(input: unknown): EditorSettings {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const d = DEFAULT_EDITOR_SETTINGS;
  const fontSize = Number(value.fontSize);
  const tabSize = Number(value.tabSize);
  return {
    theme: isEditorThemeId(value.theme) ? value.theme : d.theme,
    fontSize: Number.isFinite(fontSize)
      ? Math.min(FONT_SIZE_RANGE.max, Math.max(FONT_SIZE_RANGE.min, Math.round(fontSize)))
      : d.fontSize,
    fontLigatures: bool(value.fontLigatures, d.fontLigatures),
    minimap: bool(value.minimap, d.minimap),
    wordWrap: oneOf(value.wordWrap, ['off', 'on'], d.wordWrap),
    tabSize: (TAB_SIZES as readonly number[]).includes(tabSize) ? tabSize : d.tabSize,
    insertSpaces: bool(value.insertSpaces, d.insertSpaces),
    lineNumbers: oneOf(value.lineNumbers, ['on', 'relative', 'off'], d.lineNumbers),
    renderWhitespace: oneOf(value.renderWhitespace, ['none', 'selection', 'all'], d.renderWhitespace),
    bracketPairColorization: bool(value.bracketPairColorization, d.bracketPairColorization),
    stickyScroll: bool(value.stickyScroll, d.stickyScroll),
    autoReload: bool(value.autoReload, d.autoReload),
    followTail: bool(value.followTail, d.followTail),
  };
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      iconTheme: DEFAULT_ICON_THEME,
      editor: DEFAULT_EDITOR_SETTINGS,
      reviewDiffView: 'split',
      setIconTheme: (iconTheme) => set({ iconTheme }),
      setReviewDiffView: (reviewDiffView) => set({ reviewDiffView }),
      updateEditor: (changes) => set((state) => ({ editor: sanitizeEditorSettings({ ...state.editor, ...changes }) })),
      resetEditor: () => set({ editor: DEFAULT_EDITOR_SETTINGS }),
    }),
    {
      name: 'vela-settings',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        iconTheme: state.iconTheme,
        editor: state.editor,
        reviewDiffView: state.reviewDiffView,
      }),
      merge: (persisted, current) => {
        const value = (persisted ?? {}) as Partial<SettingsState>;
        return {
          ...current,
          iconTheme: isIconThemeId(value.iconTheme) ? value.iconTheme : current.iconTheme,
          editor: sanitizeEditorSettings(value.editor),
          reviewDiffView: oneOf(value.reviewDiffView, REVIEW_DIFF_VIEWS, current.reviewDiffView),
        };
      },
    }
  )
);
