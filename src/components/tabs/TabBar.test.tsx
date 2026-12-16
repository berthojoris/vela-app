import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { pushEntry, session, worktree } from '../../test/helpers';

const ipc = vi.hoisted(() => ({ killTerminal: vi.fn() }));
vi.mock('../../lib/tauriIpc', () => ({ tauriIpc: ipc }));

import { TabBar } from './TabBar';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { useEditorStore } from '../../stores/useEditorStore';
import { usePushToRepoStore } from '../../stores/usePushToRepoStore';
import { useWorktreeStore } from '../../stores/useWorktreeStore';

const openTabBar = () => render(<TabBar onOpenTerminalModal={() => {}} />);

beforeEach(() => {
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useEditorStore.setState(useEditorStore.getInitialState());
  usePushToRepoStore.setState(usePushToRepoStore.getInitialState());
  useWorktreeStore.setState(useWorktreeStore.getInitialState());
  ipc.killTerminal.mockReset();
  ipc.killTerminal.mockResolvedValue(undefined);
  useTerminalStore.setState({
    sessions: [session('alpha')],
    activeSessionId: 'alpha',
    primarySessionId: 'alpha',
  });
});

it('asks for confirmation before killing a running terminal', async () => {
  openTabBar();

  fireEvent.click(screen.getByRole('button', { name: 'Close alpha tab' }));

  expect(screen.getByRole('dialog', { name: 'Close a running terminal?' })).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Keep open' })).toBe(document.activeElement));
  expect(ipc.killTerminal).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Close terminal' }));

  await waitFor(() => expect(ipc.killTerminal).toHaveBeenCalledWith('alpha'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(useTerminalStore.getState().sessions).toHaveLength(0);
});

it('keeps the terminal alive when the confirmation is cancelled', () => {
  openTabBar();

  fireEvent.click(screen.getByRole('button', { name: 'Close alpha tab' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep open' }));

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(ipc.killTerminal).not.toHaveBeenCalled();
  expect(useTerminalStore.getState().sessions).toHaveLength(1);
});

it('cancels the pending close with Escape', () => {
  openTabBar();

  fireEvent.click(screen.getByRole('button', { name: 'Close alpha tab' }));
  fireEvent.keyDown(window, { key: 'Escape' });

  expect(screen.queryByRole('dialog')).toBeNull();
  expect(ipc.killTerminal).not.toHaveBeenCalled();
});

it('confirms Ctrl+W instead of closing the active tab immediately', () => {
  openTabBar();

  fireEvent.keyDown(window, { key: 'w', ctrlKey: true });

  expect(screen.getByRole('dialog', { name: 'Close a running terminal?' })).toBeTruthy();
  expect(ipc.killTerminal).not.toHaveBeenCalled();
});

it('closes a session whose process already exited without asking', async () => {
  useTerminalStore.setState({
    sessions: [{ ...session('alpha'), exited: true }],
    activeSessionId: 'alpha',
    primarySessionId: 'alpha',
  });
  openTabBar();

  fireEvent.click(screen.getByRole('button', { name: 'Close alpha tab' }));

  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(useTerminalStore.getState().sessions).toHaveLength(0));
  expect(ipc.killTerminal).not.toHaveBeenCalled();
});

it('keeps the tab strip horizontally scrollable without vertical overflow', () => {
  openTabBar();

  const strip = screen.getByTestId('terminal-tab-strip');
  expect(strip.className).toContain('overflow-x-auto');
  expect(strip.className).toContain('overflow-y-hidden');
  expect(strip.parentElement?.className).toContain('h-11');
});

it('scrolls the tab strip right on wheel down and left on wheel up when overflowing', () => {
  openTabBar();
  const strip = screen.getByTestId('terminal-tab-strip');
  Object.defineProperty(strip, 'scrollWidth', { value: 900, configurable: true });
  Object.defineProperty(strip, 'clientWidth', { value: 300, configurable: true });

  const downEvent = new WheelEvent('wheel', { deltaY: 120, cancelable: true });
  strip.dispatchEvent(downEvent);
  expect(downEvent.defaultPrevented).toBe(true);
  expect(strip.scrollLeft).toBe(120);

  const farDownEvent = new WheelEvent('wheel', { deltaY: 1000, cancelable: true });
  strip.dispatchEvent(farDownEvent);
  expect(strip.scrollLeft).toBe(600);

  const upEvent = new WheelEvent('wheel', { deltaY: -150, cancelable: true });
  strip.dispatchEvent(upEvent);
  expect(upEvent.defaultPrevented).toBe(true);
  expect(strip.scrollLeft).toBe(450);

  const farUpEvent = new WheelEvent('wheel', { deltaY: -1000, cancelable: true });
  strip.dispatchEvent(farUpEvent);
  expect(strip.scrollLeft).toBe(0);
});

it('supports line-mode wheel events and ignores non-overflowing or horizontal-dominant wheel events', () => {
  openTabBar();
  const strip = screen.getByTestId('terminal-tab-strip');

  // Non-overflowing strip should not intercept wheel events.
  Object.defineProperty(strip, 'scrollWidth', { value: 300, configurable: true });
  Object.defineProperty(strip, 'clientWidth', { value: 300, configurable: true });
  const noOverflowEvent = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
  strip.dispatchEvent(noOverflowEvent);
  expect(noOverflowEvent.defaultPrevented).toBe(false);
  expect(strip.scrollLeft).toBe(0);

  // Overflowing strip: line mode scales deltaY, horizontal-dominant is left to native scroll.
  Object.defineProperty(strip, 'scrollWidth', { value: 900, configurable: true });
  const lineEvent = new WheelEvent('wheel', {
    deltaY: 3,
    deltaMode: WheelEvent.DOM_DELTA_LINE,
    cancelable: true,
  });
  strip.dispatchEvent(lineEvent);
  expect(lineEvent.defaultPrevented).toBe(true);
  expect(strip.scrollLeft).toBe(48);

  const horizontalEvent = new WheelEvent('wheel', {
    deltaX: 80,
    deltaY: 10,
    cancelable: true,
  });
  strip.dispatchEvent(horizontalEvent);
  expect(horizontalEvent.defaultPrevented).toBe(false);
  expect(strip.scrollLeft).toBe(48);
});

it('highlights the active tab with soft green styling', () => {
  useTerminalStore.setState({
    sessions: [session('alpha'), session('beta')],
    activeSessionId: 'alpha',
    primarySessionId: 'alpha',
  });
  openTabBar();

  const alphaTab = screen.getByText('alpha').closest('[draggable]')!;
  const betaTab = screen.getByText('beta').closest('[draggable]')!;

  expect(alphaTab.className).toContain('bg-orca-emerald/15');
  expect(alphaTab.className).toContain('border-orca-emerald/45');
  expect(betaTab.className).not.toContain('bg-orca-emerald/15');
});

it('renders Close all button at the far left of split controls with a red border', () => {
  const onRequestCloseAllTabs = vi.fn();
  render(<TabBar onOpenTerminalModal={() => {}} onRequestCloseAllTabs={onRequestCloseAllTabs} />);

  const closeAllButton = screen.getByRole('button', { name: 'Close all active terminal tabs' });
  const singlePaneButton = screen.getByTitle('Single Pane');
  const controlsGroup = singlePaneButton.parentElement!;

  expect(controlsGroup.firstElementChild).toBe(closeAllButton);
  expect(closeAllButton.className).toContain('border-orca-rose');
  expect(closeAllButton.hasAttribute('disabled')).toBe(false);

  fireEvent.click(closeAllButton);
  expect(onRequestCloseAllTabs).toHaveBeenCalledTimes(1);
});

it('disables Close all button when there are no active sessions', () => {
  useTerminalStore.setState({ sessions: [], activeSessionId: null, primarySessionId: null });
  openTabBar();

  const closeAllButton = screen.getByRole('button', { name: 'Close all active terminal tabs' });
  expect(closeAllButton.hasAttribute('disabled')).toBe(true);
});

it('ignores Ctrl+Tab and Ctrl+1..9 while Editor view is active and handles them in Terminal view', () => {
  useTerminalStore.setState({
    sessions: [session('alpha'), session('beta')],
    activeSessionId: 'alpha',
    primarySessionId: 'alpha',
  });
  useEditorStore.setState({ workspaceView: 'editor' });
  openTabBar();

  fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
  fireEvent.keyDown(window, { key: '2', ctrlKey: true });
  expect(useTerminalStore.getState().activeSessionId).toBe('alpha');

  useEditorStore.setState({ workspaceView: 'terminal' });
  fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
  expect(useTerminalStore.getState().activeSessionId).toBe('beta');

  fireEvent.keyDown(window, { key: '1', ctrlKey: true });
  expect(useTerminalStore.getState().activeSessionId).toBe('alpha');
});

it('shows per-tab push progress and finished status while switching tabs', () => {
  useWorktreeStore.setState({
    worktrees: [worktree('wt-a', 'C:/a'), worktree('wt-b', 'C:/b'), worktree('wt-c', 'C:/c')],
  });
  useTerminalStore.setState({
    sessions: [
      { ...session('alpha'), worktree_id: 'wt-a' },
      { ...session('beta'), worktree_id: 'wt-b' },
      { ...session('gamma'), worktree_id: 'wt-c' },
    ],
    activeSessionId: 'alpha',
    primarySessionId: 'alpha',
  });
  usePushToRepoStore.setState({
    entries: {
      'c:/a': pushEntry({
        worktreePath: 'C:/a',
        worktreeId: 'wt-a',
        branch: 'a',
        status: 'running',
        stage: 'generating',
      }),
      'c:/b': pushEntry({
        worktreePath: 'C:/b',
        worktreeId: 'wt-b',
        branch: 'b',
        status: 'success',
        stage: null,
        result: { commit_message: 'feat: beta', branch: 'b', output: '' },
        finishedAt: 2,
      }),
      'c:/c': pushEntry({
        worktreePath: 'C:/c',
        worktreeId: 'wt-c',
        branch: 'c',
        status: 'error',
        stage: null,
        error: 'Codex login required',
        finishedAt: 3,
      }),
    },
  });

  openTabBar();

  expect(screen.getByTestId('push-status-alpha').textContent).toBe('MSG');
  expect(screen.getByTestId('push-status-beta').textContent).toBe('DONE');
  expect(screen.getByTestId('push-status-gamma').textContent).toBe('FAIL');
  expect(screen.getByTestId('push-status-beta').getAttribute('title')).toBe('Pushed to b: feat: beta');
  expect(screen.getByTestId('push-status-gamma').getAttribute('title')).toBe('Push failed: Codex login required');

  fireEvent.click(screen.getByText('beta'));
  expect(useTerminalStore.getState().activeSessionId).toBe('beta');
  expect(screen.getByTestId('push-status-alpha').textContent).toBe('MSG');
  expect(screen.getByTestId('push-status-beta').textContent).toBe('DONE');
  expect(screen.getByTestId('push-status-gamma').textContent).toBe('FAIL');

  act(() => usePushToRepoStore.getState().setStage('C:/a', 'pushing'));
  expect(screen.getByTestId('push-status-alpha').textContent).toBe('PUSH');
});

it('shows the same push on every tab in the same worktree', () => {
  useWorktreeStore.setState({ worktrees: [worktree('wt-shared', 'C:/shared')] });
  useTerminalStore.setState({
    sessions: [
      { ...session('alpha'), worktree_id: 'wt-shared' },
      { ...session('beta'), cwd: 'C:/shared/src' },
    ],
    activeSessionId: 'alpha',
    primarySessionId: 'alpha',
  });
  usePushToRepoStore.setState({
    entries: {
      'c:/shared': pushEntry({
        worktreePath: 'C:/shared',
        worktreeId: 'wt-shared',
        branch: 'main',
        status: 'running',
        stage: 'pushing',
      }),
    },
  });

  openTabBar();
  expect(screen.getByTestId('push-status-alpha').textContent).toBe('PUSH');
  expect(screen.getByTestId('push-status-beta').textContent).toBe('PUSH');
});

it('shows a push for a tab outside the active repository', () => {
  useWorktreeStore.setState({ worktrees: [] });
  useTerminalStore.setState({
    sessions: [{ ...session('delta'), worktree_id: 'wt-other', cwd: 'D:/other' }],
    activeSessionId: 'delta',
    primarySessionId: 'delta',
  });
  usePushToRepoStore.setState({
    entries: {
      'd:/other': pushEntry({
        worktreePath: 'D:/other',
        worktreeId: 'wt-other',
        branch: 'main',
        status: 'running',
        stage: 'generating',
      }),
    },
  });

  openTabBar();
  expect(screen.getByTestId('push-status-delta').textContent).toBe('MSG');
});
