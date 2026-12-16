import { FileDiff, GitWorktree, PushToRepoEntry, TerminalSession } from '../types';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export const file = (path: string): FileDiff => ({
  path,
  status: 'M',
  additions: 1,
  deletions: 0,
  diff_content: '+change',
  rollback_error: null,
  original_path: null,
});
export const session = (id: string): TerminalSession => ({
  id,
  title: id,
  shell: 'cmd.exe',
  cwd: `C:/${id}`,
  worktree_id: null,
  cols: 80,
  rows: 24,
  pid: 123,
  is_agent: false,
  agent_type: null,
  exited: false,
});
export const worktree = (id: string, path = `C:/${id}`): GitWorktree => ({
  id,
  path,
  name: id,
  branch: id,
  is_main: false,
  dirty_files_count: 0,
  status_error: null,
  active_agent_name: null,
});
export const pushEntry = (overrides: Partial<PushToRepoEntry> = {}): PushToRepoEntry => {
  const worktreePath = overrides.worktreePath ?? 'C:/repo';
  return {
    worktreePath,
    worktreePathKey: worktreePath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(),
    worktreeId: null,
    branch: 'main',
    status: 'running',
    stage: 'generating',
    result: null,
    error: null,
    startedAt: 1,
    finishedAt: null,
    ...overrides,
  };
};
