import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { useWorktreeStore } from './stores/useWorktreeStore';
import { usePushToRepoStore } from './stores/usePushToRepoStore';
import { useDiffStore } from './stores/useDiffStore';
import { useTerminalStore } from './stores/useTerminalStore';
import { useEditorStore } from './stores/useEditorStore';
import { worktree } from './test/helpers';
import type { GitWorktree, PushToRepoStatusEvent } from './types';

const ipc = vi.hoisted(() => ({
  getShellProfiles: vi.fn(async () => []),
  onAppError: vi.fn(async () => () => {}),
  onPushToRepoStatus: vi.fn(async (_callback: (event: PushToRepoStatusEvent) => void) => () => {}),
  findGitRepo: vi.fn(async (_cwd: string): Promise<string | null> => null),
  listWorktrees: vi.fn(async (_root: string): Promise<GitWorktree[]> => []),
  readWorktreeBranches: vi.fn(async () => [] as (string | null)[]),
  detectIdes: vi.fn(async () => [] as string[]),
  killTerminal: vi.fn(async (): Promise<void> => undefined),
}));
vi.mock('./lib/tauriIpc', () => ({ tauriIpc: ipc }));
vi.mock('./components/layout/TitleBar', () => ({ TitleBar: () => null }));
vi.mock('./components/tabs/TabBar', () => ({
  TabBar: ({ onRequestCloseAllTabs }: { onRequestCloseAllTabs?: () => void }) => (
    <button type="button" aria-label="Close all active terminal tabs" onClick={() => onRequestCloseAllTabs?.()} />
  ),
}));
vi.mock('./components/terminal/TerminalGrid', () => ({ TerminalGrid: () => null }));
vi.mock('./components/layout/StatusBar', () => ({ StatusBar: () => null }));
vi.mock('./components/sidebar/WorktreeSidebar', () => ({ WorktreeSidebar: () => null }));
vi.mock('./components/diff/DiffViewerModal', () => ({ DiffViewerModal: () => null }));
vi.mock('./components/modals/CreateWorktreeModal', () => ({ CreateWorktreeModal: () => null }));
vi.mock('./components/modals/OpenTerminalModal', () => ({ OpenTerminalModal: () => null }));
vi.mock('./components/editor/EditorWorkspace', () => ({ EditorWorkspace: () => null }));
afterEach(() => vi.useRealTimers());

