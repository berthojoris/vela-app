import { create } from 'zustand';
import { errorMessage } from '../lib/errors';
import { tauriIpc } from '../lib/tauriIpc';

export interface Notice {
  id: number;
  message: string;
  kind: 'error' | 'success' | 'warning';
  title?: string;
  detail?: string;
  meta?: string;
}

let sequence = 0;
// Toasts auto-dismiss; errors stay until closed because they may need a fix.
const TOAST_MS = 6000;

export const useNoticeStore = create<{
  notices: Notice[];
  report: (context: string, error: unknown) => void;
  warn: (message: string) => void;
  notify: (notice: Omit<Notice, 'id' | 'kind' | 'message'>) => void;
  dismiss: (id: number) => void;
}>((set) => ({
  notices: [],
  report: (context, error) => {
    const message = `${context}: ${errorMessage(error)}`;
    console.error(context, error);
    // Diagnostic failures stay in the console, not another notification loop.
    if (!useNoticeStore.getState().notices.some((notice) => notice.message === message)) {
      void tauriIpc.reportError?.(message).catch((error) => console.error('Unable to write diagnostic log', error));
    }
    set((state) =>
      state.notices.some((notice) => notice.message === message && notice.kind === 'error')
        ? state
        : { notices: [...state.notices.slice(-3), { id: ++sequence, message, kind: 'error' }] }
    );
  },
  warn: (message) => {
    set((state) =>
      state.notices.some((notice) => notice.message === message && notice.kind === 'warning')
        ? state
        : { notices: [...state.notices.slice(-3), { id: ++sequence, message, kind: 'warning' }] }
    );
  },
  notify: ({ title, detail, meta }) => {
    const id = ++sequence;
    set((state) => ({
      notices: [...state.notices.slice(-3), { id, message: title ?? '', kind: 'success', title, detail, meta }],
    }));
    setTimeout(() => useNoticeStore.getState().dismiss(id), TOAST_MS);
  },
  dismiss: (id) => set((state) => ({ notices: state.notices.filter((notice) => notice.id !== id) })),
}));
