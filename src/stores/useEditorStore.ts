import { create } from 'zustand';
import { tauriIpc } from '../lib/tauriIpc';
import { errorMessage } from '../lib/errors';
import { useNoticeStore } from './useNoticeStore';
import { useWorktreeStore } from './useWorktreeStore';
import { useSettingsStore } from './useSettingsStore';
import type { FileChangeEvent, TextFile } from '../types';

/** On-disk state that differs from what the editor shows and needs the user's decision. */
export type DiskChange = 'modified' | 'deleted';

export interface EditorDocument extends TextFile {
  id: string;
  root: string;
  path: string;
  savedContent: string;
  dirty?: boolean;
  saving: boolean;
  error: string | null;
  diskChange?: DiskChange | null;
  /** Why the changed disk version could not be read, if it could not. */
  diskError?: string | null;
}

export interface EditorSnapshotHandle {
  readRecoverySnapshot?: () => { content: string; savedContent: string };
  readSnapshot: () => {
    content: string;
    /** Marks the snapshot as saved in the live editor and returns whether newer edits exist. */
    commitSave: () => boolean;
  };
  /** Replaces the live text with the disk version as one undoable edit and marks it saved. */
  replaceContent?: (content: string) => void;
  /** Keeps the live text but records that the disk now holds `diskContent`. */
  markDiverged?: (diskContent: string) => void;
}

export interface EditorState {
  documents: EditorDocument[];
  activeDocumentId: string | null;
  workspaceView: 'terminal' | 'editor';
  opening: string[];
  explorerRoot: string | null;
  sidebarMode: 'git' | 'files';
  setExplorerRoot: (root: string | null) => void;
  setSidebarMode: (mode: 'git' | 'files') => void;
  setWorkspaceView: (view: 'terminal' | 'editor') => void;
  activate: (id: string) => void;
  openFile: (root: string, path: string) => Promise<void>;
  updateContent: (id: string, content: string) => void;
  setDirty: (id: string, dirty: boolean) => void;
  registerEditor: (id: string, handle: EditorSnapshotHandle) => () => void;
  saveFile: (id: string) => Promise<boolean>;
  closeFile: (id: string, discard?: boolean) => boolean;
  /** Reacts to a watcher event: reloads clean files, flags files with unsaved edits. */
  handleDiskChange: (event: FileChangeEvent) => Promise<void>;
  /** Loads the disk version into the editor; the replaced text stays in undo history. */
  reloadFromDisk: (id: string) => Promise<boolean>;
  /** Keeps the editor text and lets the next save replace the changed disk version. */
  keepLocalVersion: (id: string) => Promise<boolean>;
  dismissDiskChange: (id: string) => void;
}

export const selectActiveEditorRoot = (
  state: Pick<EditorState, 'workspaceView' | 'documents' | 'activeDocumentId'>
): string | null =>
  state.workspaceView === 'editor'
    ? (state.documents.find((doc) => doc.id === state.activeDocumentId)?.root ?? null)
    : null;

export const fileKey = (root: string, path: string) =>
  `${root.replace(/\\/g, '/').replace(/\/+$/, '')}/${path}`.toLowerCase();
export const isDirty = (doc: EditorDocument) => doc.dirty ?? doc.content !== doc.savedContent;
const saves = new Map<string, Promise<boolean>>();
const editors = new Map<string, EditorSnapshotHandle>();
const contentListeners = new Set<() => void>();
export const notifyEditorContentChanged = () => contentListeners.forEach((listener) => listener());
export function subscribeEditorContent(listener: () => void): () => void {
  contentListeners.add(listener);
  return () => contentListeners.delete(listener);
}

export function captureEditorDocuments(): EditorDocument[] {
  return useEditorStore.getState().documents.map((doc) => {
    // Clean files are reopened from disk; only drafts need a text backup.
    const snapshot = isDirty(doc) ? (editors.get(doc.id)?.readRecoverySnapshot?.() ?? doc) : null;
    return {
      ...doc,
      content: snapshot?.content ?? '',
      savedContent: snapshot?.savedContent ?? '',
      saving: false,
      error: null,
      diskChange: null,
      diskError: null,
    };
  });
}
let openSequence = 0;
const diskChecks = new Map<string, number>();
const isConflictError = (message: string) => message.includes('changed on disk');

