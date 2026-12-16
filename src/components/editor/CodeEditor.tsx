import { useEffect, useMemo, useState } from 'react';
import Editor from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { fontsReady } from '../../lib/monaco/setup';
import { editorOptions } from '../../lib/monaco/options';
import {
  applySettingsToModels,
  attachEditor,
  disposeModel,
  ensureModel,
  getModelEntry,
  modelEntries,
} from '../../lib/monaco/models';
import { useEditorStore, type EditorDocument } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';

const idsKey = (documents: EditorDocument[]) => documents.map((doc) => doc.id).join('\n');

/**
 * One Monaco editor for every open file. Each file has its own model (text, undo history,
 * markers) plus a saved view state (cursor, selections, scroll, folding), swapped in when its
 * tab activates. Models are created lazily when this chunk loads and disposed when tabs close.
 */
export function CodeEditor({
  documents,
  activeDocumentId,
  shown,
}: {
  documents: EditorDocument[];
  activeDocumentId: string | null;
  shown: boolean;
}) {
  const settings = useSettingsStore((state) => state.editor);
  const [instance, setInstance] = useState<editor.IStandaloneCodeEditor | null>(null);
  const [position, setPosition] = useState({ line: 1, column: 1, selected: 0 });
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const key = idsKey(documents);
  const options = useMemo(() => editorOptions(settings), [settings]);

  useEffect(() => {
    let cancelled = false;
    void fontsReady.then(() => !cancelled && setFontsLoaded(true));
    return () => {
      cancelled = true;
    };
  }, []);

  // Create models for new tabs and dispose models of closed tabs.
  useEffect(() => {
    const open = new Set(key ? key.split('\n') : []);
    for (const entry of [...modelEntries()]) if (!open.has(entry.id)) disposeModel(entry.id);
    const editorSettings = useSettingsStore.getState().editor;
    for (const doc of useEditorStore.getState().documents) {
      if (open.has(doc.id)) ensureModel(doc, editorSettings);
    }
  }, [key]);

  // Unmounting releases every model; their text goes back to the store first.
  useEffect(
    () => () => {
      for (const entry of [...modelEntries()]) disposeModel(entry.id);
    },
    []
  );

  useEffect(() => applySettingsToModels(settings), [settings]);

  // Swap the active model in, keeping each file's own view state.
  useEffect(() => {
    if (!instance) return;
    const entry = activeDocumentId ? getModelEntry(activeDocumentId) : undefined;
    const current = instance.getModel();
    if (entry && current === entry.model) return;
    if (current) {
      const previous = [...modelEntries()].find((item) => item.model === current);
      if (previous) previous.viewState = instance.saveViewState();
    }
    instance.setModel(entry?.model ?? null);
    if (!entry) return;
    const doc = useEditorStore.getState().documents.find((item) => item.id === activeDocumentId);
    instance.updateOptions({ ariaLabel: doc ? `Edit ${doc.path}` : 'Editor' });
    if (entry.viewState) instance.restoreViewState(entry.viewState);
    if (entry.revealEndOnActivate) {
      entry.revealEndOnActivate = false;
      const line = entry.model.getLineCount();
      instance.setPosition({ lineNumber: line, column: entry.model.getLineMaxColumn(line) });
      instance.revealLine(line);
    }
    const cursor = instance.getPosition();
    setPosition({ line: cursor?.lineNumber ?? 1, column: cursor?.column ?? 1, selected: 0 });
  }, [instance, activeDocumentId, key]);

  useEffect(() => {
    if (!instance) return;
    const subscription = instance.onDidChangeCursorSelection((event) => {
      const model = instance.getModel();
      const selected = model ? model.getValueLengthInRange(event.selection) : 0;
      setPosition({ line: event.selection.positionLineNumber, column: event.selection.positionColumn, selected });
    });
    return () => subscription.dispose();
  }, [instance]);

  useEffect(() => {
    if (shown && instance && activeDocumentId) {
      instance.layout();
      instance.focus();
    }
  }, [shown, instance, activeDocumentId]);

  useEffect(
    () => () => {
      attachEditor(null);
    },
    []
  );

  const active = documents.find((doc) => doc.id === activeDocumentId);
  const activeEntry = active ? getModelEntry(active.id) : undefined;
  const language = activeEntry?.language.label;
  const indentation = activeEntry?.model.getOptions();

  return (
    <div className={shown && active ? 'flex-1 min-h-0 flex flex-col' : 'hidden'} aria-hidden={!shown || !active}>
      <div className="flex-1 min-h-0 overflow-hidden select-text" data-testid="monaco-host">
        {fontsLoaded && (
          <Editor
            theme={settings.theme}
            options={options}
            keepCurrentModel
            saveViewState={false}
            loading={<div className="p-4 text-xs text-orca-muted">Loading editor…</div>}
            onMount={(mounted) => {
              const placeholder = mounted.getModel();
              mounted.setModel(null);
              placeholder?.dispose();
              attachEditor(mounted);
              setInstance(mounted);
            }}
          />
        )}
      </div>
      {active && (
        <div className="h-6 border-t border-orca-border px-3 flex items-center justify-end gap-4 text-[10px] text-orca-muted shrink-0">
          <span className="tabular-nums">
            Ln {position.line}, Col {position.column}
            {position.selected > 0 ? ` (${position.selected} selected)` : ''}
          </span>
          {indentation && (
            <span>
              {indentation.insertSpaces ? `Spaces: ${indentation.tabSize}` : `Tab Size: ${indentation.tabSize}`}
            </span>
          )}
          <span>UTF-8{active.has_bom ? ' BOM' : ''}</span>
          <span>{active.line_ending}</span>
          <span>{language ?? 'Plain Text'}</span>
        </div>
      )}
    </div>
  );
}
