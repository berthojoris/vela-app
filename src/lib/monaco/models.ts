import type { editor, IDisposable } from 'monaco-editor';
import { monaco } from './setup';
import { detectLanguage, type DetectedLanguage } from '../languageDetection';
import { notifyEditorContentChanged, useEditorStore, type EditorDocument } from '../../stores/useEditorStore';
import { useNoticeStore } from '../../stores/useNoticeStore';
import { useSettingsStore, type EditorSettings } from '../../stores/useSettingsStore';

/** Same text buffer bound as the backend's 2 MiB file limit. */
export const MAX_EDITOR_CHARS = 2 * 1024 * 1024;

export interface ModelEntry {
  id: string;
  model: editor.ITextModel;
  language: DetectedLanguage;
  /** Alternative version id of the last saved (or loaded) text; equal means "not dirty". */
  savedVersion: number;
  /** Disk text as of the last save or load, kept for recovery drafts and comparisons. */
  savedContent: string;
  viewState: editor.ICodeEditorViewState | null;
  /** Set when a hidden model reloaded while its cursor sat on the last line. */
  revealEndOnActivate: boolean;
  dispose: () => void;
}

const entries = new Map<string, ModelEntry>();
let activeEditor: editor.IStandaloneCodeEditor | null = null;

export const getModelEntry = (id: string) => entries.get(id);
export const modelEntries = () => entries.values();
export const attachEditor = (instance: editor.IStandaloneCodeEditor | null) => {
  activeEditor = instance;
};

const isDirtyEntry = (entry: ModelEntry) => entry.model.getAlternativeVersionId() !== entry.savedVersion;
const textOf = (model: editor.ITextModel) => model.getValue(monaco.editor.EndOfLinePreference.LF);

export function modelUri(doc: Pick<EditorDocument, 'root' | 'path'>) {
  const root = doc.root.replace(/\\/g, '/').replace(/\/+$/, '');
  return monaco.Uri.file(`${root}/${doc.path}`);
}

function applyIndentation(model: editor.ITextModel, settings: EditorSettings) {
  model.detectIndentation(settings.insertSpaces, settings.tabSize);
}

/**
 * Creates the model for an open document and registers it with the editor store. Each document
 * keeps its own model (text, undo history, markers) and view state until its tab closes, and
 * models are keyed by root + path so worktrees never share editor state.
 */
export function ensureModel(doc: EditorDocument, settings: EditorSettings): ModelEntry {
  const existing = entries.get(doc.id);
  if (existing) return existing;
  const uri = modelUri(doc);
  monaco.editor.getModel(uri)?.dispose();
  const language = detectLanguage(doc.path, monaco.languages.getLanguages());
  const dirty = doc.dirty ?? doc.content !== doc.savedContent;
  const model = monaco.editor.createModel(dirty ? doc.savedContent : doc.content, language.id, uri);
  model.setEOL(monaco.editor.EndOfLineSequence.LF);
  applyIndentation(model, settings);
  const entry: ModelEntry = {
    id: doc.id,
    model,
    language,
    savedVersion: model.getAlternativeVersionId(),
    savedContent: dirty ? doc.savedContent : doc.content,
    viewState: null,
    revealEndOnActivate: false,
    dispose: () => {},
  };
  if (dirty) {
    // Restored drafts sit one undo step above the saved text, so undo can return to it.
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: doc.content }], () => null);
    model.pushStackElement();
  }
  let suppress = false;
  let reverting = false;
  const subscriptions: IDisposable[] = [
    model.onDidChangeContent(() => {
      if (suppress) return;
      if (model.getValueLength() > MAX_EDITOR_CHARS && !reverting) {
        reverting = true;
        queueMicrotask(() => {
          void Promise.resolve(model.undo()).finally(() => (reverting = false));
        });
        useNoticeStore
          .getState()
          .report(
            'Editor limit',
            'This edit exceeds the text buffer limit. Reduce the paste size so the file and its recovery draft stay within the supported limit.'
          );
        return;
      }
      useEditorStore.getState().setDirty(entry.id, isDirtyEntry(entry));
      notifyEditorContentChanged();
    }),
  ];
  const unregister = useEditorStore.getState().registerEditor(doc.id, {
    readRecoverySnapshot: () => ({ content: textOf(model), savedContent: entry.savedContent }),
    readSnapshot: () => {
      const content = textOf(model);
      const version = model.getAlternativeVersionId();
      return {
        content,
        commitSave: () => {
          entry.savedVersion = version;
          entry.savedContent = content;
          return model.getAlternativeVersionId() !== version;
        },
      };
    },
    markDiverged: (diskContent) => {
      entry.savedContent = diskContent;
      // No undo state can match the disk text any more, so the draft stays dirty until saved.
      entry.savedVersion = -1;
      useEditorStore.getState().setDirty(entry.id, true);
    },
    replaceContent: (content) => {
      suppress = true;
      try {
        replaceWithDiskText(entry, content);
      } finally {
        suppress = false;
      }
      useEditorStore.getState().setDirty(entry.id, false);
      notifyEditorContentChanged();
    },
  });
  entry.dispose = () => {
    unregister();
    subscriptions.forEach((subscription) => subscription.dispose());
    model.dispose();
  };
  entries.set(doc.id, entry);
  if (dirty) useEditorStore.getState().setDirty(doc.id, isDirtyEntry(entry));
  return entry;
}

/** Writes the recovery snapshot back to the store, then frees the model. */
export function disposeModel(id: string) {
  const entry = entries.get(id);
  if (!entry) return;
  entries.delete(id);
  entry.dispose();
}

export function applySettingsToModels(settings: EditorSettings) {
  for (const entry of entries.values()) applyIndentation(entry.model, settings);
}

const followTail = () => useSettingsStore.getState().editor.followTail;

/**
 * Replaces the model text with the disk version as one undoable edit. Appends (log files)
 * only insert the new tail, so cursor, selection, folding, and scroll stay where they were.
 * When the cursor was on the last line, the view follows the new end of the file.
 */
function replaceWithDiskText(entry: ModelEntry, content: string) {
  const { model } = entry;
  const editor = activeEditor?.getModel() === model ? activeEditor : null;
  const lastLine = model.getLineCount();
  const cursorLine = editor ? editor.getPosition()?.lineNumber : entry.viewState?.cursorState[0]?.position.lineNumber;
  const atEnd = cursorLine === undefined || cursorLine >= lastLine;
  const current = textOf(model);
  if (current !== content) {
    const append = content.startsWith(current);
    const viewState = editor && !append ? editor.saveViewState() : null;
    const end = model.getFullModelRange().getEndPosition();
    model.pushStackElement();
    model.pushEditOperations(
      [],
      [
        append
          ? {
              range: new monaco.Range(end.lineNumber, end.column, end.lineNumber, end.column),
              text: content.slice(current.length),
            }
          : { range: model.getFullModelRange(), text: content },
      ],
      () => null
    );
    model.pushStackElement();
    if (viewState) editor!.restoreViewState(viewState);
    if (atEnd && followTail()) {
      const line = model.getLineCount();
      if (editor) {
        editor.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
        editor.revealLine(line);
      } else {
        entry.revealEndOnActivate = true;
      }
    }
  }
  entry.savedVersion = model.getAlternativeVersionId();
  entry.savedContent = content;
}
