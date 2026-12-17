import { useEffect, useRef } from 'react';
import { DiffEditor, type DiffEditorProps, type MonacoDiffEditor } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';

type DiffModels = { original: editor.ITextModel | null; modified: editor.ITextModel | null };

/**
 * @monaco-editor/react disposes diff models before disposing the diff editor widget, which makes
 * Monaco report "TextModel got disposed before DiffEditorWidget model got reset". This wrapper
 * keeps ownership of the models, detaches the widget first, and only then disposes the models it
 * owns (leaving shared models protected by keepCurrentOriginalModel/keepCurrentModifiedModel).
 */
export function ManagedDiffEditor({
  keepCurrentOriginalModel = false,
  keepCurrentModifiedModel = false,
  onMount,
  originalModelPath,
  modifiedModelPath,
  ...props
}: DiffEditorProps) {
  const editorRef = useRef<MonacoDiffEditor | null>(null);
  const modelsRef = useRef<DiffModels>({ original: null, modified: null });
  const keepRef = useRef({ original: keepCurrentOriginalModel, modified: keepCurrentModifiedModel });
  keepRef.current = { original: keepCurrentOriginalModel, modified: keepCurrentModifiedModel };

  useEffect(() => {
    const view = editorRef.current;
    if (!view) return;
    const current = view.getModel();
    if (!current) return;
    const previous = modelsRef.current;
    if (current.original === previous.original && current.modified === previous.modified) return;
    modelsRef.current = { original: current.original, modified: current.modified };
    if (!keepRef.current.original) previous.original?.dispose();
    if (!keepRef.current.modified) previous.modified?.dispose();
  }, [originalModelPath, modifiedModelPath]);

  useEffect(
    () => () => {
      const view = editorRef.current;
      const models = modelsRef.current;
      editorRef.current = null;
      modelsRef.current = { original: null, modified: null };
      if (view) {
        try {
          view.setModel(null);
        } catch {
          // The library already disposed the widget in its own cleanup.
        }
      }
      if (!keepRef.current.original) models.original?.dispose();
      if (!keepRef.current.modified) models.modified?.dispose();
    },
    []
  );

  return (
    <DiffEditor
      {...props}
      originalModelPath={originalModelPath}
      modifiedModelPath={modifiedModelPath}
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      onMount={(view, monaco) => {
        editorRef.current = view;
        const model = view.getModel();
        modelsRef.current = { original: model?.original ?? null, modified: model?.modified ?? null };
        onMount?.(view, monaco);
      }}
    />
  );
}
