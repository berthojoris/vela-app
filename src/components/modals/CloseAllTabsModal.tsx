import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useDialog } from '../../lib/useDialog';
import { useTerminalStore } from '../../stores/useTerminalStore';

interface CloseAllTabsModalProps {
  isOpen: boolean;
  isClosing?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Confirms closing every open terminal tab at once so an accidental click
 * cannot terminate multiple running shells or AI agents.
 */
export const CloseAllTabsModal: React.FC<CloseAllTabsModalProps> = ({
  isOpen,
  isClosing = false,
  onCancel,
  onConfirm,
}) => {
  const totalCount = useTerminalStore((state) => state.sessions.length);
  const runningCount = useTerminalStore((state) => state.sessions.filter((session) => !session.exited).length);
  const dialogRef = useDialog(isOpen, onCancel, isClosing);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 text-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-all-tabs-title"
        aria-describedby="close-all-tabs-description"
        aria-busy={isClosing}
        className="w-full max-w-sm bg-orca-darker border border-orca-border rounded-xl"
      >
        <header className="p-4 flex items-start gap-3">
          <span
            aria-hidden="true"
            className="w-8 h-8 shrink-0 flex items-center justify-center rounded-md border border-orca-rose/40 text-orca-rose"
          >
            <AlertTriangle className="w-4 h-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="close-all-tabs-title" className="font-semibold">
              Close all active tabs?
            </h2>
            <p id="close-all-tabs-description" className="mt-1 text-orca-muted break-words">
              {runningCount > 0
                ? `${totalCount} terminal ${
                    totalCount === 1 ? 'tab is' : 'tabs are'
                  } open (${runningCount} running). Closing all tabs terminates every running process and clears the workspace.`
                : `${totalCount} terminal ${
                    totalCount === 1 ? 'tab is' : 'tabs are'
                  } open. Closing all tabs removes ${totalCount === 1 ? 'it' : 'them'} from the workspace.`}
            </p>
          </div>
        </header>

        <footer className="p-4 pt-0 flex justify-end gap-2">
          <button
            type="button"
            data-autofocus
            disabled={isClosing}
            onClick={onCancel}
            className="px-3 py-1.5 rounded-md border border-orca-border hover:bg-orca-hover disabled:opacity-40"
          >
            Keep open
          </button>
          <button
            type="button"
            disabled={isClosing}
            onClick={onConfirm}
            className="px-3 py-1.5 rounded-md font-semibold border border-orca-rose/60 bg-orca-rose/10 text-orca-rose hover:bg-orca-rose/20 disabled:opacity-40"
          >
            {isClosing ? 'Closing all tabs…' : 'Close all tabs'}
          </button>
        </footer>
      </div>
    </div>
  );
};
