import { useEffect, useState, type ReactNode } from 'react';
import { ManagedDiffEditor } from '../common/ManagedDiffEditor';
import { monaco } from '../../lib/monaco/setup';
import { detectLanguage } from '../../lib/languageDetection';
import { editorOptions } from '../../lib/monaco/options';
import { tauriIpc } from '../../lib/tauriIpc';
import { errorMessage } from '../../lib/errors';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { FileDiff, FileDiffSides } from '../../types';

/**
 * Monaco diff of one changed file: HEAD (left) against the working tree (right), both
 * read-only. Falls back to the patch view when a side cannot be shown as text.
 */
export function ReviewDiffEditor({
  worktreePath,
  file,
  inline,
  fallback,
}: {
  worktreePath: string;
  file: FileDiff;
  inline: boolean;
  fallback: ReactNode;
}) {
  const [sides, setSides] = useState<FileDiffSides | null>(null);
  const [error, setError] = useState<string | null>(null);
  const settings = useSettingsStore((state) => state.editor);

  useEffect(() => {
    let cancelled = false;
    setSides(null);
    setError(null);
    tauriIpc
      .getFileDiffSides(worktreePath, file.path, file.original_path)
      .then((result) => !cancelled && setSides(result))
      .catch((reason) => !cancelled && setError(errorMessage(reason)));
    return () => {
      cancelled = true;
    };
  }, [worktreePath, file.path, file.original_path, file.diff_content]);

  if (error || (sides && sides.original === null && sides.modified === null)) {
    return (
      <div className="flex-1 overflow-auto p-3 font-mono text-[12px] leading-relaxed select-text">
        <p role="status" className="mb-2 text-orca-amber font-sans">
          {error ?? sides?.notice ?? 'Side-by-side review is not available for this file.'} Showing the patch instead.
        </p>
        {fallback}
      </div>
    );
  }
  if (!sides) {
    return (
      <p role="status" className="p-4 text-orca-muted">
        Loading file versions…
      </p>
    );
  }
  const language = detectLanguage(file.path, monaco.languages.getLanguages()).id;
  const id = encodeURIComponent(`${worktreePath}/${file.path}`);
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {sides.notice && (
        <p role="status" className="px-3 py-1.5 text-[11px] text-orca-amber border-b border-orca-border">
          {sides.notice}
        </p>
      )}
      <div className="flex-1 min-h-0">
        <ManagedDiffEditor
          theme={settings.theme}
          original={sides.original ?? ''}
          modified={sides.modified ?? ''}
          language={language}
          originalModelPath={`vela-review:///head/${id}`}
          modifiedModelPath={`vela-review:///worktree/${id}`}
          options={{
            ...editorOptions(settings),
            readOnly: true,
            originalEditable: false,
            renderSideBySide: !inline,
            useInlineViewWhenSpaceIsLimited: true,
            renderOverviewRuler: true,
            minimap: { enabled: false },
            hideUnchangedRegions: { enabled: true, contextLineCount: 3, minimumLineCount: 5 },
          }}
        />
      </div>
    </div>
  );
}