/** Applies a disk version to an open document whether or not a live editor holds it. */
function applyDiskVersion(id: string, disk: TextFile) {
  const handle = editors.get(id);
  handle?.replaceContent?.(disk.content);
  useEditorStore.setState((state) => ({
    documents: state.documents.map((doc) =>
      doc.id === id
        ? {
            ...doc,
            revision: disk.revision,
            line_ending: disk.line_ending,
            has_bom: disk.has_bom,
            ...(handle?.replaceContent ? {} : { content: disk.content, savedContent: disk.content }),
            dirty: false,
            error: null,
            diskChange: null,
            diskError: null,
          }
        : doc
    ),
  }));
}

const patchDocument = (id: string, patch: Partial<EditorDocument>) =>
  useEditorStore.setState((state) => ({
    documents: state.documents.map((doc) => (doc.id === id ? { ...doc, ...patch } : doc)),
  }));

export const useEditorStore = create<EditorState>((set, get) => ({
  documents: [],
  activeDocumentId: null,
  workspaceView: 'terminal',
  opening: [],
  explorerRoot: null,
  sidebarMode: 'git',
  setExplorerRoot: (explorerRoot) => set({ explorerRoot }),
  setSidebarMode: (sidebarMode) => set({ sidebarMode }),
  setWorkspaceView: (workspaceView) => {
    // An empty editor has nothing to show; stay on the terminal instead.
    if (workspaceView === 'editor' && get().documents.length === 0) return;
    ++openSequence;
    set({ workspaceView });
  },
  activate: (id) => {
    ++openSequence;
    if (get().documents.some((doc) => doc.id === id)) set({ activeDocumentId: id, workspaceView: 'editor' });
  },
  openFile: async (root, path) => {
    const id = fileKey(root, path);
    const existing = get().documents.find((doc) => doc.id === id);
    if (existing) {
      get().activate(id);
      return;
    }
    if (get().opening.includes(id)) return;
    if (get().documents.length + get().opening.length >= 20) {
      useNoticeStore
        .getState()
        .report('Editor tab limit', 'Close a file before opening another. Up to 20 files can stay open.');
      return;
    }
    const request = ++openSequence;
    set((state) => ({ opening: [...state.opening, id] }));
    try {
      const file = await tauriIpc.readTextFile(root, path);
      set((state) => ({
        documents: [
          ...state.documents,
          { ...file, id, root, path, savedContent: file.content, dirty: false, saving: false, error: null },
        ],
        ...(request === openSequence ? { activeDocumentId: id, workspaceView: 'editor' as const } : {}),
      }));
    } catch (error) {
      useNoticeStore.getState().report(`Unable to open ${path}`, error);
    } finally {
      set((state) => ({ opening: state.opening.filter((key) => key !== id) }));
    }
  },
  updateContent: (id, content) =>
    set((state) => ({
      documents: state.documents.map((doc) =>
        doc.id === id ? { ...doc, content, dirty: content !== doc.savedContent } : doc
      ),
    })),
  setDirty: (id, dirty) =>
    set((state) => {
      const doc = state.documents.find((item) => item.id === id);
      if (!doc || isDirty(doc) === dirty) return state;
      return {
        documents: state.documents.map((item) => (item.id === id ? { ...item, dirty } : item)),
      };
    }),
  registerEditor: (id, handle) => {
    editors.set(id, handle);
    // The live editor model owns the text while mounted; release duplicate store strings.
    set((state) => ({
      documents: state.documents.map((doc) =>
        doc.id === id ? { ...doc, content: '', savedContent: '', dirty: isDirty(doc) } : doc
      ),
    }));
    return () => {
      if (editors.get(id) !== handle) return;
      const snapshot = handle.readRecoverySnapshot?.();
      editors.delete(id);
      if (snapshot)
        set((state) => ({
          documents: state.documents.map((doc) => (doc.id === id ? { ...doc, ...snapshot } : doc)),
        }));
    };
  },
  saveFile: (id) => {
    const pending = saves.get(id);
    if (pending) return pending;
    const doc = get().documents.find((item) => item.id === id);
    if (!doc) return Promise.resolve(false);
    if (!isDirty(doc)) return Promise.resolve(true);
    const liveSnapshot = editors.get(id)?.readSnapshot();
    const contentToSave = liveSnapshot ? liveSnapshot.content : doc.content;
    set((state) => ({
      documents: state.documents.map((item) => (item.id === id ? { ...item, saving: true, error: null } : item)),
    }));
    const promise = (async () => {
      try {
        const saved = await tauriIpc.saveTextFile(doc.root, doc.path, contentToSave, doc.revision);
        const stillDirty = liveSnapshot ? liveSnapshot.commitSave() : undefined;
        set((state) => ({
          documents: state.documents.map((item) => {
            if (item.id !== id) return item;
            const hasLiveEditor = editors.has(id);
            const nextSavedContent = hasLiveEditor ? '' : contentToSave;
            const nextContent = hasLiveEditor ? '' : item.content;
            return {
              ...item,
              revision: saved.revision,
              line_ending: saved.line_ending,
              has_bom: saved.has_bom,
              content: nextContent,
              savedContent: nextSavedContent,
              dirty: stillDirty ?? nextContent !== nextSavedContent,
              saving: false,
              error: null,
            };
          }),
        }));
        void useWorktreeStore.getState().refreshWorktrees(true, true);
        return true;
      } catch (error) {
        const message = errorMessage(error);
        set((state) => ({
          documents: state.documents.map((item) =>
            item.id === id
              ? {
                  ...item,
                  saving: false,
                  error: message,
                  ...(isConflictError(message) ? { diskChange: 'modified' as const } : {}),
                }
              : item
          ),
        }));
        return false;
      } finally {
        saves.delete(id);
      }
    })();
    saves.set(id, promise);
    return promise;
  },
  closeFile: (id, discard = false) => {
    const doc = get().documents.find((item) => item.id === id);
    if (!doc || doc.saving || (isDirty(doc) && !discard)) return false;
    editors.delete(id);
    diskChecks.delete(id);
    set((state) => {
      const index = state.documents.findIndex((item) => item.id === id);
      const documents = state.documents.filter((item) => item.id !== id);
      return {
        documents,
        activeDocumentId:
          state.activeDocumentId === id
            ? (documents[Math.min(index, documents.length - 1)]?.id ?? null)
            : state.activeDocumentId,
        ...(documents.length === 0 ? { workspaceView: 'terminal' as const } : {}),
      };
    });
    return true;
  },
  handleDiskChange: async ({ root, path, exists }) => {
    const id = fileKey(root, path);
    if (!get().documents.some((doc) => doc.id === id)) return;
    const token = (diskChecks.get(id) ?? 0) + 1;
    diskChecks.set(id, token);
    // Our own save also fires the watcher; compare against the revision it produced.
    await saves.get(id)?.catch(() => {});
    const stale = () => diskChecks.get(id) !== token || !get().documents.some((doc) => doc.id === id);
    if (stale()) return;
    if (!exists) {
      patchDocument(id, { diskChange: 'deleted', diskError: null });
      return;
    }
    let disk: TextFile;
    try {
      disk = await tauriIpc.readTextFile(root, path);
    } catch (error) {
      if (!stale()) patchDocument(id, { diskChange: 'modified', diskError: errorMessage(error) });
      return;
    }
    if (stale()) return;
    const doc = get().documents.find((item) => item.id === id)!;
    if (disk.revision === doc.revision) {
      if (doc.diskChange) patchDocument(id, { diskChange: null, diskError: null });
      return;
    }
    if (!isDirty(doc) && !doc.saving && useSettingsStore.getState().editor.autoReload) {
      applyDiskVersion(id, disk);
    } else {
      patchDocument(id, { diskChange: 'modified', diskError: null });
    }
  },
  reloadFromDisk: async (id) => {
    const doc = get().documents.find((item) => item.id === id);
    if (!doc || doc.saving) return false;
    const token = (diskChecks.get(id) ?? 0) + 1;
    diskChecks.set(id, token);
    try {
      const disk = await tauriIpc.readTextFile(doc.root, doc.path);
      if (diskChecks.get(id) !== token || !get().documents.some((item) => item.id === id)) return false;
      applyDiskVersion(id, disk);
      return true;
    } catch (error) {
      patchDocument(id, { diskError: errorMessage(error) });
      return false;
    }
  },
  keepLocalVersion: async (id) => {
    const doc = get().documents.find((item) => item.id === id);
    if (!doc || doc.saving) return false;
    const token = (diskChecks.get(id) ?? 0) + 1;
    diskChecks.set(id, token);
    try {
      const disk = await tauriIpc.readTextFile(doc.root, doc.path);
      if (diskChecks.get(id) !== token || !get().documents.some((item) => item.id === id)) return false;
      const handle = editors.get(id);
      handle?.markDiverged?.(disk.content);
      patchDocument(id, {
        revision: disk.revision,
        line_ending: disk.line_ending,
        has_bom: disk.has_bom,
        ...(handle ? {} : { savedContent: disk.content }),
        dirty: true,
        error: null,
        diskChange: null,
        diskError: null,
      });
      return true;
    } catch (error) {
      patchDocument(id, { diskError: errorMessage(error) });
      return false;
    }
  },
  dismissDiskChange: (id) => patchDocument(id, { diskChange: null, diskError: null }),
}));
