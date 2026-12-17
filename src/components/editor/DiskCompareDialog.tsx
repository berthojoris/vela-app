import { useEffect, useState } from 'react';
import { ManagedDiffEditor } from '../common/ManagedDiffEditor';
import '../../lib/monaco/setup';
import { getModelEntry } from '../../lib/monaco/models';
import { useDialog } from '../../lib/useDialog';
import { tauriIpc } from '../../lib/tauriIpc';
import { errorMessage } from '../../lib/errors';
import { useEditorStore, type EditorDocument } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { editorOptions } from '../../lib/monaco/options';

/**
 * Side-by-side comparison of the disk version (left, read-only) with the open editor text
 * (right, editable: it is the same model the tab edits).
 */
export function DiskCompareDialog({ document: doc, onClose }: { document: EditorDocument; onClose: () => void }) {
  const [disk, setDisk] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const settings = useSettingsStore((state) => state.editor);
  const ref = useDialog(true, onClose, busy);
  const entry = getModelEntry(doc.id);

  useEffect(() => {
    let cancelled = false;
    tauriIpc
      .readTextFile(doc.root, doc.path)
      .then((file) => !cancelled && setDisk(file.content))
      .catch((reason) => !cancelled && setError(errorMessage(reason)));
    return () => {
      cancelled = true;
    };
  }, [doc.root, doc.path]);

  const resolve = async (action: (id: string) => Promise<boolean>) => {
    setBusy(true);
    try {
      if (await action(doc.id)) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-6">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="disk-compare-title"
        aria-busy={busy}
        className="w-full max-w-6xl h-[80vh] bg-orca-darker border border-orca-border rounded-xl flex flex-col overflow-hidden text-xs"
      >
        <header className="h-11 px-4 border-b border-orca-border flex items-center gap-3 shrink-0">
          <h2 id="disk-compare-title" className="font-semibold text-sm text-white truncate">
            Compare {doc.path}
          </h2>
          <span className="ml-auto text-orca-muted shrink-0">Left: on disk · Right: your editor text</span>
        </header>
        <div className="flex-1 min-h-0">
          {error ? (
            <p role="alert" className="p-4 text-orca-rose select-text">
              {error}
            </p>
          ) : disk === null || !entry ? (
            <p role="status" className="p-4 text-orca-muted">
              Loading disk version…
            </p>
          ) : (
            <ManagedDiffEditor
              theme={settings.theme}
              original={disk}
              modified={undefined}
              language={entry.language.id}
              originalModelPath={`vela-disk:///${encodeURIComponent(doc.id)}`}
              modifiedModelPath={entry.model.uri.toString()}
              keepCurrentModifiedModel
              options={{
                ...editorOptions(settings),
                renderSideBySide: true,
                originalEditable: false,
                readOnly: false,
                minimap: { enabled: false },
              }}
            />
          )}
        </div>
        <footer className="p-3 border-t border-orca-border flex justify-end gap-2 shrink-0">
          <button
            disabled={busy}
            onClick={onClose}
            data-autofocus
            className="px-3 py-1.5 rounded border border-orca-border hover:bg-orca-hover disabled:opacity-40"
          >
            Close
          </button>
          <button
            disabled={busy || !!error}
            onClick={() => void resolve(useEditorStore.getState().reloadFromDisk)}
            className="px-3 py-1.5 rounded border border-orca-border hover:bg-orca-hover disabled:opacity-40"
          >
            Use disk version
          </button>
          <button
            disabled={busy || !!error}
            onClick={() => void resolve(useEditorStore.getState().keepLocalVersion)}
            className="px-3 py-1.5 rounded bg-orca-accent hover:bg-orca-accentHover text-white disabled:opacity-40"
          >
            Keep my edits
          </button>
        </footer>
      </div>
    </div>
  );
}
