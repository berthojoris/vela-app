import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { deferred, file } from '../../test/helpers';
import { PushToRepoResult, WorktreeChanges } from '../../types';
const ipc = vi.hoisted(() => ({
  getWorktreeChanges: vi.fn(),
  getWorktreeDiff: vi.fn(),
  pushToRepo: vi.fn(),
  listWorktrees: vi.fn(async () => []),
}));
vi.mock('../../lib/tauriIpc', () => ({ tauriIpc: ipc }));
import { ChangedFilesPanel, describeStatus } from './ChangedFilesPanel';
import { useDiffStore } from '../../stores/useDiffStore';
import { usePushToRepoStore } from '../../stores/usePushToRepoStore';
import { useWorktreeStore } from '../../stores/useWorktreeStore';

beforeEach(() => {
  usePushToRepoStore.setState(usePushToRepoStore.getInitialState());
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  ipc.getWorktreeChanges.mockReset();
  ipc.pushToRepo.mockReset();
  ipc.listWorktrees.mockClear();
});
it('lists changed files with their directory and line counts', async () => {
  ipc.getWorktreeChanges.mockResolvedValue({
    total: 2,
    files: [
      { path: 'src/components/App.tsx', status: 'M', additions: 4, deletions: 2 },
      { path: 'notes.md', status: '??', additions: 0, deletions: 0 },
    ],
  });
  render(<ChangedFilesPanel worktreePath="C:/repo" branch="main" refreshKey={1} autoRefresh />);
  expect(await screen.findByText('App.tsx')).toBeTruthy();
  expect(screen.getByText('src/components')).toBeTruthy();
  expect(screen.getByText('notes.md')).toBeTruthy();
  expect(screen.getByText('new file')).toBeTruthy();
  // Header total and the file row both show the counts.
  expect(screen.getAllByText('+4')).toHaveLength(2);
  expect(screen.getAllByText('-2')).toHaveLength(2);
  expect(ipc.getWorktreeChanges).toHaveBeenCalledWith('C:/repo');
});
it('does not overwrite newer cached data after an old component unmounts', async () => {
  const old = deferred<WorktreeChanges>();
  ipc.getWorktreeChanges.mockReturnValueOnce(old.promise).mockResolvedValueOnce({
    total: 1,
    files: [{ path: 'fresh.txt', status: 'M', additions: 1, deletions: 0 }],
  });
  const props = { worktreePath: 'C:/cache-race', branch: 'main', refreshKey: 1 };
  const first = render(<ChangedFilesPanel {...props} autoRefresh />);
  first.unmount();
  const second = render(<ChangedFilesPanel {...props} autoRefresh />);
  expect(await screen.findByText('fresh.txt')).toBeTruthy();
  second.unmount();
  await act(async () => {
    old.resolve({ total: 1, files: [{ path: 'stale.txt', status: 'M', additions: 1, deletions: 0 }] });
    await old.promise;
  });
  render(<ChangedFilesPanel {...props} autoRefresh={false} />);
  expect(screen.getByText('fresh.txt')).toBeTruthy();
  expect(screen.queryByText('stale.txt')).toBeNull();
});

