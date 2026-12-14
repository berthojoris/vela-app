import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred, session } from '../test/helpers';

const ipc = vi.hoisted(() => ({ spawnTerminal: vi.fn(), killTerminal: vi.fn(), getShellProfiles: vi.fn() }));
vi.mock('../lib/tauriIpc', () => ({ tauriIpc: ipc }));
import { useTerminalStore as store } from './useTerminalStore';

beforeEach(() => {
  store.setState(store.getInitialState());
  ipc.spawnTerminal.mockReset();
  ipc.killTerminal.mockReset();
  store.setState({
    sessions: [session('one'), session('two'), session('three')],
    activeSessionId: 'one',
    primarySessionId: 'one',
  });
});

it('coalesces slow shell discovery requests and permits a later refresh', async () => {
  const pending = deferred<[]>();
  ipc.getShellProfiles.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValue([]);
  const first = store.getState().fetchProfiles();
  const callers = Array.from({ length: 20 }, () => store.getState().fetchProfiles());
  expect(callers.every((promise) => promise === first)).toBe(true);
  expect(ipc.getShellProfiles).toHaveBeenCalledTimes(1);
  pending.resolve([]);
  await Promise.all([first, ...callers]);
  await store.getState().fetchProfiles();
  expect(ipc.getShellProfiles).toHaveBeenCalledTimes(2);
});

describe('stable terminal panes', () => {
  it('does not reorder panes when selecting the current split mode again', () => {
    store.getState().setSplitMode('vertical');
    store.getState().setActiveSession('two');
    store.getState().setSplitMode('vertical');
    expect(store.getState().primarySessionId).toBe('one');
    expect(store.getState().secondarySessionId).toBe('two');
  });
  it('focuses the second pane without swapping or hiding either pane', () => {
    store.getState().setSplitMode('vertical');
    store.getState().setActiveSession('two');
    expect(store.getState().activeSessionId).toBe('two');
    expect(store.getState().primarySessionId).toBe('one');
    expect(store.getState().secondarySessionId).toBe('two');
    expect(store.getState().splitMode).toBe('vertical');
  });
  it('repairs the pane invariant when closing the primary tab', async () => {
    ipc.killTerminal.mockResolvedValue(undefined);
    store.getState().setSplitMode('horizontal');
    await store.getState().closeSession('one');
    const state = store.getState();
    expect(state.primarySessionId).not.toBe(state.secondarySessionId);
    expect(state.sessions.some((item) => item.id === state.activeSessionId)).toBe(true);
  });
  it('retains the tab when backend termination fails', async () => {
    ipc.killTerminal.mockRejectedValue('Access denied');
    await expect(store.getState().closeSession('one')).rejects.toBe('Access denied');
    expect(store.getState().sessions).toHaveLength(3);
  });
  it('does not send input or kill an already exited process when closing its tab', async () => {
    store.getState().markSessionExited('one');
    await store.getState().closeSession('one');
    expect(ipc.killTerminal).not.toHaveBeenCalled();
  });
  it('ignores nonexistent selections and clears explicit worktree association after cd', () => {
    store.getState().setActiveSession('missing');
    expect(store.getState().activeSessionId).toBe('one');
    store.setState({ sessions: [{ ...session('one'), worktree_id: 'old' }] });
    store.getState().updateSessionCwd('one', 'C:/new');
    expect(store.getState().sessions[0].worktree_id).toBeNull();
  });
  it('reorders tabs without touching the active pane', () => {
    store.getState().reorderSessions('three', 'one');
    expect(store.getState().sessions.map((item) => item.id)).toEqual(['three', 'one', 'two']);
    expect(store.getState().activeSessionId).toBe('one');
  });
  it('ignores drags that reference removed or identical tabs', () => {
    store.getState().reorderSessions('one', 'one');
    store.getState().reorderSessions('missing', 'two');
    expect(store.getState().sessions.map((item) => item.id)).toEqual(['one', 'two', 'three']);
  });
});