it('does not rerender the app shell for profile discovery, tab renames or unrelated Git state', async () => {
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useTerminalStore.setState({
    ...useTerminalStore.getInitialState(),
    sessions: [
      {
        id: 'one',
        title: 'One',
        shell: 'cmd.exe',
        cwd: 'C:/repo',
        worktree_id: null,
        cols: 80,
        rows: 24,
        pid: null,
        is_agent: false,
        agent_type: null,
      },
    ],
    activeSessionId: 'one',
  });
  useEditorStore.setState(useEditorStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  const onRender = vi.fn();
  await act(async () => {
    render(
      <React.Profiler id="workspace" onRender={onRender}>
        <App />
      </React.Profiler>
    );
  });
  onRender.mockClear();
  act(() => {
    useTerminalStore.setState({ profiles: [], defaultProfileId: 'changed' });
    useTerminalStore.getState().renameSession('one', 'Renamed');
    useWorktreeStore.setState({ statusRevision: 42, error: 'unrelated' });
  });
  expect(onRender).not.toHaveBeenCalled();
});

it('shows the Editor tab only while files are open and returns to Terminal after the last close', async () => {
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  useEditorStore.setState(useEditorStore.getInitialState());
  const { queryByRole } = render(<App />);
  expect(queryByRole('button', { name: /^Editor/ })).toBeNull();
  const doc = {
    id: 'c:/repo/a.ts',
    root: 'C:/repo',
    path: 'a.ts',
    content: 'x',
    savedContent: 'x',
    revision: 'v1',
    line_ending: 'LF' as const,
    has_bom: false,
    saving: false,
    error: null,
  };
  await act(async () =>
    useEditorStore.setState({ documents: [doc], activeDocumentId: doc.id, workspaceView: 'editor' })
  );
  expect(queryByRole('button', { name: /^Editor/ })).not.toBeNull();
  await act(async () => {
    useEditorStore.getState().closeFile(doc.id);
  });
  expect(queryByRole('button', { name: /^Editor/ })).toBeNull();
  expect(useEditorStore.getState().workspaceView).toBe('terminal');
});

it('pauses timed and focus refreshes while Diff is open and resumes after closing', async () => {
  vi.useFakeTimers();
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  render(<App />);
  await act(async () => {
    useWorktreeStore.setState({ repoPath: 'C:/A', autoGitStatus: true });
    useDiffStore.setState({ isOpen: true });
  });
  ipc.listWorktrees.mockClear();
  fireEvent.focus(window);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(ipc.listWorktrees).not.toHaveBeenCalled();
  await act(async () => useDiffStore.setState({ isOpen: false }));
  fireEvent.focus(window);
  await act(async () => {});
  expect(ipc.listWorktrees).toHaveBeenCalledWith('C:/A', true);
});

it('follows a branch switch on window focus even while Git auto-check is OFF', async () => {
  vi.useFakeTimers();
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  render(<App />);
  await act(async () => {
    useWorktreeStore.setState({
      repoPath: 'C:/A',
      autoGitStatus: false,
      worktrees: [worktree('main', 'C:/A')],
    });
  });
  ipc.readWorktreeBranches.mockClear();
  ipc.readWorktreeBranches.mockResolvedValue(['feat/switched']);
  ipc.listWorktrees.mockClear();

  await act(async () => {
    fireEvent.focus(window);
  });

  expect(ipc.readWorktreeBranches).toHaveBeenCalledWith(['C:/A']);
  expect(useWorktreeStore.getState().worktrees[0].branch).toBe('feat/switched');
  expect(ipc.listWorktrees).not.toHaveBeenCalled();
});

it('keeps the terminal workspace laid out without display:none while viewing the Editor tab', async () => {
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  const doc = {
    id: 'c:/repo/a.ts',
    root: 'C:/repo',
    path: 'a.ts',
    content: 'x',
    savedContent: 'x',
    revision: 'v1',
    line_ending: 'LF' as const,
    has_bom: false,
    saving: false,
    error: null,
  };
  useEditorStore.setState({
    ...useEditorStore.getInitialState(),
    documents: [doc],
    activeDocumentId: doc.id,
    workspaceView: 'editor',
  });

  const view = render(<App />);
  const hiddenWorkspace = view.container.querySelector('[inert]') as HTMLElement | null;
  expect(hiddenWorkspace).not.toBeNull();
  expect(hiddenWorkspace!.classList.contains('hidden')).toBe(false);
  expect(hiddenWorkspace!.classList.contains('invisible')).toBe(true);
  expect(hiddenWorkspace!.classList.contains('pointer-events-none')).toBe(true);
  expect(hiddenWorkspace!.hasAttribute('inert')).toBe(true);
});

it('confirms and waits for all active terminal tabs to close from the top-right close button', async () => {
  let resolveKill!: () => void;
  ipc.killTerminal.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resolveKill = resolve;
      })
  );
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  useEditorStore.setState(useEditorStore.getInitialState());
  useTerminalStore.setState({
    ...useTerminalStore.getInitialState(),
    sessions: [
      {
        id: 'one',
        title: 'One',
        shell: 'cmd.exe',
        cwd: 'C:/repo',
        worktree_id: null,
        cols: 80,
        rows: 24,
        pid: null,
        is_agent: false,
        agent_type: null,
      },
      {
        id: 'two',
        title: 'Two',
        shell: 'cmd.exe',
        cwd: 'C:/repo',
        worktree_id: null,
        cols: 80,
        rows: 24,
        pid: null,
        is_agent: false,
        agent_type: null,
        exited: true,
      },
    ],
    activeSessionId: 'one',
    primarySessionId: 'one',
  });

  render(<App />);

  fireEvent.click(screen.getByRole('button', { name: 'Close all active terminal tabs' }));
  expect(screen.getByRole('dialog', { name: 'Close all active tabs?' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Close all tabs' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Closing all tabs…' })).toBeTruthy());
  expect(ipc.killTerminal).toHaveBeenCalledTimes(1);
  expect(ipc.killTerminal).toHaveBeenCalledWith('one');
  expect(useTerminalStore.getState().sessions).toHaveLength(2);

  await act(async () => {
    resolveKill();
  });

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(useTerminalStore.getState().sessions).toHaveLength(0);
});

