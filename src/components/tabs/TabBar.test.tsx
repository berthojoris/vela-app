import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { session } from '../../test/helpers';

const ipc = vi.hoisted(() => ({ killTerminal: vi.fn() }));
vi.mock('../../lib/tauriIpc', () => ({ tauriIpc: ipc }));

import { TabBar } from './TabBar';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { useEditorStore } from '../../stores/useEditorStore';

const openTabBar = () => render(<TabBar onOpenTerminalModal={() => {}} />);

beforeEach(() => {
  useTerminalStore.setState(useTerminalStore.getInitialState());
  useEditorStore.setState(useEditorStore.getInitialState());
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
