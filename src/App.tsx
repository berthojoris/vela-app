import { useShallow } from 'zustand/react/shallow';
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { TitleBar } from './components/layout/TitleBar';
import { TabBar } from './components/tabs/TabBar';
import { TerminalGrid } from './components/terminal/TerminalGrid';
import { StatusBar } from './components/layout/StatusBar';
import { IdeLauncherButtons } from './components/layout/IdeLauncherButtons';
import { WorktreeSidebar } from './components/sidebar/WorktreeSidebar';
import { DiffViewerModal } from './components/diff/DiffViewerModal';
import { CreateWorktreeModal } from './components/modals/CreateWorktreeModal';
import { OpenTerminalModal } from './components/modals/OpenTerminalModal';
import { CloseAllTabsModal } from './components/modals/CloseAllTabsModal';
import { NoticeRegion } from './components/common/NoticeRegion';
import { useNoticeStore } from './stores/useNoticeStore';
import { tauriIpc } from './lib/tauriIpc';
import { useTerminalStore } from './stores/useTerminalStore';
import { useWorktreeStore } from './stores/useWorktreeStore';
import { usePushToRepoStore } from './stores/usePushToRepoStore';
import { useDiffStore } from './stores/useDiffStore';
import { EditorWorkspace } from './components/editor/EditorWorkspace';
import { selectActiveEditorRoot, useEditorStore } from './stores/useEditorStore';
import { Files, Terminal } from 'lucide-react';
import { Codicon } from './components/icons/FileIcons';
const SettingsModal = lazy(() =>
  import('./components/modals/SettingsModal').then((module) => ({ default: module.SettingsModal }))
);