it('syncs the active repository with the active editor tab and restores terminal context on return', async () => {
  ipc.findGitRepo.mockImplementation(async (cwd: string) => cwd);
  ipc.listWorktrees.mockImplementation(async (root: string) => [worktree(root.split('/').pop()!, root)]);
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  useTerminalStore.setState({
    ...useTerminalStore.getInitialState(),
    sessions: [
      {
        id: 'term-1',
        title: 'One',
        shell: 'cmd.exe',
        cwd: 'C:/ProjectA',
        worktree_id: null,
        cols: 80,
        rows: 24,
        pid: null,
        is_agent: false,
        agent_type: null,
      },
    ],
    activeSessionId: 'term-1',
  });
  useEditorStore.setState({
    ...useEditorStore.getInitialState(),
    documents: [
      {
        id: 'c:/projecta/a.ts',
        root: 'C:/ProjectA',
        path: 'a.ts',
        content: 'a',
        savedContent: 'a',
        revision: 'v1',
        line_ending: 'LF',
        has_bom: false,
        saving: false,
        error: null,
      },
      {
        id: 'c:/projectb/b.ts',
        root: 'C:/ProjectB',
        path: 'b.ts',
        content: 'b',
        savedContent: 'b',
        revision: 'v1',
        line_ending: 'LF',
        has_bom: false,
        saving: false,
        error: null,
      },
    ],
    activeDocumentId: 'c:/projecta/a.ts',
    workspaceView: 'editor',
  });

  render(<App />);
  await waitFor(() => expect(useWorktreeStore.getState().repoPath).toBe('C:/ProjectA'));

  await act(async () => {
    useEditorStore.getState().activate('c:/projectb/b.ts');
  });
  await waitFor(() => expect(useWorktreeStore.getState().repoPath).toBe('C:/ProjectB'));
  expect(useWorktreeStore.getState().activeSessionCwd).toBe('C:/ProjectB');

  await act(async () => {
    useEditorStore.getState().setWorkspaceView('terminal');
  });
  await waitFor(() => expect(useWorktreeStore.getState().repoPath).toBe('C:/ProjectA'));
  expect(useWorktreeStore.getState().activeSessionCwd).toBe('C:/ProjectA');
});

it('routes push status events into the shared store', async () => {
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  usePushToRepoStore.setState(usePushToRepoStore.getInitialState());
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useDiffStore.setState(useDiffStore.getInitialState());
  useEditorStore.setState(useEditorStore.getInitialState());
  ipc.onPushToRepoStatus.mockClear();

  await act(async () => {
    render(<App />);
  });
  await waitFor(() => expect(ipc.onPushToRepoStatus).toHaveBeenCalled());

  const listener = ipc.onPushToRepoStatus.mock.calls[0][0];
  act(() => {
    usePushToRepoStore.setState({
      entries: {
        'c:/repo': {
          worktreePath: 'C:/Repo',
          worktreePathKey: 'c:/repo',
          worktreeId: null,
          branch: 'main',
          status: 'running',
          stage: 'generating',
          result: null,
          error: null,
          startedAt: 1,
          finishedAt: null,
        },
      },
    });
    listener({ worktreePath: 'C:/Repo', stage: 'pushing' });
  });

  expect(usePushToRepoStore.getState().entries['c:/repo'].stage).toBe('pushing');
});
