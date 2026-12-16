import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useWorktreeStore } from '../../stores/useWorktreeStore';
import { pushEntry, worktree } from '../../test/helpers';
import { WorktreeSidebar } from './WorktreeSidebar';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { useEditorStore } from '../../stores/useEditorStore';
import { usePushToRepoStore } from '../../stores/usePushToRepoStore';

const ipc = vi.hoisted(() => ({ listWorktrees: vi.fn(), listDirectory: vi.fn(), selectDirectory: vi.fn() }));
vi.mock('../../lib/tauriIpc', () => ({ tauriIpc: ipc }));
beforeEach(() => {
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useEditorStore.setState(useEditorStore.getInitialState());
  usePushToRepoStore.setState(usePushToRepoStore.getInitialState());
  ipc.listDirectory
    .mockReset()
    .mockResolvedValue({ entries: [{ name: 'README.md', path: 'README.md', is_dir: false }], truncated: false });
  ipc.selectDirectory.mockReset();
});
it('shows status errors without hiding worktrees and retries on manual refresh', async () => {
  useWorktreeStore.setState({
    repoPath: 'C:/A',
    worktrees: [
      { ...worktree('A'), dirty_files_count: null, status_error: 'broken gitfile' },
      { ...worktree('B'), dirty_files_count: null },
    ],
  });
  ipc.listWorktrees.mockResolvedValue([worktree('A'), worktree('B')]);
  render(<WorktreeSidebar onOpenCreateModal={() => {}} />);
  expect(screen.getByTitle('broken gitfile').textContent).toBe('status unavailable');
  expect(screen.getByText('not checked')).toBeTruthy();
  expect(screen.queryByText('clean')).toBeNull();
  fireEvent.click(screen.getByTitle('Refresh Worktrees (Manual Check)'));
  await waitFor(() => expect(screen.getAllByText('clean')).toHaveLength(2));
});

it('places Open Files above Open Dir and switches back to Git without altering selection', async () => {
  useWorktreeStore.setState({
    activeSessionCwd: 'C:/A',
    repoPath: 'C:/A',
    worktrees: [worktree('A')],
    activeWorktreeId: null,
  });
  render(<WorktreeSidebar onOpenCreateModal={() => {}} />);
  const openFiles = screen.getByRole('button', { name: 'Open Files' });
  const openDir = screen.getByRole('button', { name: 'Open Dir' });
  expect(openFiles.compareDocumentPosition(openDir) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(ipc.listDirectory).not.toHaveBeenCalled();
  fireEvent.click(openFiles);
  await screen.findByRole('treeitem', { name: 'README.md' });
  expect(ipc.listDirectory).toHaveBeenCalledWith('C:/A', '');
  fireEvent.click(screen.getByRole('button', { name: 'Git' }));
  expect(screen.getByRole('button', { name: 'Git' }).getAttribute('aria-pressed')).toBe('true');
  expect(useWorktreeStore.getState().repoPath).toBe('C:/A');
});

it('can choose a folder without an active terminal and leaves Git mode unchanged on cancel', async () => {
  ipc.selectDirectory.mockResolvedValueOnce(null).mockResolvedValueOnce('C:/chosen');
  render(<WorktreeSidebar onOpenCreateModal={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open Files' }));
  await waitFor(() => expect(ipc.selectDirectory).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('button', { name: 'Git' }).getAttribute('aria-pressed')).toBe('true');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Open Files' }).hasAttribute('disabled')).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Open Files' }));
  await screen.findByRole('treeitem', { name: 'README.md' });
  expect(ipc.listDirectory).toHaveBeenCalledWith('C:/chosen', '');
});

it('syncs the Files explorer with the active editor tab root when switching tabs', async () => {
  ipc.listDirectory.mockImplementation(async (root: string) => ({
    entries: [
      {
        name: root === 'C:/ProjectA' ? 'alpha.ts' : 'beta.ts',
        path: root === 'C:/ProjectA' ? 'alpha.ts' : 'beta.ts',
        is_dir: false,
      },
    ],
    truncated: false,
  }));
  useEditorStore.setState({
    documents: [
      {
        id: 'c:/projecta/alpha.ts',
        root: 'C:/ProjectA',
        path: 'alpha.ts',
        content: '',
        savedContent: '',
        revision: 'v1',
        line_ending: 'LF',
        has_bom: false,
        saving: false,
        error: null,
      },
      {
        id: 'c:/projectb/beta.ts',
        root: 'C:/ProjectB',
        path: 'beta.ts',
        content: '',
        savedContent: '',
        revision: 'v1',
        line_ending: 'LF',
        has_bom: false,
        saving: false,
        error: null,
      },
    ],
    activeDocumentId: 'c:/projecta/alpha.ts',
    workspaceView: 'editor',
    sidebarMode: 'files',
  });

  render(<WorktreeSidebar onOpenCreateModal={() => {}} />);

  await screen.findByRole('treeitem', { name: 'alpha.ts' });
  expect(ipc.listDirectory).toHaveBeenCalledWith('C:/ProjectA', '');
  expect(screen.getByRole('button', { name: 'ProjectA' }).getAttribute('title')).toBe('C:/ProjectA');

  useEditorStore.getState().activate('c:/projectb/beta.ts');

  await screen.findByRole('treeitem', { name: 'beta.ts' });
  expect(ipc.listDirectory).toHaveBeenCalledWith('C:/ProjectB', '');
  expect(screen.getByRole('button', { name: 'ProjectB' }).getAttribute('title')).toBe('C:/ProjectB');
});

