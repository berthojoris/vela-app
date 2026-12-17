import { create } from 'zustand';
import { PushToRepoEntry, PushToRepoResult, PushToRepoStage } from '../types';
import { tauriIpc } from '../lib/tauriIpc';
import { errorMessage } from '../lib/errors';
import { invalidateChanges } from '../lib/worktreeChangesCache';
import { normalizePath, useWorktreeStore } from './useWorktreeStore';
import { useNoticeStore } from './useNoticeStore';

// Sidebar name for the pushed worktree, falling back to the folder name.
function projectName(worktreePath: string, worktreeId: string | null): string {
  const worktrees = useWorktreeStore.getState().worktrees;
  const match =
    (worktreeId && worktrees.find((worktree) => worktree.id === worktreeId)) ||
    worktrees.find((worktree) => normalizePath(worktree.path) === normalizePath(worktreePath));
  const folder = worktreePath.split(/[\\/]/).filter(Boolean).pop();
  return match?.name || folder || worktreePath;
}

export interface StartPushToRepoParams {
  worktreePath: string;
  worktreeId?: string | null;
  branch: string;
}

interface PushToRepoStore {
  entries: Record<string, PushToRepoEntry>;
  startPush: (params: StartPushToRepoParams) => Promise<PushToRepoResult | null>;
  setStage: (worktreePath: string, stage: PushToRepoStage) => void;
  dismiss: (worktreePath: string) => void;
}

// Push state lives outside the Changed Files panel so it survives terminal-tab
// switches and can track several worktrees at once. Entries use normalized paths.
export const usePushToRepoStore = create<PushToRepoStore>((set, get) => ({
  entries: {},

  startPush: async ({ worktreePath, worktreeId = null, branch }) => {
    const key = normalizePath(worktreePath);
    if (get().entries[key]?.status === 'running') return null;
    const repoPath = useWorktreeStore.getState().repoPath;

    const startedAt = Date.now();
    set((state) => ({
      entries: {
        ...state.entries,
        [key]: {
          worktreePath,
          worktreePathKey: key,
          worktreeId,
          branch,
          status: 'running',
          stage: 'generating',
          result: null,
          error: null,
          startedAt,
          finishedAt: null,
        },
      },
    }));

    try {
      const result = await tauriIpc.pushToRepo(worktreePath);
      set((state) => {
        const current = state.entries[key];
        if (!current || current.startedAt !== startedAt || current.status !== 'running') return state;
        return {
          entries: {
            ...state.entries,
            [key]: {
              ...current,
              status: 'success',
              stage: null,
              result,
              error: null,
              finishedAt: Date.now(),
            },
          },
        };
      });
      invalidateChanges(worktreePath);
      useNoticeStore.getState().notify({
        title: `Pushed ${projectName(worktreePath, worktreeId)}`,
        detail: result.commit_message,
        meta: `origin/${result.branch}`,
      });
      const currentRepo = useWorktreeStore.getState().repoPath;
      if (repoPath && currentRepo && normalizePath(repoPath) === normalizePath(currentRepo)) {
        void useWorktreeStore.getState().refreshWorktrees();
      }
      return result;
    } catch (error) {
      set((state) => {
        const current = state.entries[key];
        if (!current || current.startedAt !== startedAt || current.status !== 'running') return state;
        return {
          entries: {
            ...state.entries,
            [key]: {
              ...current,
              status: 'error',
              stage: null,
              result: null,
              error: errorMessage(error, 'Failed to commit and push changes.'),
              finishedAt: Date.now(),
            },
          },
        };
      });
      invalidateChanges(worktreePath);
      return null;
    }
  },

  setStage: (worktreePath, stage) => {
    const key = normalizePath(worktreePath);
    set((state) => {
      const current = state.entries[key];
      // A status event can arrive after the command settles; never reopen a finished run.
      if (!current || current.status !== 'running') return state;
      return {
        entries: {
          ...state.entries,
          [key]: { ...current, stage },
        },
      };
    });
  },

  dismiss: (worktreePath) => {
    const key = normalizePath(worktreePath);
    set((state) => {
      const current = state.entries[key];
      // Keep a running entry visible even if its notice was closed.
      if (!current || current.status === 'running') return state;
      const entries = { ...state.entries };
      delete entries[key];
      return { entries };
    });
  },
}));
