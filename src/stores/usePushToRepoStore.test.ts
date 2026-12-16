import { beforeEach, expect, it, vi } from 'vitest';
import { deferred } from '../test/helpers';
import { PushToRepoResult } from '../types';
import { cacheChanges, getCachedChanges } from '../lib/worktreeChangesCache';

const ipc = vi.hoisted(() => ({
  pushToRepo: vi.fn(),
  listWorktrees: vi.fn(async () => []),
}));
vi.mock('../lib/tauriIpc', () => ({ tauriIpc: ipc }));

import { usePushToRepoStore } from './usePushToRepoStore';
import { useWorktreeStore } from './useWorktreeStore';

const result = (message: string): PushToRepoResult => ({
  commit_message: message,
  branch: 'main',
  output: 'Pushed to origin/main',
});

beforeEach(() => {
  usePushToRepoStore.setState(usePushToRepoStore.getInitialState());
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  ipc.pushToRepo.mockReset();
  ipc.listWorktrees.mockClear();
});

it('tracks a running push and keeps its result after completion', async () => {
  const pending = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValue(pending.promise);
  cacheChanges('C:/Repo', { total: 1, files: [] });

  const push = usePushToRepoStore.getState().startPush({
    worktreePath: 'C:/Repo',
    worktreeId: 'wt-repo',
    branch: 'main',
  });

  expect(usePushToRepoStore.getState().entries['c:/repo']).toMatchObject({
    worktreePath: 'C:/Repo',
    worktreePathKey: 'c:/repo',
    worktreeId: 'wt-repo',
    branch: 'main',
    status: 'running',
    stage: 'generating',
    result: null,
    error: null,
    finishedAt: null,
  });
  expect(ipc.pushToRepo).toHaveBeenCalledWith('C:/Repo');

  pending.resolve(result('feat: add push sync'));
  await expect(push).resolves.toEqual(result('feat: add push sync'));

  expect(usePushToRepoStore.getState().entries['c:/repo']).toMatchObject({
    status: 'success',
    stage: null,
    result: result('feat: add push sync'),
    error: null,
  });
  expect(usePushToRepoStore.getState().entries['c:/repo'].finishedAt).not.toBeNull();
  expect(getCachedChanges('C:/Repo')).toBeUndefined();
});

it('applies stage events by normalized path and leaves finished runs closed', async () => {
  const pending = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValue(pending.promise);
  const push = usePushToRepoStore.getState().startPush({ worktreePath: 'C:\\Repo\\', branch: 'main' });

  usePushToRepoStore.getState().setStage('c:/repo', 'pushing');
  expect(usePushToRepoStore.getState().entries['c:/repo'].stage).toBe('pushing');

  pending.resolve(result('fix: sync tabs'));
  await push;
  usePushToRepoStore.getState().setStage('C:/Repo', 'generating');

  const done = usePushToRepoStore.getState().entries['c:/repo'];
  expect(done.status).toBe('success');
  expect(done.stage).toBeNull();
});

it('does not start a second push for a worktree that is already running', async () => {
  const pending = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValue(pending.promise);

  const first = usePushToRepoStore.getState().startPush({ worktreePath: 'C:/Repo', branch: 'main' });
  const second = await usePushToRepoStore.getState().startPush({ worktreePath: 'c:/repo', branch: 'main' });

  expect(second).toBeNull();
  expect(ipc.pushToRepo).toHaveBeenCalledTimes(1);
  pending.resolve(result('feat: one push'));
  await first;
});

it('tracks concurrent pushes in separate worktrees independently', async () => {
  const first = deferred<PushToRepoResult>();
  const second = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

  const pushA = usePushToRepoStore.getState().startPush({ worktreePath: 'C:/A', branch: 'a' });
  const pushB = usePushToRepoStore.getState().startPush({ worktreePath: 'C:/B', branch: 'b' });

  expect(usePushToRepoStore.getState().entries['c:/a'].status).toBe('running');
  expect(usePushToRepoStore.getState().entries['c:/b'].status).toBe('running');

  first.resolve(result('feat: a'));
  await pushA;
  expect(usePushToRepoStore.getState().entries['c:/a'].status).toBe('success');
  expect(usePushToRepoStore.getState().entries['c:/b'].status).toBe('running');

  second.resolve(result('feat: b'));
  await pushB;
  expect(usePushToRepoStore.getState().entries['c:/b'].status).toBe('success');
});

it('refreshes worktrees only for the repository that owns the push', async () => {
  useWorktreeStore.setState({ repoPath: 'C:/Repo', autoGitStatus: true });
  const pending = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValueOnce(pending.promise);
  const push = usePushToRepoStore.getState().startPush({ worktreePath: 'C:/Repo', branch: 'main' });

  useWorktreeStore.setState({ repoPath: 'C:/Other' });
  pending.resolve(result('feat: finish while another tab is active'));
  await push;
  expect(ipc.listWorktrees).not.toHaveBeenCalled();

  useWorktreeStore.setState({ repoPath: 'C:/Repo', autoGitStatus: true });
  ipc.pushToRepo.mockResolvedValueOnce(result('feat: finish in the active repo'));
  await usePushToRepoStore.getState().startPush({ worktreePath: 'C:/Repo', branch: 'main' });
  expect(ipc.listWorktrees).toHaveBeenCalledTimes(1);
});

it('stores an error and invalidates the changed-files cache', async () => {
  ipc.pushToRepo.mockRejectedValueOnce(new Error('Codex login required'));
  cacheChanges('C:/Repo', { total: 1, files: [] });

  await expect(
    usePushToRepoStore.getState().startPush({ worktreePath: 'C:/Repo', branch: 'main' })
  ).resolves.toBeNull();

  const entry = usePushToRepoStore.getState().entries['c:/repo'];
  expect(entry.status).toBe('error');
  expect(entry.stage).toBeNull();
  expect(entry.error).toContain('Codex login required');
  expect(entry.finishedAt).not.toBeNull();
  expect(getCachedChanges('C:/Repo')).toBeUndefined();
});

it('dismisses finished pushes but keeps a running one visible', async () => {
  ipc.pushToRepo.mockResolvedValueOnce(result('feat: done'));
  await usePushToRepoStore.getState().startPush({ worktreePath: 'C:/Done', branch: 'main' });
  usePushToRepoStore.getState().dismiss('c:/done');
  expect(usePushToRepoStore.getState().entries['c:/done']).toBeUndefined();

  const pending = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValueOnce(pending.promise);
  const push = usePushToRepoStore.getState().startPush({ worktreePath: 'C:/Running', branch: 'main' });
  usePushToRepoStore.getState().dismiss('C:/Running');
  expect(usePushToRepoStore.getState().entries['c:/running'].status).toBe('running');
  pending.resolve(result('feat: running done'));
  await push;
});

it('ignores status events for worktrees it is not tracking', () => {
  usePushToRepoStore.getState().setStage('C:/Unknown', 'pushing');
  expect(usePushToRepoStore.getState().entries).toEqual({});
});
