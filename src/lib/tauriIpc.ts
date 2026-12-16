import { invoke } from '@tauri-apps/api/core';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { prepareWindowClose } from './windowClosePreparation';
import {
  AgentType,
  DirectoryListing,
  TextFile,
  FileChangeEvent,
  FileDiff,
  FileDiffSides,
  GitBranch,
  GitWorktree,
  PushToRepoResult,
  PushToRepoStatusEvent,
  ShellProfile,
  TerminalSession,
  WatchTarget,
  WorktreeChanges,
} from '../types';

export const isTauri = () => {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
};

export const tauriIpc = {
  async listDirectory(root: string, path: string): Promise<DirectoryListing> {
    if (!isTauri()) return { entries: [], truncated: false };
    return invoke<DirectoryListing>('list_directory', { root, path });
  },
  async readTextFile(root: string, path: string): Promise<TextFile> {
    if (!isTauri()) throw new Error('File editing requires the Vela desktop app.');
    return invoke<TextFile>('read_text_file', { root, path });
  },
  async saveTextFile(root: string, path: string, content: string, expectedRevision: string): Promise<TextFile> {
    if (!isTauri()) throw new Error('Saving requires the Vela desktop app.');
    return invoke<TextFile>('save_text_file', { root, path, content, expectedRevision });
  },
  /** Replaces the set of files watched for on-disk changes; an empty list stops watching. */
  async setWatchedFiles(files: WatchTarget[]): Promise<void> {
    if (!isTauri()) return;
    await invoke('set_watched_files', { files });
  },
  onFileChanged(callback: (event: FileChangeEvent) => void): Promise<UnlistenFn> {
    if (!isTauri()) return Promise.resolve(() => {});
    return listen<FileChangeEvent>('file-changed', (event) => callback(event.payload));
  },
  // Close gating lives in Rust. Do not use getCurrentWindow().onCloseRequested: it makes
  // every close finish with a JS window.destroy() (needs core:window:allow-destroy) and
  // skips the backend's Git-write guard.
  async setUnsavedEditorChanges(unsaved: boolean): Promise<void> {
    if (!isTauri()) return;
    await invoke('set_unsaved_editor_changes', { unsaved });
  },
  onCloseBlockedByUnsavedFiles(callback: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return Promise.resolve(() => {});
    return listen('close-blocked-unsaved-files', () => callback());
  },
  onAppCloseRequested(callback: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return Promise.resolve(() => {});
    return listen('app-close-requested', () => callback());
  },
  async reportError(message: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('report_frontend_error', { message: message.slice(0, 8000) });
  },
  onAppError(callback: (message: string) => void): Promise<UnlistenFn> {
    if (!isTauri()) return Promise.resolve(() => {});
    return listen<string>('app-error', (event) => callback(event.payload));
  },
  async spawnTerminal(params: {
    id: string;
    title: string;
    shell: string;
    args: string[];
    cwd: string;
    cols: number;
    rows: number;
    worktreeId?: string;
    isAgent: boolean;
    agentType?: AgentType | null;
  }): Promise<TerminalSession> {
    if (!isTauri()) {
      return {
        id: params.id,
        title: params.title,
        shell: params.shell,
        cwd: params.cwd,
        worktree_id: params.worktreeId ?? null,
        cols: params.cols,
        rows: params.rows,
        pid: null,
        is_agent: params.isAgent,
        agent_type: params.agentType ?? null,
      };
    }
    return await invoke<TerminalSession>('spawn_terminal', {
      id: params.id,
      title: params.title,
      shell: params.shell,
      args: params.args,
      cwd: params.cwd,
      cols: params.cols,
      rows: params.rows,
      worktreeId: params.worktreeId,
      isAgent: params.isAgent,
      agentType: params.agentType,
    });
  },

  async writeTerminal(id: string, data: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('write_terminal', { id, data });
  },

  async resizeTerminal(id: string, cols: number, rows: number): Promise<void> {
    if (!isTauri()) return;
    await invoke('resize_terminal', { id, cols, rows });
  },

  async killTerminal(id: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('kill_terminal', { id });
  },

  async startTerminalOutput(id: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('start_terminal_output', { id });
  },

  async acknowledgeTerminalOutput(id: string, bytes: number): Promise<void> {
    if (!isTauri()) return;
    await invoke('acknowledge_terminal_output', { id, bytes });
  },

  async findGitRepo(path?: string | null): Promise<string | null> {
    if (!isTauri()) return null;
    return await invoke<string | null>('find_git_repo', { path: path ?? null });
  },

  async openDirectoryInExplorer(path: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('open_directory_in_explorer', { path });
  },

  async openInIde(path: string, ide: 'antigravity' | 'cursor'): Promise<void> {
    if (!isTauri()) return;
    await invoke('open_in_ide', { path, ide });
  },

  async detectIdes(): Promise<string[]> {
    if (!isTauri()) return [];
    return await invoke<string[]>('detect_ides');
  },

  async listWorktrees(repoPath: string, checkStatus?: boolean): Promise<GitWorktree[]> {
    if (!isTauri()) return [];
    return await invoke<GitWorktree[]>('list_worktrees', { repoPath, checkStatus });
  },

  /**
   * Reads the checked-out branch of each worktree from Git's HEAD file.
   * `null` means the branch could not be read (keep the previous label).
   */
  async readWorktreeBranches(paths: string[]): Promise<(string | null)[]> {
    if (!isTauri()) return [];
    return await invoke<(string | null)[]>('read_worktree_branches', { paths });
  },

  async createWorktree(repoPath: string, branch: string, baseBranch?: string): Promise<GitWorktree> {
    if (!isTauri()) throw new Error('Not running in Tauri');
    return await invoke<GitWorktree>('create_worktree', {
      repoPath,
      branch,
      baseBranch,
    });
  },

  async removeWorktree(repoPath: string, worktreePath: string, force: boolean = false): Promise<void> {
    if (!isTauri()) return;
    await invoke('remove_worktree', { repoPath, worktreePath, force });
  },

  async listBranches(worktreePath: string): Promise<GitBranch[]> {
    if (!isTauri()) return [];
    return await invoke<GitBranch[]>('list_branches', { worktreePath });
  },

  /**
   * Switches a worktree to an existing local branch. With `stashChanges`, uncommitted
   * work is stashed first and re-applied after the switch (stash push, switch, pop).
   */
  async switchBranch(worktreePath: string, branch: string, stashChanges: boolean): Promise<void> {
    if (!isTauri()) return;
    await invoke('switch_branch', { worktreePath, branch, stashChanges });
  },

  async getWorktreeDiff(worktreePath: string): Promise<FileDiff[]> {
    if (!isTauri()) return [];
    return await invoke<FileDiff[]>('get_worktree_diff', { worktreePath });
  },

  async getFileDiffSides(worktreePath: string, filePath: string, originalPath: string | null): Promise<FileDiffSides> {
    if (!isTauri())
      return { original: null, modified: null, notice: 'Side-by-side review requires the Vela desktop app.' };
    return await invoke<FileDiffSides>('get_file_diff_sides', { worktreePath, filePath, originalPath });
  },

  async getWorktreeChanges(worktreePath: string): Promise<WorktreeChanges> {
    if (!isTauri()) return { total: 0, files: [] };
    return await invoke<WorktreeChanges>('get_worktree_changes', { worktreePath });
  },

  async commitWorktree(worktreePath: string, message: string): Promise<string> {
    if (!isTauri()) return 'Committed (mock)';
    return await invoke<string>('commit_worktree', { worktreePath, message });
  },

  async pushToRepo(worktreePath: string): Promise<PushToRepoResult> {
    if (!isTauri()) {
      return {
        commit_message: 'chore: update workspace changes',
        branch: 'main',
        output: 'Committed and pushed to main (mock)',
      };
    }
    return await invoke<PushToRepoResult>('push_to_repo', { worktreePath });
  },

  onPushToRepoStatus(callback: (event: PushToRepoStatusEvent) => void): Promise<UnlistenFn> {
    if (!isTauri()) return Promise.resolve(() => {});
    return listen<PushToRepoStatusEvent>('push-to-repo-status', (event) => callback(event.payload));
  },

  async rollbackWorktreeFile(worktreePath: string, filePath: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('rollback_worktree_file', { worktreePath, filePath });
  },

  async resetWorktree(worktreePath: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('reset_worktree', { worktreePath });
  },

  async getShellProfiles(): Promise<ShellProfile[]> {
    if (!isTauri()) {
      return [
        {
          id: 'agent-opencode',
          name: 'OpenCode',
          executable: 'powershell.exe',
          args: ['-NoLogo', '-NoExit', '-Command', 'opencode'],
          is_agent: true,
          agent_type: 'open_code',
        },
        {
          id: 'agent-droid',
          name: 'Droid CLI',
          executable: 'powershell.exe',
          args: ['-NoLogo', '-NoExit', '-Command', 'droid'],
          is_agent: true,
          agent_type: 'droid_cli',
        },
        {
          id: 'agent-antigravity',
          name: 'Antigravity',
          executable: 'powershell.exe',
          args: ['-NoLogo', '-NoExit', '-Command', 'agy'],
          is_agent: true,
          agent_type: 'antigravity',
        },
        {
          id: 'pwsh',
          name: 'PowerShell',
          executable: 'powershell.exe',
          args: [],
          is_agent: false,
          agent_type: null,
        },
        {
          id: 'cmd',
          name: 'Command Prompt',
          executable: 'cmd.exe',
          args: [],
          is_agent: false,
          agent_type: null,
        },
      ];
    }
    return await invoke<ShellProfile[]>('get_shell_profiles');
  },

  async toggleMaximize(): Promise<boolean> {
    if (!isTauri()) return false;
    return await invoke<boolean>('toggle_maximize');
  },

  async minimizeWindow(): Promise<void> {
    if (!isTauri()) return;
    await invoke('minimize_window');
  },

  async closeWindow(unsavedChangesConfirmed = false, closeConfirmed = false): Promise<void> {
    if (!isTauri()) return;
    await prepareWindowClose();
    await invoke('close_window', { unsavedChangesConfirmed, closeConfirmed });
  },

  async isWindowMaximized(): Promise<boolean> {
    if (!isTauri()) return false;
    return await invoke<boolean>('is_window_maximized');
  },

  async showWindow(): Promise<void> {
    if (!isTauri()) return;
    await invoke('show_window');
  },

  onWindowResized(callback: () => void): Promise<UnlistenFn> {
    if (!isTauri()) return Promise.resolve(() => {});
    return getCurrentWindow().onResized(callback);
  },

  async selectDirectory(options?: { title?: string; defaultPath?: string }): Promise<string | null> {
    if (!isTauri()) return null;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: options?.title || 'Select Directory',
        defaultPath: options?.defaultPath,
      });
      if (Array.isArray(selected)) {
        return selected[0] ? selected[0].replace(/\\/g, '/') : null;
      }
      return typeof selected === 'string' ? selected.replace(/\\/g, '/') : null;
    } catch (err) {
      console.warn('Native dialog plugin failed, falling back to invoke:', err);
      try {
        const fallback = await invoke<string | null>('select_directory');
        return fallback ? fallback.replace(/\\/g, '/') : null;
      } catch (fallbackError) {
        throw new Error(
          `Unable to open the directory picker: ${String(fallbackError)}. You can type the directory path instead.`
        );
      }
    }
  },

  onPtyOutput(id: string, callback: (bytes: Uint8Array) => void): Promise<UnlistenFn> {
    if (!isTauri()) {
      return Promise.resolve(() => {});
    }
    return listen<number[]>(`pty-output-${id}`, (event) => {
      callback(new Uint8Array(event.payload));
    });
  },

  onPtyError(id: string, callback: (message: string) => void): Promise<UnlistenFn> {
    if (!isTauri()) return Promise.resolve(() => {});
    return listen<string>(`pty-error-${id}`, (event) => callback(event.payload));
  },

  onPtyExit(id: string, callback: (exitCode: number | null) => void): Promise<UnlistenFn> {
    if (!isTauri()) {
      return Promise.resolve(() => {});
    }
    return listen<number | null>(`pty-exit-${id}`, (event) => {
      callback(event.payload);
    });
  },
};