it('opens the untracked entry rather than the deletion with the same path', async () => {
  useDiffStore.setState(useDiffStore.getInitialState());
  const entries = [
    { ...file('a.txt'), status: 'D' },
    { ...file('a.txt'), status: '??' },
  ];
  ipc.getWorktreeDiff.mockResolvedValue(entries);
  ipc.getWorktreeChanges.mockResolvedValue({ total: 2, files: entries });
  render(<ChangedFilesPanel worktreePath="C:/duplicates" branch="main" refreshKey={1} autoRefresh />);
  fireEvent.click(await screen.findByTitle('Untracked: a.txt'));
  await waitFor(() => expect(useDiffStore.getState().selectedFile?.status).toBe('??'));
});
it('never shows a previous worktree result after switching worktrees', async () => {
  const stale = deferred<WorktreeChanges>();
  ipc.getWorktreeChanges.mockReturnValueOnce(stale.promise).mockResolvedValueOnce({ total: 0, files: [] });
  const { rerender } = render(<ChangedFilesPanel worktreePath="C:/a" branch="a" refreshKey={1} autoRefresh />);
  rerender(<ChangedFilesPanel worktreePath="C:/b" branch="b" refreshKey={1} autoRefresh />);
  expect(await screen.findByText(/working tree clean/)).toBeTruthy();
  await act(async () => {
    stale.resolve({ total: 1, files: [{ path: 'old.txt', status: 'M', additions: 1, deletions: 0 }] });
    await stale.promise;
  });
  expect(screen.queryByText('old.txt')).toBeNull();
});
it('does not read changes on mount or worktree switch while the auto check is OFF', async () => {
  ipc.getWorktreeChanges.mockResolvedValue({
    total: 1,
    files: [{ path: 'cached.txt', status: 'M', additions: 1, deletions: 0 }],
  });
  const { rerender } = render(
    <ChangedFilesPanel worktreePath="C:/off-a" branch="a" refreshKey={1} autoRefresh={false} />
  );
  expect(screen.getByText(/auto check is OFF/)).toBeTruthy();
  rerender(<ChangedFilesPanel worktreePath="C:/off-b" branch="b" refreshKey={1} autoRefresh={false} />);
  expect(ipc.getWorktreeChanges).not.toHaveBeenCalled();

  // A status-checked refresh (manual ↻ in the header) still reloads.
  rerender(<ChangedFilesPanel worktreePath="C:/off-b" branch="b" refreshKey={2} autoRefresh={false} />);
  expect(await screen.findByText('cached.txt')).toBeTruthy();
  expect(ipc.getWorktreeChanges).toHaveBeenCalledTimes(1);

  // Switching away and back shows the last result without running Git again.
  rerender(<ChangedFilesPanel worktreePath="C:/off-a" branch="a" refreshKey={2} autoRefresh={false} />);
  expect(screen.queryByText('cached.txt')).toBeNull();
  rerender(<ChangedFilesPanel worktreePath="C:/off-b" branch="b" refreshKey={2} autoRefresh={false} />);
  expect(screen.getByText('cached.txt')).toBeTruthy();
  expect(ipc.getWorktreeChanges).toHaveBeenCalledTimes(1);
});
it('maps porcelain status codes to single-letter badges', () => {
  expect(describeStatus('??').letter).toBe('U');
  expect(describeStatus('UU').letter).toBe('C');
  expect(describeStatus('AM').letter).toBe('A');
  expect(describeStatus('R').letter).toBe('R');
  expect(describeStatus(' D').letter).toBe('D');
  expect(describeStatus('MM').letter).toBe('M');
});

it('pushes changes via Codex, follows the stage events, and refreshes on success', async () => {
  let calls = 0;
  ipc.getWorktreeChanges.mockImplementation(async () =>
    ++calls === 1
      ? { total: 1, files: [{ path: 'src/app.ts', status: 'M', additions: 2, deletions: 1 }] }
      : { total: 0, files: [] }
  );
  const pending = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValue(pending.promise);

  render(
    <ChangedFilesPanel
      worktreePath="C:/push-ok"
      worktreeId="wt-push-ok"
      branch="feature/push"
      refreshKey={1}
      autoRefresh
    />
  );
  expect(await screen.findByText('app.ts')).toBeTruthy();

  const pushButton = screen.getByRole('button', { name: 'Push To Repo' });
  expect((pushButton as HTMLButtonElement).disabled).toBe(false);
  expect(pushButton.getAttribute('title')).toBe('Generate commit message with Codex and push to feature/push');
  fireEvent.click(pushButton);

  expect(await screen.findByText('Generating message with Codex…')).toBeTruthy();
  act(() => usePushToRepoStore.getState().setStage('C:/push-ok', 'pushing'));
  expect(screen.getByText('Committing and pushing…')).toBeTruthy();
  expect(usePushToRepoStore.getState().entries['c:/push-ok'].worktreeId).toBe('wt-push-ok');

  await act(async () => {
    pending.resolve({
      commit_message: 'feat: add push to repo action',
      branch: 'feature/push',
      output: 'Pushed to origin/feature/push',
    });
    await pending.promise;
  });

  expect(await screen.findByText('Pushed to feature/push')).toBeTruthy();
  expect(screen.getByText('feat: add push to repo action')).toBeTruthy();
  expect(ipc.pushToRepo).toHaveBeenCalledWith('C:/push-ok');
  await waitFor(() => expect(ipc.getWorktreeChanges).toHaveBeenCalledTimes(2));
  expect(usePushToRepoStore.getState().entries['c:/push-ok'].status).toBe('success');
});

it('labels the Push To Repo hover text as Codex, not OpenCode ACP', async () => {
  ipc.getWorktreeChanges.mockResolvedValue({
    total: 1,
    files: [{ path: 'src/app.ts', status: 'M', additions: 1, deletions: 0 }],
  });

  render(<ChangedFilesPanel worktreePath="C:/tooltip" branch="main" refreshKey={1} autoRefresh />);
  await screen.findByText('app.ts');

  const button = screen.getByRole('button', { name: 'Push To Repo' });
  expect(button.getAttribute('title')).toBe('Generate commit message with Codex and push to main');
  expect(button.getAttribute('title')).not.toMatch(/OpenCode|ACP/i);
});

