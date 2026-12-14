import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { deferred, file } from '../../test/helpers';
import { WorktreeChanges } from '../../types';
const ipc = vi.hoisted(() => ({
  getWorktreeChanges: vi.fn(),
  getWorktreeDiff: vi.fn(),
  pushToRepo: vi.fn(),
  onPushToRepoStatus: vi.fn(() => Promise.resolve(() => {})),
}));
vi.mock('../../lib/tauriIpc', () => ({ tauriIpc: ipc }));
import { ChangedFilesPanel, describeStatus } from './ChangedFilesPanel';
import { useDiffStore } from '../../stores/useDiffStore';

beforeEach(() => {
  ipc.getWorktreeChanges.mockReset();
  ipc.pushToRepo.mockReset();
  ipc.onPushToRepoStatus.mockClear();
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

it('pushes changes via opencode and refreshes changed files on success', async () => {
  ipc.getWorktreeChanges
    .mockResolvedValueOnce({
      total: 1,
      files: [{ path: 'src/app.ts', status: 'M', additions: 2, deletions: 1 }],
    })
    .mockResolvedValueOnce({ total: 0, files: [] });
  ipc.pushToRepo.mockResolvedValue({
    commit_message: 'feat: add push to repo action',
    branch: 'feature/push',
    output: 'Pushed to origin/feature/push',
  });

  render(<ChangedFilesPanel worktreePath="C:/push-ok" branch="feature/push" refreshKey={1} autoRefresh />);
  expect(await screen.findByText('app.ts')).toBeTruthy();

  const pushButton = screen.getByRole('button', { name: 'Push To Repo' });
  expect((pushButton as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(pushButton);

  expect(await screen.findByText('Pushed to feature/push')).toBeTruthy();
  expect(screen.getByText('feat: add push to repo action')).toBeTruthy();
  expect(ipc.pushToRepo).toHaveBeenCalledWith('C:/push-ok');
  expect(ipc.getWorktreeChanges).toHaveBeenCalledTimes(2);
});

it('disables Push To Repo when working tree is clean and shows errors on failure', async () => {
  ipc.getWorktreeChanges.mockResolvedValueOnce({ total: 0, files: [] });
  const cleanView = render(<ChangedFilesPanel worktreePath="C:/clean-repo" branch="main" refreshKey={1} autoRefresh />);
  expect(await screen.findByText(/working tree clean/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Push To Repo' }) as HTMLButtonElement).disabled).toBe(true);
  cleanView.unmount();

  ipc.getWorktreeChanges.mockResolvedValueOnce({
    total: 1,
    files: [{ path: 'dirty.ts', status: 'M', additions: 1, deletions: 0 }],
  });
  ipc.pushToRepo.mockRejectedValueOnce(new Error('opencode run failed: auth required'));

  render(<ChangedFilesPanel worktreePath="C:/fail-repo" branch="main" refreshKey={1} autoRefresh />);
  expect(await screen.findByText('dirty.ts')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Push To Repo' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText(/opencode run failed: auth required/)).toBeTruthy();
});
