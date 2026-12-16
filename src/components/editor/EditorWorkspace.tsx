import { useShallow } from 'zustand/react/shallow';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { FileCode2, Loader2 } from 'lucide-react';
import { isDirty, useEditorStore, type EditorDocument } from '../../stores/useEditorStore';
import { tauriIpc } from '../../lib/tauriIpc';
import { useNoticeStore } from '../../stores/useNoticeStore';
import { Codicon, FileIcon } from '../icons/FileIcons';
import { UnsavedDialog } from './UnsavedDialog';
const CodeEditor = lazy(() => import('./CodeEditor').then((module) => ({ default: module.CodeEditor })));
const DiskCompareDialog = lazy(() =>
  import('./DiskCompareDialog').then((module) => ({ default: module.DiskCompareDialog }))
);

/** Keeps the backend watcher pointed at the open files and routes its events to the store. */
function useExternalFileChanges() {
  useEffect(() => {
    let watchedKey: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      const key = useEditorStore
        .getState()
        .documents.map((doc) => doc.id)
        .join('\n');
      if (key === watchedKey) return;
      watchedKey = key;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const files = useEditorStore.getState().documents.map(({ root, path }) => ({ root, path }));
        tauriIpc.setWatchedFiles(files).catch((error) => {
          watchedKey = null;
          useNoticeStore.getState().report('Unable to watch open files for changes', error);
        });
      }, 150);
    };
    sync();
    const unsubscribe = useEditorStore.subscribe(sync);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void tauriIpc
      .onFileChanged((event) => void useEditorStore.getState().handleDiskChange(event))
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => useNoticeStore.getState().report('Unable to watch open files for changes', error));
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      unlisten?.();
      void tauriIpc.setWatchedFiles([]).catch(() => {});
    };
  }, []);
}

