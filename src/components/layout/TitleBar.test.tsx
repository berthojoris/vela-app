import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TitleBar } from './TitleBar';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { useWorktreeStore } from '../../stores/useWorktreeStore';
import { useEditorStore } from '../../stores/useEditorStore';

const ipc = vi.hoisted(() => ({
  isWindowMaximized: vi.fn(async () => false),
  onWindowResized: vi.fn(async () => () => {}),
  onAppCloseRequested: vi.fn(async (_cb: () => void) => () => {}),
  toggleMaximize: vi.fn(async () => true),
  closeWindow: vi.fn(async () => {}),
  openDirectoryInExplorer: vi.fn(async () => {}),
}));
vi.mock('../../lib/tauriIpc', () => ({ tauriIpc: ipc }));
beforeEach(() => {
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  useEditorStore.setState(useEditorStore.getInitialState());
  ipc.toggleMaximize.mockClear();
  ipc.isWindowMaximized.mockReset();
  ipc.isWindowMaximized.mockResolvedValue(false);
  ipc.closeWindow.mockClear();
  ipc.onAppCloseRequested.mockClear();
  ipc.openDirectoryInExplorer.mockClear();
});

it('asks for confirmation before closing the app', async () => {
  render(<TitleBar />);

  fireEvent.click(screen.getByTitle('Close'));
  const dialog = await screen.findByRole('dialog', { name: /Quit Vela\?/ });
  expect(ipc.closeWindow).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Keep open' }));
  expect(ipc.closeWindow).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(dialog).toBeTruthy();

  fireEvent.click(screen.getByTitle('Close'));
  fireEvent.click(await screen.findByRole('button', { name: 'Quit Vela' }));
  await waitFor(() => expect(ipc.closeWindow).toHaveBeenCalledWith(false, true));
});

it('opens the quit dialog when the backend reports a blocked close', async () => {
  render(<TitleBar />);
  expect(screen.queryByRole('dialog')).toBeNull();

  await ipc.onAppCloseRequested.mock.calls[0][0]();
  expect(await screen.findByRole('dialog', { name: /Quit Vela\?/ })).toBeTruthy();
});

it('ignores double-clicks on window controls, including SVG children', async () => {
  render(<TitleBar />);
  fireEvent.doubleClick(screen.getByTitle('Minimize').querySelector('svg')!);
  fireEvent.doubleClick(screen.getByTitle('Maximize'));
  fireEvent.doubleClick(screen.getByTitle('Close'));
  expect(ipc.toggleMaximize).not.toHaveBeenCalled();
  fireEvent.doubleClick(screen.getByText('Vela'));
  await waitFor(() => expect(ipc.toggleMaximize).toHaveBeenCalledTimes(1));
});

it('keeps window control buttons flush with the top-right edge and uses macOS terminal badge colors', () => {
  const { container } = render(<TitleBar />);
  const header = container.querySelector('header')!;
  expect(header.className).toContain('pr-0');

  const controlsGroup = screen.getByRole('group', { name: 'Window controls' });
  expect(controlsGroup.className).toContain('h-full');
  expect(controlsGroup.className).toContain('items-stretch');

  const minimizeBtn = screen.getByTitle('Minimize');
  const maximizeBtn = screen.getByTitle('Maximize');
  const closeBtn = screen.getByTitle('Close');

  for (const btn of [minimizeBtn, maximizeBtn, closeBtn]) {
    expect(btn.className).toContain('h-full');
    expect(btn.className).toContain('rounded-none');
  }

  expect(minimizeBtn.querySelector('span')?.className).toContain('bg-[#FEBC2E]');
  expect(maximizeBtn.querySelector('span')?.className).toContain('bg-[#28C840]');
  expect(closeBtn.querySelector('span')?.className).toContain('bg-[#FF5F57]');
});

it('keeps every drag region disabled while the window is maximized', async () => {
  ipc.isWindowMaximized.mockResolvedValue(true);
  const { container } = render(<TitleBar />);
  const header = container.querySelector('header')!;

  // Unknown native state is treated as "do not drag" so a maximized startup window
  // can never be pulled out of maximize mode before the first state read resolves.
  expect(header.getAttribute('data-tauri-drag-region')).toBe('false');

  await waitFor(() => expect(screen.getByTitle('Restore Down')).toBeTruthy());
  const dragRegions = [header, ...Array.from(header.querySelectorAll('[data-tauri-drag-region]'))];
  expect(dragRegions.length).toBeGreaterThan(1);
  for (const region of dragRegions) {
    expect(region.getAttribute('data-tauri-drag-region')).toBe('false');
  }
});

it('enables dragging only when the window is restored', async () => {
  const { container } = render(<TitleBar />);
  const header = container.querySelector('header')!;

  await waitFor(() => expect(header.getAttribute('data-tauri-drag-region')).toBe('true'));

  fireEvent.click(screen.getByTitle('Maximize'));
  await waitFor(() => expect(header.getAttribute('data-tauri-drag-region')).toBe('false'));
  expect(screen.getByTitle('Restore Down')).toBeTruthy();
});

it('displays the active editor root in Editor view even when a terminal has a different non-Git cwd', () => {
  useTerminalStore.setState({
    sessions: [
      {
        id: 't1',
        title: 'One',
        shell: 'cmd.exe',
        cwd: 'C:/TerminalOnly',
        worktree_id: null,
        cols: 80,
        rows: 24,
        pid: null,
        is_agent: false,
        agent_type: null,
      },
    ],
    activeSessionId: 't1',
  });
  useEditorStore.setState({
    documents: [
      {
        id: 'c:/editorproject/a.ts',
        root: 'C:/EditorProject',
        path: 'a.ts',
        content: '',
        savedContent: '',
        revision: 'v1',
        line_ending: 'LF',
        has_bom: false,
        saving: false,
        error: null,
      },
    ],
    activeDocumentId: 'c:/editorproject/a.ts',
    workspaceView: 'editor',
  });

  render(<TitleBar />);
  expect(screen.getByTitle('C:\\EditorProject')).toBeTruthy();
  expect(screen.queryByTitle('C:\\TerminalOnly')).toBeNull();
});

it('opens the displayed directory in File Explorer from the header action button', async () => {
  useWorktreeStore.setState({ repoPath: 'C:/Repo/Vela' });
  render(<TitleBar />);

  const openDirButton = screen.getByRole('button', { name: 'Open directory in File Explorer' });
  expect(openDirButton.getAttribute('title')).toBe('Open in File Explorer: C:/Repo/Vela');
  fireEvent.click(openDirButton);
  await waitFor(() => expect(ipc.openDirectoryInExplorer).toHaveBeenCalledWith('C:/Repo/Vela'));
});

it('hides the Open directory button when no directory is active', () => {
  render(<TitleBar />);
  expect(screen.queryByRole('button', { name: 'Open directory in File Explorer' })).toBeNull();
});
