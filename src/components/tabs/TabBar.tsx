import { useShallow } from 'zustand/react/shallow';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { NewTabDropdown } from './NewTabDropdown';
import { TerminalIcon } from '../terminal/TerminalIcon';
import { X, Columns2, Rows2, Square } from 'lucide-react';
import { useNoticeStore } from '../../stores/useNoticeStore';
import { useEditorStore } from '../../stores/useEditorStore';
import { usePushToRepoStore } from '../../stores/usePushToRepoStore';
import { useWorktreeStore } from '../../stores/useWorktreeStore';
import { findPushEntryForSession, describePushBadge } from '../../lib/pushStatus';
import { CloseTerminalModal } from '../modals/CloseTerminalModal';
import { PushToRepoEntry } from '../../types';

interface TabBarProps {
  onOpenTerminalModal: () => void;
  onRequestCloseAllTabs?: () => void;
  isClosingAllTabs?: boolean;
}

export const TabBar: React.FC<TabBarProps> = ({
  onOpenTerminalModal,
  onRequestCloseAllTabs,
  isClosingAllTabs = false,
}) => {
  const {
    sessions,
    activeSessionId,
    secondarySessionId,
    splitMode,
    setActiveSession,
    closeSession,
    setSplitMode,
    renameSession,
    reorderSessions,
  } = useTerminalStore(
    useShallow((state) => ({
      sessions: state.sessions,
      activeSessionId: state.activeSessionId,
      secondarySessionId: state.secondarySessionId,
      splitMode: state.splitMode,
      setActiveSession: state.setActiveSession,
      closeSession: state.closeSession,
      setSplitMode: state.setSplitMode,
      renameSession: state.renameSession,
      reorderSessions: state.reorderSessions,
    }))
  );
  const pushEntries = usePushToRepoStore((state) => state.entries);
  const worktrees = useWorktreeStore((state) => state.worktrees);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [pendingCloseId, setPendingCloseId] = useState<string | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  const closeGuardRef = useRef(false);
  const tabStripRef = useRef<HTMLDivElement>(null);
  const pendingCloseSession = pendingCloseId
    ? (sessions.find((session) => session.id === pendingCloseId) ?? null)
    : null;

  const handleCloseSession = useCallback(
    async (id: string) => {
      try {
        await closeSession(id);
      } catch (err) {
        useNoticeStore.getState().report('Unable to close terminal', err);
      }
    },
    [closeSession]
  );

  // Ask before ending a live process; a tab whose process already exited closes straight away.
  const requestCloseSession = useCallback(
    (id: string) => {
      const session = sessions.find((candidate) => candidate.id === id);
      if (!session) return;
      if (session.exited) {
        void handleCloseSession(id);
        return;
      }
      setPendingCloseId(id);
    },
    [sessions, handleCloseSession]
  );

  const confirmCloseSession = useCallback(async () => {
    if (!pendingCloseId || closeGuardRef.current) return;
    closeGuardRef.current = true;
    setIsClosing(true);
    try {
      await handleCloseSession(pendingCloseId);
    } finally {
      closeGuardRef.current = false;
      setIsClosing(false);
      setPendingCloseId(null);
    }
  }, [pendingCloseId, handleCloseSession]);

  useEffect(() => {
    const strip = tabStripRef.current;
    if (!strip) return;

    const handleWheel = (e: WheelEvent) => {
      const maxScroll = strip.scrollWidth - strip.clientWidth;
      if (maxScroll <= 0 || e.deltaY === 0) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;

      let delta = e.deltaY;
      if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        delta *= 16;
      } else if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        delta *= strip.clientWidth;
      }

      e.preventDefault();
      strip.scrollLeft = Math.min(maxScroll, Math.max(0, strip.scrollLeft + delta));
    };

    strip.addEventListener('wheel', handleWheel, { passive: false });
    return () => strip.removeEventListener('wheel', handleWheel);
  }, []);

  // Global Ctrl+T / Ctrl+W / Ctrl+Tab / Ctrl+1..9 shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      if (key === 'tab') {
        if (useEditorStore.getState().workspaceView === 'editor') return;
        if (sessions.length < 2) return;
        e.preventDefault();
        e.stopPropagation();
        if (document.querySelector('[aria-modal="true"]')) return;
        const index = sessions.findIndex((session) => session.id === activeSessionId);
        const step = e.shiftKey ? -1 : 1;
        const next = (index < 0 ? 0 : index + step + sessions.length) % sessions.length;
        setActiveSession(sessions[next].id);
        return;
      }
      // Ctrl+1..9 jumps straight to the tab at that position.
      if (/^[1-9]$/.test(key)) {
        if (useEditorStore.getState().workspaceView === 'editor') return;
        const target = sessions[Number(key) - 1];
        if (!target) return;
        e.preventDefault();
        e.stopPropagation();
        if (document.querySelector('[aria-modal="true"]')) return;
        setActiveSession(target.id);
        return;
      }
      if (key !== 't' && key !== 'w') return;
      if (key === 'w' && useEditorStore.getState().workspaceView === 'editor') return;
      // Capture before xterm consumes the event; never send these app shortcuts
      // to the PTY or let WebView/Edge close a tab while a modal is open.
      e.preventDefault();
      e.stopPropagation();
      if (document.querySelector('[aria-modal="true"]')) return;
      if (key === 't') {
        onOpenTerminalModal();
      } else if (key === 'w') {
        if (activeSessionId) {
          requestCloseSession(activeSessionId);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [activeSessionId, onOpenTerminalModal, requestCloseSession, sessions, setActiveSession]);

  const handleStartRename = (id: string, currentTitle: string) => {
    setEditingId(id);
    setEditTitle(currentTitle);
  };

  const handleFinishRename = (id: string) => {
    if (editTitle.trim()) {
      renameSession(id, editTitle.trim());
    }
    setEditingId(null);
  };

  const pushBySession = new Map<string, PushToRepoEntry>();
  for (const session of sessions) {
    const entry = findPushEntryForSession(session, pushEntries, worktrees);
    if (entry) pushBySession.set(session.id, entry);
  }

  return (
    <div className="h-11 shrink-0 bg-orca-darker border-b border-orca-border flex items-center justify-between px-2 gap-2 select-none">
      {/* Left: Scrollable Tabs */}
      <div
        ref={tabStripRef}
        data-testid="terminal-tab-strip"
        className="flex items-center gap-1 overflow-x-auto overflow-y-hidden min-w-0 flex-1 h-full py-1"
      >
        {sessions.map((session) => {
          const isActive = session.id === activeSessionId;
          const isSecondary = session.id === secondarySessionId;
          const push = pushBySession.get(session.id);
          const pushBadge = push ? describePushBadge(push) : null;
          const tabTitle = [session.title, pushBadge?.title, session.exited ? 'Process completed' : null]
            .filter(Boolean)
            .join(' — ');

          return (
            <div
              key={session.id}
              onClick={() => setActiveSession(session.id)}
              onDoubleClick={() => handleStartRename(session.id, session.title)}
              draggable={editingId !== session.id}
              onDragStart={(e) => {
                setDraggedId(session.id);
                e.dataTransfer.effectAllowed = 'move';
                // Firefox refuses to start a drag without payload.
                e.dataTransfer.setData('text/plain', session.id);
              }}
              onDragOver={(e) => {
                if (!draggedId || draggedId === session.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (draggedId && draggedId !== session.id) reorderSessions(draggedId, session.id);
                setDraggedId(null);
              }}
              onDragEnd={() => setDraggedId(null)}
              title={tabTitle}
              className={`group h-7 px-2.5 rounded flex items-center gap-2 text-xs cursor-pointer transition-all border shrink-0 max-w-[210px] ${
                draggedId === session.id ? 'opacity-40' : ''
              } ${
                isActive
                  ? 'bg-orca-emerald/15 border-orca-emerald/45 text-emerald-100 font-medium'
                  : isSecondary
                    ? 'bg-orca-dark/60 border-orca-accent/40 text-orca-text'
                    : 'bg-transparent border-transparent text-orca-muted hover:text-orca-text hover:bg-orca-hover'
              }`}
            >
              <TerminalIcon
                shell={session.shell}
                title={session.title}
                isAgent={session.is_agent}
                agentType={session.agent_type}
                className="w-3.5 h-3.5 shrink-0"
              />
              {session.exited && (
                <span className="w-1.5 h-1.5 rounded-full bg-orca-muted shrink-0" aria-label="Process completed" />
              )}

              {editingId === session.id ? (
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  onBlur={() => handleFinishRename(session.id)}
                  onKeyDown={(e) => e.key === 'Enter' && handleFinishRename(session.id)}
                  autoFocus
                  className="bg-orca-darkest text-white px-1 py-0.5 rounded border border-orca-accent outline-none text-xs w-24"
                />
              ) : (
                <span className="truncate flex-1">{session.title}</span>
              )}

              {pushBadge && (
                <span
                  role="img"
                  aria-label={pushBadge.ariaLabel}
                  title={pushBadge.title}
                  data-testid={`push-status-${session.id}`}
                  className={`shrink-0 text-[8.5px] font-mono leading-none px-1 py-0.5 rounded border ${pushBadge.className} ${
                    pushBadge.pulse ? 'animate-pulse' : ''
                  }`}
                >
                  {pushBadge.label}
                </span>
              )}

              {/* Close Button */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  requestCloseSession(session.id);
                }}
                className="opacity-0 group-hover:opacity-100 hover:bg-orca-hover hover:text-orca-rose rounded p-0.5 transition-all text-orca-muted"
                title="Close Tab (Ctrl+W)"
                aria-label={`Close ${session.title} tab`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}

        {/* Instant New Tab Button Dropdown */}
        <div className="ml-1">
          <NewTabDropdown onOpenTerminalModal={onOpenTerminalModal} />
        </div>
      </div>

      {/* Right: Split Screen Controls */}
      <div className="flex items-center gap-1 border-l border-orca-border pl-2 shrink-0">
        <button
          type="button"
          onClick={() => onRequestCloseAllTabs?.()}
          disabled={sessions.length === 0 || isClosingAllTabs}
          className="w-7 h-7 flex items-center justify-center rounded border border-orca-rose text-orca-rose hover:bg-orca-rose/15 transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          title={sessions.length === 0 ? 'No active terminal tabs to close' : 'Close all active terminal tabs'}
          aria-label="Close all active terminal tabs"
        >
          <X className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setSplitMode('none')}
          className={`w-7 h-7 flex items-center justify-center rounded border transition-colors ${
            splitMode === 'none'
              ? 'bg-orca-card border-orca-border text-white'
              : 'border-transparent text-orca-muted hover:text-white hover:bg-orca-hover'
          }`}
          title="Single Pane"
        >
          <Square className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setSplitMode('vertical')}
          disabled={sessions.length < 2}
          className={`w-7 h-7 flex items-center justify-center rounded border transition-colors ${
            splitMode === 'vertical'
              ? 'bg-orca-card border-orca-border text-white'
              : sessions.length < 2
                ? 'opacity-30 cursor-not-allowed border-transparent text-orca-muted'
                : 'border-transparent text-orca-muted hover:text-white hover:bg-orca-hover'
          }`}
          title="Split Vertically"
        >
          <Columns2 className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setSplitMode('horizontal')}
          disabled={sessions.length < 2}
          className={`w-7 h-7 flex items-center justify-center rounded border transition-colors ${
            splitMode === 'horizontal'
              ? 'bg-orca-card border-orca-border text-white'
              : sessions.length < 2
                ? 'opacity-30 cursor-not-allowed border-transparent text-orca-muted'
                : 'border-transparent text-orca-muted hover:text-white hover:bg-orca-hover'
          }`}
          title="Split Horizontally"
        >
          <Rows2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <CloseTerminalModal
        session={pendingCloseSession}
        isClosing={isClosing}
        onCancel={() => setPendingCloseId(null)}
        onConfirm={() => void confirmCloseSession()}
      />
    </div>
  );
};