function DiskChangeBanner({ doc, onCompare }: { doc: EditorDocument; onCompare: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };
  const state = useEditorStore.getState();
  const button =
    'px-2 py-0.5 rounded border border-orca-amber/40 hover:bg-orca-amber/15 text-orca-text disabled:opacity-40 shrink-0';
  if (doc.diskChange === 'deleted') {
    return (
      <div
        role="alert"
        className="px-4 py-2 text-xs border-b border-orca-amber/30 bg-orca-amber/10 text-orca-amber flex items-center gap-3"
      >
        <Codicon name="warning" className="text-[14px]" />
        <span className="flex-1 min-w-0 break-words">
          This file was deleted on disk. Its text stays open here until you close the tab.
        </span>
        <button className={button} onClick={() => state.dismissDiskChange(doc.id)}>
          Dismiss
        </button>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className="px-4 py-2 text-xs border-b border-orca-amber/30 bg-orca-amber/10 text-orca-amber flex items-center gap-3 flex-wrap"
    >
      <Codicon name="warning" className="text-[14px]" />
      <span className="flex-1 min-w-48 break-words select-text">
        {isDirty(doc)
          ? 'This file changed on disk while you have unsaved edits. Nothing was overwritten.'
          : 'This file changed on disk.'}
        {doc.diskError ? ` The disk version cannot be loaded: ${doc.diskError}` : ''}
      </span>
      <button className={button} disabled={busy || doc.saving || !!doc.diskError} onClick={onCompare}>
        Compare
      </button>
      <button
        className={button}
        disabled={busy || doc.saving}
        title="Replace the editor text with the disk version. Undo (Ctrl+Z) brings your text back."
        onClick={() => void run(() => state.reloadFromDisk(doc.id))}
      >
        Reload from disk
      </button>
      <button
        className={button}
        disabled={busy || doc.saving || !!doc.diskError}
        title="Keep the editor text. Saving will replace the disk version."
        onClick={() => void run(() => state.keepLocalVersion(doc.id))}
      >
        Keep my edits
      </button>
    </div>
  );
}

export function EditorWorkspace() {
  const { documents, activeDocumentId, workspaceView, activate, saveFile, closeFile } = useEditorStore(
    useShallow((state) => ({
      documents: state.documents,
      activeDocumentId: state.activeDocumentId,
      workspaceView: state.workspaceView,
      activate: state.activate,
      saveFile: state.saveFile,
      closeFile: state.closeFile,
    }))
  );
  const [closeTarget, setCloseTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const busyRef = useRef(false);
  useExternalFileChanges();
  const active = documents.find((doc) => doc.id === activeDocumentId);
  const shown = workspaceView === 'editor';

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = useEditorStore.getState();
      const key = event.key.toLowerCase();
      if (state.workspaceView !== 'editor' || event.altKey) return;
      if (event.ctrlKey && !event.metaKey && key === 'tab') {
        if (state.documents.length < 2) return;
        event.preventDefault();
        event.stopPropagation();
        if (document.querySelector('[aria-modal="true"]')) return;
        const index = state.documents.findIndex((doc) => doc.id === state.activeDocumentId);
        const step = event.shiftKey ? -1 : 1;
        const next = (index < 0 ? 0 : index + step + state.documents.length) % state.documents.length;
        state.activate(state.documents[next].id);
        return;
      }
      if (event.ctrlKey && !event.metaKey && /^[1-9]$/.test(key)) {
        const target = state.documents[Number(key) - 1];
        if (!target) return;
        event.preventDefault();
        event.stopPropagation();
        if (document.querySelector('[aria-modal="true"]')) return;
        state.activate(target.id);
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || !['s', 'w'].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (document.querySelector('[aria-modal="true"]')) return;
      if (state.activeDocumentId) {
        if (key === 's') void state.saveFile(state.activeDocumentId);
        else if (!state.closeFile(state.activeDocumentId)) {
          setCloseTarget(state.activeDocumentId);
          setCloseError(null);
        }
      }
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (
        !('__TAURI_INTERNALS__' in window) &&
        useEditorStore.getState().documents.some((doc) => isDirty(doc) || doc.saving)
      ) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    const hasUnsaved = () => useEditorStore.getState().documents.some((doc) => isDirty(doc) || doc.saving);
    // The backend blocks window close while this flag is set and tells us to show the dialog.
    let reportedUnsaved: boolean | undefined;
    const syncUnsaved = () => {
      const unsaved = hasUnsaved();
      if (unsaved === reportedUnsaved) return;
      reportedUnsaved = unsaved;
      tauriIpc.setUnsavedEditorChanges(unsaved).catch((error) => {
        reportedUnsaved = undefined;
        useNoticeStore.getState().report('Unable to protect unsaved files on window close', error);
      });
    };
    const onCloseBlocked = () => {
      if (hasUnsaved()) {
        setCloseTarget('window');
        setCloseError(null);
      } else {
        // Files were saved after the backend blocked the close; nothing left to confirm.
        tauriIpc.closeWindow(true).catch((error) => useNoticeStore.getState().report('Unable to close window', error));
      }
    };
    syncUnsaved();
    const unsubscribe = useEditorStore.subscribe(syncUnsaved);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void tauriIpc
      .onCloseBlockedByUnsavedFiles(onCloseBlocked)
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => useNoticeStore.getState().report('Unable to protect unsaved files on window close', error));
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      disposed = true;
      unlisten?.();
      unsubscribe();
      // Without this component nobody can answer a blocked close, so release the guard.
      void tauriIpc.setUnsavedEditorChanges(false).catch(() => {});
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  const finishClose = async (discard: boolean) => {
    if (!closeTarget || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setCloseError(null);
    try {
      const state = useEditorStore.getState();
      const targets =
        closeTarget === 'window' ? state.documents : state.documents.filter((doc) => doc.id === closeTarget);
      if (targets.some((doc) => doc.saving)) {
        setCloseError('A file is still saving. Wait for it to finish, then try again.');
        return;
      }
      if (!discard) {
        for (const doc of targets) {
          if (!(await state.saveFile(doc.id))) {
            setCloseError(
              useEditorStore.getState().documents.find((item) => item.id === doc.id)?.error ||
                'Unable to save. Your edits are kept.'
            );
            return;
          }
        }
        const remaining = useEditorStore
          .getState()
          .documents.filter((doc) => closeTarget === 'window' || doc.id === closeTarget);
        if (remaining.some(isDirty)) {
          setCloseError('The text changed while saving. Save again to include the latest edits.');
          return;
        }
      }
      if (closeTarget === 'window') {
        if (discard) {
          // Explicit discard also removes the recovery draft before leaving.
          for (const doc of targets) if (isDirty(doc)) closeFile(doc.id, true);
        }
        await tauriIpc.closeWindow(true);
      } else {
        closeFile(closeTarget, discard);
      }
      setCloseTarget(null);
    } catch (error) {
      setCloseError(String(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <section aria-label="File editor" className={shown ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
        <div className="h-9 flex border-b border-orca-border bg-orca-darker shrink-0">
          <div role="tablist" aria-label="Open files" className="flex-1 min-w-0 flex overflow-x-auto overflow-y-hidden">
            {documents.map((doc) => (
              <div
                key={doc.id}
                className={`shrink-0 max-w-64 border-r border-orca-border flex items-center border-t ${doc.id === activeDocumentId ? 'border-t-orca-accent bg-orca-darkest' : 'border-t-transparent text-orca-muted hover:bg-orca-hover'}`}
              >
                <button
                  role="tab"
                  aria-selected={doc.id === activeDocumentId}
                  title={`${doc.root}/${doc.path}`}
                  onClick={() => activate(doc.id)}
                  className="min-w-0 h-full px-3 flex items-center gap-2 text-xs"
                >
                  <FileIcon name={doc.path.split('/').pop()!} className="w-3.5 h-3.5" />
                  <span className="truncate">{doc.path.split('/').pop()}</span>
                  {isDirty(doc) && (
                    <span aria-label="Unsaved changes" className="w-1.5 h-1.5 rounded-full bg-orca-text shrink-0" />
                  )}
                </button>
                <button
                  aria-label={`Close ${doc.path}`}
                  title={`Close ${doc.path}`}
                  disabled={doc.saving}
                  onClick={() => {
                    if (!closeFile(doc.id)) {
                      setCloseTarget(doc.id);
                      setCloseError(null);
                    }
                  }}
                  className="mr-1 p-1 rounded hover:bg-orca-hover text-orca-muted hover:text-white disabled:opacity-40"
                >
                  {doc.saving ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Codicon name="close" className="block text-[12px]" />
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
        {active ? (
          <>
            <div className="h-9 shrink-0 flex items-center gap-2 px-4 border-b border-orca-border text-[11px]">
              <span title={`${active.root}/${active.path}`} className="truncate text-orca-muted">
                {active.root.replace(/\\/g, '/').split('/').filter(Boolean).pop()} /{' '}
                <span className="text-orca-text">{active.path.split('/').join(' / ')}</span>
              </span>
              <span role="status" className={`ml-auto shrink-0 ${active.error ? 'text-orca-rose' : 'text-orca-muted'}`}>
                {active.saving ? 'Saving…' : active.error ? 'Not saved' : isDirty(active) ? 'Unsaved' : 'Saved'}
              </span>
              <button
                title="Save file (Ctrl+S)"
                aria-label="Save file"
                disabled={!isDirty(active) || active.saving}
                onClick={() => void saveFile(active.id)}
                className="p-1 rounded text-orca-muted hover:text-white hover:bg-orca-hover disabled:opacity-40"
              >
                <Codicon name="save" className="block text-[14px]" />
              </button>
            </div>
            {active.error && (
              <div
                role="alert"
                className="px-4 py-2 text-xs border-b border-orca-rose/30 bg-orca-rose/10 text-orca-rose select-text"
              >
                {active.error}
              </div>
            )}
            {active.diskChange && <DiskChangeBanner doc={active} onCompare={() => setCompareId(active.id)} />}
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-orca-muted text-xs">
            <FileCode2 className="w-9 h-9 text-orca-muted" />
            <p>Double-click a file in Explorer to start editing.</p>
          </div>
        )}
        <Suspense
          fallback={
            <div role="status" className="p-4 text-xs text-orca-muted">
              Loading editor…
            </div>
          }
        >
          {documents.length > 0 && (
            <CodeEditor documents={documents} activeDocumentId={activeDocumentId} shown={shown} />
          )}
        </Suspense>
      </section>
      {compareId && documents.some((doc) => doc.id === compareId) && (
        <Suspense fallback={null}>
          <DiskCompareDialog
            document={documents.find((doc) => doc.id === compareId)!}
            onClose={() => setCompareId(null)}
          />
        </Suspense>
      )}
      {closeTarget && (
        <UnsavedDialog
          name={
            closeTarget === 'window'
              ? 'your open files'
              : documents.find((doc) => doc.id === closeTarget)?.path || 'this file'
          }
          busy={busy || documents.some((doc) => (closeTarget === 'window' || doc.id === closeTarget) && doc.saving)}
          error={closeError}
          onCancel={() => setCloseTarget(null)}
          onDiscard={() => void finishClose(true)}
          onSave={() => void finishClose(false)}
        />
      )}
    </>
  );
}