it('keeps a running push visible after switching tabs and shows the result when it finishes', async () => {
  let tabAPushed = false;
  ipc.getWorktreeChanges.mockImplementation(async (path: string) =>
    path === 'C:/tab-a'
      ? tabAPushed
        ? { total: 0, files: [] }
        : { total: 1, files: [{ path: 'a.ts', status: 'M', additions: 1, deletions: 0 }] }
      : { total: 1, files: [{ path: 'b.ts', status: 'M', additions: 1, deletions: 0 }] }
  );
  const pending = deferred<PushToRepoResult>();
  ipc.pushToRepo.mockReturnValue(pending.promise);
  const common = { refreshKey: 1, autoRefresh: true };

  const { rerender } = render(
    <ChangedFilesPanel worktreePath="C:/tab-a" worktreeId="wt-a" branch="main" {...common} />
  );
  expect(await screen.findByText('a.ts')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Push To Repo' }));
  expect(await screen.findByText('Generating message with Codex…')).toBeTruthy();

  rerender(<ChangedFilesPanel worktreePath="C:/tab-b" worktreeId="wt-b" branch="feature/b" {...common} />);
  expect(await screen.findByText('b.ts')).toBeTruthy();
  expect(screen.queryByText('Generating message with Codex…')).toBeNull();

  rerender(<ChangedFilesPanel worktreePath="C:/tab-a" worktreeId="wt-a" branch="main" {...common} />);
  expect(await screen.findByText('Generating message with Codex…')).toBeTruthy();
  expect(screen.getByText('a.ts')).toBeTruthy();

  tabAPushed = true;
  await act(async () => {
    pending.resolve({
      commit_message: 'feat: finish tab a',
      branch: 'main',
      output: 'Pushed to origin/main',
    });
    await pending.promise;
  });
  expect(await screen.findByText('Pushed to main')).toBeTruthy();
  expect(await screen.findByText(/working tree clean/)).toBeTruthy();

  rerender(<ChangedFilesPanel worktreePath="C:/tab-b" worktreeId="wt-b" branch="feature/b" {...common} />);
  expect(await screen.findByText('b.ts')).toBeTruthy();
  expect(screen.queryByText('Pushed to main')).toBeNull();

  rerender(<ChangedFilesPanel worktreePath="C:/tab-a" worktreeId="wt-a" branch="main" {...common} />);
  expect(await screen.findByText('Pushed to main')).toBeTruthy();
});

it('disables Push To Repo when working tree is clean and shows errors on failure', async () => {
  ipc.getWorktreeChanges.mockResolvedValueOnce({ total: 0, files: [] });
  const cleanView = render(<ChangedFilesPanel worktreePath="C:/clean-repo" branch="main" refreshKey={1} autoRefresh />);
  expect(await screen.findByText(/working tree clean/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Push To Repo' }) as HTMLButtonElement).disabled).toBe(true);
  cleanView.unmount();

  ipc.getWorktreeChanges.mockResolvedValue({
    total: 1,
    files: [{ path: 'dirty.ts', status: 'M', additions: 1, deletions: 0 }],
  });
  ipc.pushToRepo.mockRejectedValueOnce(new Error('Codex login required'));

  render(<ChangedFilesPanel worktreePath="C:/fail-repo" branch="main" refreshKey={1} autoRefresh />);
  expect(await screen.findByText('dirty.ts')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Push To Repo' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText(/Codex login required/)).toBeTruthy();
});

it('auto-hides the push success notice 10 seconds after it is shown', async () => {
  vi.useFakeTimers();
  try {
    ipc.getWorktreeChanges.mockResolvedValue({ total: 0, files: [] });
    usePushToRepoStore.setState({
      entries: {
        'c:/auto-hide': {
          worktreePath: 'C:/auto-hide',
          worktreePathKey: 'c:/auto-hide',
          worktreeId: null,
          branch: 'master',
          status: 'success',
          stage: null,
          result: {
            commit_message: 'feat: show best score timestamp',
            branch: 'master',
            output: 'Pushed to origin/master',
          },
          error: null,
          startedAt: 1,
          finishedAt: 2,
        },
      },
    });

    render(<ChangedFilesPanel worktreePath="C:/auto-hide" branch="master" refreshKey={1} autoRefresh />);
    expect(screen.getByText('Pushed to master')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(9_999);
    });
    expect(screen.queryByText('Pushed to master')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Pushed to master')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