describe('safe launch defaults', () => {
  it('never inherits PowerShell arguments for an unrelated custom binary', async () => {
    store.setState({
      profiles: [
        {
          id: 'pwsh',
          name: 'PowerShell',
          executable: 'pwsh.exe',
          args: ['-NoLogo'],
          is_agent: false,
          agent_type: null,
        },
      ],
    });
    ipc.spawnTerminal.mockImplementation(async (params) => ({ ...session(params.id), shell: params.shell }));
    await store.getState().createSession({ shell: 'claude', isAgent: true });
    expect(ipc.spawnTerminal.mock.calls[0][0].args).toEqual([]);
  });
  it('keeps a PowerShell tab from inheriting an agent profile that shares its executable', async () => {
    store.setState({
      profiles: [
        {
          id: 'agent-opencode',
          name: 'OpenCode',
          executable: 'powershell.exe',
          args: ['-NoLogo', '-NoExit', '-Command', 'opencode'],
          is_agent: true,
          agent_type: 'open_code',
        },
        {
          id: 'powershell',
          name: 'Windows PowerShell',
          executable: 'powershell.exe',
          args: ['-NoLogo'],
          is_agent: false,
          agent_type: null,
        },
      ],
    });
    ipc.spawnTerminal.mockImplementation(async (params) => ({ ...session(params.id), shell: params.shell }));
    await store
      .getState()
      .createSession({ shell: 'powershell.exe', args: ['-NoLogo'], isAgent: false, agentType: null });
    await store.getState().createSession({ shell: 'powershell.exe' });
    for (const [params] of ipc.spawnTerminal.mock.calls) {
      expect(params.agentType).toBeNull();
      expect(params.isAgent).toBe(false);
      expect(params.args).toEqual(['-NoLogo']);
    }
  });
  it('does not insert a phantom session after failed startup', async () => {
    ipc.spawnTerminal.mockRejectedValue('Directory missing');
    await expect(store.getState().createSession()).rejects.toBe('Directory missing');
    expect(store.getState().sessions).toHaveLength(3);
  });
  it('preserves sessions created concurrently', async () => {
    const a = deferred<ReturnType<typeof session>>();
    ipc.spawnTerminal.mockReturnValueOnce(a.promise).mockResolvedValueOnce(session('new-b'));
    const pending = store.getState().createSession();
    await store.getState().createSession();
    a.resolve(session('new-a'));
    await pending;
    expect(store.getState().sessions).toHaveLength(5);
  });
  it('closes all sessions, waits for every running kill, and resets split state', async () => {
    const d1 = deferred<void>();
    const d2 = deferred<void>();
    ipc.killTerminal.mockReturnValueOnce(d1.promise).mockReturnValueOnce(d2.promise);
    store.setState({
      sessions: [session('a'), { ...session('b'), exited: true }, session('c')],
      activeSessionId: 'a',
      primarySessionId: 'a',
      secondarySessionId: 'c',
      splitMode: 'vertical',
    });

    let settled = false;
    const pending = store
      .getState()
      .closeAllSessions()
      .then(() => {
        settled = true;
      });

    expect(ipc.killTerminal).toHaveBeenCalledTimes(2);
    expect(ipc.killTerminal).toHaveBeenCalledWith('a');
    expect(ipc.killTerminal).toHaveBeenCalledWith('c');
    expect(settled).toBe(false);

    d1.resolve(undefined);
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(store.getState().sessions).toHaveLength(3);

    d2.resolve(undefined);
    await pending;
    expect(settled).toBe(true);
    expect(store.getState().sessions).toHaveLength(0);
    expect(store.getState().activeSessionId).toBeNull();
    expect(store.getState().primarySessionId).toBeNull();
    expect(store.getState().secondarySessionId).toBeNull();
    expect(store.getState().splitMode).toBe('none');
  });
  it('retains only sessions that fail to terminate during closeAllSessions', async () => {
    ipc.killTerminal.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('taskkill failed'));
    store.setState({
      sessions: [session('a'), session('b')],
      activeSessionId: 'a',
      primarySessionId: 'a',
    });

    await expect(store.getState().closeAllSessions()).rejects.toThrow('taskkill failed');
    expect(store.getState().sessions.map((s) => s.id)).toEqual(['b']);
    expect(store.getState().activeSessionId).toBe('b');
  });
});
