import React from 'react';
import { CheckCircle2, TriangleAlert, X } from 'lucide-react';
import { useNoticeStore } from '../../stores/useNoticeStore';

// Windows-style toast: bottom-right of the window, flat 1px border, no shadow.
export const NoticeRegion: React.FC = () => {
  const { notices, dismiss } = useNoticeStore();
  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] pointer-events-none"
    >
      {notices.map((notice) => {
        const isError = notice.kind === 'error';
        const isWarning = notice.kind === 'warning';
        return (
          <div
            key={notice.id}
            role="alert"
            className={`pointer-events-auto flex items-start gap-3 p-3 border rounded-md bg-orca-card text-orca-text text-sm ${
              isError ? 'border-orca-rose/40' : isWarning ? 'border-orca-amber/40' : 'border-orca-emerald/40'
            }`}
          >
            {isError || isWarning ? (
              <TriangleAlert className={`w-4 h-4 mt-0.5 shrink-0 ${isError ? 'text-orca-rose' : 'text-orca-amber'}`} />
            ) : (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-orca-emerald" />
            )}
            <div className="flex-1 min-w-0">
              {notice.title && <div className="font-medium truncate">{notice.title}</div>}
              <div
                className={`text-orca-muted break-words select-text ${
                  notice.title ? 'mt-0.5 line-clamp-2' : 'whitespace-pre-wrap'
                }`}
                title={notice.detail}
              >
                {notice.detail ?? notice.message}
              </div>
              {notice.meta && <div className="mt-1 text-[11px] text-orca-muted font-mono truncate">{notice.meta}</div>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(notice.id)}
              aria-label="Dismiss notice"
              className="p-1 -m-1 rounded hover:bg-orca-hover text-orca-muted hover:text-orca-text"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
