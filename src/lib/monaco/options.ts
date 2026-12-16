import type { editor } from 'monaco-editor';
import { EDITOR_FONT_FAMILY } from './fonts';
import type { EditorSettings } from '../../stores/useSettingsStore';

export function editorOptions(settings: EditorSettings): editor.IStandaloneEditorConstructionOptions {
  return {
    fontFamily: EDITOR_FONT_FAMILY,
    fontSize: settings.fontSize,
    fontLigatures: settings.fontLigatures,
    lineHeight: Math.round(settings.fontSize * 1.6),
    minimap: { enabled: settings.minimap, renderCharacters: false },
    wordWrap: settings.wordWrap,
    lineNumbers: settings.lineNumbers,
    renderWhitespace: settings.renderWhitespace,
    bracketPairColorization: { enabled: settings.bracketPairColorization },
    guides: { bracketPairs: settings.bracketPairColorization ? 'active' : false, indentation: true },
    stickyScroll: { enabled: settings.stickyScroll },
    tabSize: settings.tabSize,
    insertSpaces: settings.insertSpaces,
    detectIndentation: true,
    automaticLayout: true,
    folding: true,
    showFoldingControls: 'mouseover',
    smoothScrolling: true,
    cursorBlinking: 'smooth',
    cursorSmoothCaretAnimation: 'on',
    scrollBeyondLastLine: false,
    fixedOverflowWidgets: true,
    padding: { top: 8, bottom: 8 },
    multiCursorModifier: 'alt',
    find: { addExtraSpaceOnTop: false, seedSearchStringFromSelection: 'selection' },
    unicodeHighlight: { ambiguousCharacters: false },
    // Monaco's experimental EditContext input stalls for minutes on large text insertions in
    // WebView2/Edge; the textarea input path handles them in one event.
    editContext: false,
  };
}