it('syncs the Files explorer when toggling between Editor and Terminal views across projects', async () => {
  ipc.listDirectory.mockImplementation(async (root: string) => ({
    entries: [
      {
        name: root === 'C:/ProjectA' ? 'from-terminal.ts' : 'from-editor.ts',
        path: root === 'C:/ProjectA' ? 'from-terminal.ts' : 'from-editor.ts',
        is_dir: false,
      },
    ],
    truncated: false,
  }));
  useWorktreeStore.setState({ activeSessionCwd: 'C:/ProjectA' });
  useEditorStore.setState({
    documents: [
      {
        id: 'c:/projectb/file.ts',
        root: 'C:/ProjectB',
        path: 'file.ts',
        content: '',
        savedContent: '',
        revision: 'v1',
        line_ending: 'LF',
        has_bom: false,
        saving: false,
        error: null,
      },
    ],
    activeDocumentId: 'c:/projectb/file.ts',
    workspaceView: 'editor',
    sidebarMode: 'files',
  });

  render(<WorktreeSidebar onOpenCreateModal={() => {}} />);
  await screen.findByRole('treeitem', { name: 'from-editor.ts' });

  useEditorStore.getState().setWorkspaceView('terminal');
  await screen.findByRole('treeitem', { name: 'from-terminal.ts' });
  expect(ipc.listDirectory).toHaveBeenCalledWith('C:/ProjectA', '');

  useEditorStore.getState().setWorkspaceView('editor');
  await screen.findByRole('treeitem', { name: 'from-editor.ts' });
});

it('does not let a stale explorerRoot override the active editor or terminal root', async () => {
  useWorktreeStore.setState({ activeSessionCwd: 'C:/TerminalProject' });
  useEditorStore.setState({
    explorerRoot: 'C:/StaleFolder',
    documents: [
      {
        id: 'c:/editorproject/main.ts',
        root: 'C:/EditorProject',
        path: 'main.ts',
        content: '',
        savedContent: '',
        revision: 'v1',
        line_ending: 'LF',
        has_bom: false,
        saving: false,
        error: null,
      },
    ],
    activeDocumentId: 'c:/editorproject/main.ts',
    workspaceView: 'editor',
    sidebarMode: 'files',
  });

  render(<WorktreeSidebar onOpenCreateModal={() => {}} />);
  await screen.findByRole('treeitem', { name: 'README.md' });
  expect(ipc.listDirectory).toHaveBeenCalledWith('C:/EditorProject', '');
  expect(ipc.listDirectory).not.toHaveBeenCalledWith('C:/StaleFolder', '');

  useEditorStore.getState().setWorkspaceView('terminal');
  await waitFor(() => expect(ipc.listDirectory).toHaveBeenCalledWith('C:/TerminalProject', ''));
});

it('keeps a worktree push status visible when the active worktree changes', () => {
  useWorktreeStore.setState({
    repoPath: 'C:/A',
    worktrees: [worktree('A'), worktree('B')],
    activeWorktreeId: 'A',
    autoGitStatus: false,
  });
  usePushToRepoStore.setState({
    entries: {
      'c:/a': pushEntry({
        worktreePath: 'C:/A',
        worktreeId: 'A',
        branch: 'A',
        status: 'running',
        stage: 'generating',
      }),
    },
  });

  render(<WorktreeSidebar onOpenCreateModal={() => {}} />);
  expect(screen.getByText('Generating message with Codex…')).toBeTruthy();

  act(() => useWorktreeStore.setState({ activeWorktreeId: 'B' }));
  expect(screen.queryByText('Generating message with Codex…')).toBeNull();

  act(() => useWorktreeStore.setState({ activeWorktreeId: 'A' }));
  expect(screen.getByText('Generating message with Codex…')).toBeTruthy();
});