export const App: React.FC = () => {
  const [isCreateWorktreeOpen, setIsCreateWorktreeOpen] = useState(false);
  const [isOpenTerminalModalOpen, setIsOpenTerminalModalOpen] = useState(false);
  const [modalInitialProfileId, setModalInitialProfileId] = useState<string | undefined>(undefined);
  const [isCloseAllModalOpen, setIsCloseAllModalOpen] = useState(false);
  const [isClosingAllTabs, setIsClosingAllTabs] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const closingAllGuardRef = useRef(false);
  const fetchProfiles = useTerminalStore((state) => state.fetchProfiles);
  const sessionCount = useTerminalStore((state) => state.sessions.length);
  const activeSessionCwd = useTerminalStore(
    (state) => state.sessions.find((session) => session.id === state.activeSessionId)?.cwd
  );
  const { initRepo, syncWithSession, refreshWorktrees, refreshWorktreeBranches, autoGitStatus } = useWorktreeStore(
    useShallow((state) => ({
      initRepo: state.initRepo,
      syncWithSession: state.syncWithSession,
      refreshWorktrees: state.refreshWorktrees,
      refreshWorktreeBranches: state.refreshWorktreeBranches,
      autoGitStatus: state.autoGitStatus,
    }))
  );
  const isDiffOpen = useDiffStore((state) => state.isOpen);
  const workspaceView = useEditorStore((state) => state.workspaceView);
  const activeEditorRoot = useEditorStore(selectActiveEditorRoot);
  const editorDocumentCount = useEditorStore((state) => state.documents.length);
  const setWorkspaceView = useEditorStore((state) => state.setWorkspaceView);

  const handleOpenTerminalModal = (profileId?: string) => {
    setWorkspaceView('terminal');
    setModalInitialProfileId(profileId);
    setIsOpenTerminalModalOpen(true);
  };

  const handleConfirmCloseAllTabs = async () => {
    if (closingAllGuardRef.current) return;
    closingAllGuardRef.current = true;
    setIsClosingAllTabs(true);
    try {
      await useTerminalStore.getState().closeAllSessions();
    } catch (error) {
      useNoticeStore.getState().report('Unable to close all terminal tabs', error);
    } finally {
      closingAllGuardRef.current = false;
      setIsClosingAllTabs(false);
      setIsCloseAllModalOpen(false);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === ',') {
        if (document.querySelector('[aria-modal="true"]')) return;
        event.preventDefault();
        event.stopPropagation();
        setIsSettingsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  useEffect(() => {
    // 1. Fetch available shells and agents
    fetchProfiles();

    // 2. Ensure initial worktree panel is empty with no leftover history
    initRepo();
  }, [fetchProfiles, initRepo]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void tauriIpc
      .onAppError((message) => useNoticeStore.getState().report('Vela', message))
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => useNoticeStore.getState().report('Unable to subscribe to application errors', error));
    const handleRejection = (event: PromiseRejectionEvent) =>
      useNoticeStore.getState().report('An operation could not finish', event.reason);
    const handleError = (event: ErrorEvent) =>
      useNoticeStore.getState().report('An interface operation failed', event.error ?? event.message);
    window.addEventListener('unhandledrejection', handleRejection);
    window.addEventListener('error', handleError);
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener('unhandledrejection', handleRejection);
      window.removeEventListener('error', handleError);
    };
  }, []);

  // Push status events can arrive for any worktree, so listen once at the app shell
  // instead of inside the sidebar panel that may unmount on a tab switch.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void tauriIpc
      .onPushToRepoStatus((event) => {
        usePushToRepoStore.getState().setStage(event.worktreePath, event.stage);
      })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      })
      .catch((error) => useNoticeStore.getState().report('Unable to subscribe to push status', error));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Sync active worktree/repo whenever active terminal tab or active editor document changes
  useEffect(() => {
    if (activeEditorRoot) {
      syncWithSession({ cwd: activeEditorRoot });
    } else if (activeSessionCwd !== undefined) {
      syncWithSession({ cwd: activeSessionCwd });
    } else if (sessionCount === 0) {
      syncWithSession(null);
    }
  }, [activeEditorRoot, sessionCount, activeSessionCwd, syncWithSession]);

  // Auto-refresh worktrees periodically and on window focus (paused while modals are open or autoGitStatus is OFF)
  useEffect(() => {
    const handleFocus = () => {
      if (!isOpenTerminalModalOpen && !isCreateWorktreeOpen && !isDiffOpen && autoGitStatus) {
        refreshWorktrees(true);
      }
    };
    window.addEventListener('focus', handleFocus);

    const interval = setInterval(() => {
      if (!document.hidden && !isOpenTerminalModalOpen && !isCreateWorktreeOpen && !isDiffOpen && autoGitStatus) {
        refreshWorktrees(true);
      }
    }, 10000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      clearInterval(interval);
    };
  }, [isOpenTerminalModalOpen, isCreateWorktreeOpen, isDiffOpen, autoGitStatus, refreshWorktrees]);

  // Branch labels must follow `git switch`/`git checkout` even while Git auto-check is OFF:
  // the backend reads each worktree's HEAD file, so this poll spawns no Git process and does
  // not compete with Vela's own Git writes. It also keeps header/footer labels current while a
  // modal is open, and runs on focus for the case where the window was in the background.
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!document.hidden) await refreshWorktreeBranches();
      if (!disposed) timer = setTimeout(() => void poll(), 2000);
    };
    const check = () => {
      if (!document.hidden) void refreshWorktreeBranches();
    };
    timer = setTimeout(() => void poll(), 2000);
    window.addEventListener('focus', check);
    return () => {
      window.removeEventListener('focus', check);
      disposed = true;
      clearTimeout(timer);
    };
  }, [refreshWorktreeBranches]);

  return (
    <div className="h-screen w-screen flex flex-col bg-orca-darkest text-orca-text overflow-hidden select-none font-sans relative">
      {/* Frameless Top Window Bar */}
      <TitleBar />
      <NoticeRegion />

      {/* Main App Workspace */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left: Worktree Project Navigator */}
        <WorktreeSidebar onOpenCreateModal={() => setIsCreateWorktreeOpen(true)} />

        {/* Right: Terminal Multiplexer Area */}
        <div className="flex-1 flex flex-col overflow-hidden bg-orca-darkest relative">
          <div
            className="h-8 shrink-0 flex items-center gap-1 px-2 border-b border-orca-border bg-orca-darker text-[11px]"
            role="group"
            aria-label="Workspace view"
          >
            <button
              aria-pressed={workspaceView === 'terminal'}
              onClick={() => setWorkspaceView('terminal')}
              className={`h-6 px-2 rounded flex items-center gap-1.5 ${workspaceView === 'terminal' ? 'bg-orca-hover text-white' : 'text-orca-muted hover:text-white'}`}
            >
              <Terminal className="w-3 h-3" />
              Terminal
            </button>
            {/* The Editor tab only exists while at least one file is open */}
            {editorDocumentCount > 0 && (
              <button
                aria-pressed={workspaceView === 'editor'}
                onClick={() => setWorkspaceView('editor')}
                className={`h-6 px-2 rounded flex items-center gap-1.5 ${workspaceView === 'editor' ? 'bg-orca-hover text-white' : 'text-orca-muted hover:text-white'}`}
              >
                <Files className="w-3 h-3" />
                Editor<span className="text-orca-muted">{editorDocumentCount}</span>
              </button>
            )}
            <div className="ml-auto flex items-center gap-0.5 mr-1 shrink-0">
              <IdeLauncherButtons />
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                aria-label="Settings"
                title="Settings (Ctrl+,)"
                className="h-6 w-6 rounded flex items-center justify-center text-orca-muted hover:text-white hover:bg-orca-hover"
              >
                <Codicon name="settings-gear" className="text-[14px]" />
              </button>
            </div>
          </div>
          <EditorWorkspace />
          <div
            aria-hidden={workspaceView !== 'terminal' || undefined}
            inert={workspaceView !== 'terminal' || undefined}
            className={
              workspaceView === 'terminal'
                ? 'flex flex-col flex-1 min-h-0'
                : 'invisible pointer-events-none absolute inset-x-0 top-8 bottom-0 flex flex-col overflow-hidden'
            }
          >
            {/* Tab Navigation Bar with "+" Button & Split Toggles */}
            <TabBar
              onOpenTerminalModal={() => handleOpenTerminalModal()}
              onRequestCloseAllTabs={() => setIsCloseAllModalOpen(true)}
              isClosingAllTabs={isClosingAllTabs}
            />

            {/* Active Terminal Panes / Split Grid */}
            <div className="flex-1 relative overflow-hidden">
              <TerminalGrid
                onOpenCreateWorktree={() => setIsCreateWorktreeOpen(true)}
                onOpenTerminalModal={handleOpenTerminalModal}
                isWorkspaceActive={workspaceView === 'terminal'}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Native-style Status Bar at bottom */}
      <StatusBar />

      {/* Global Modals */}
      <OpenTerminalModal
        isOpen={isOpenTerminalModalOpen}
        initialProfileId={modalInitialProfileId}
        onClose={() => {
          setIsOpenTerminalModalOpen(false);
          setModalInitialProfileId(undefined);
        }}
      />
      <CreateWorktreeModal isOpen={isCreateWorktreeOpen} onClose={() => setIsCreateWorktreeOpen(false)} />
      <DiffViewerModal />
      {isSettingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal onClose={() => setIsSettingsOpen(false)} />
        </Suspense>
      )}
      {isCloseAllModalOpen && (
        <CloseAllTabsModal
          isOpen={isCloseAllModalOpen}
          isClosing={isClosingAllTabs}
          onCancel={() => {
            if (!isClosingAllTabs) setIsCloseAllModalOpen(false);
          }}
          onConfirm={() => void handleConfirmCloseAllTabs()}
        />
      )}
    </div>
  );
};

export default App;
