import { useState, type ReactNode } from 'react';
import { useDialog } from '../../lib/useDialog';
import { ICON_THEMES } from '../../lib/iconThemes/resolver';
import { EDITOR_THEMES, type EditorThemeDefinition, type EditorThemeId } from '../../lib/monaco/themes';
import { FONT_SIZE_RANGE, TAB_SIZES, useSettingsStore, type EditorSettings } from '../../stores/useSettingsStore';
import { Codicon, FileIcon, FolderIcon } from '../icons/FileIcons';

const PREVIEW_FILES = ['package.json', 'App.tsx', 'main.rs', 'README.md', 'styles.css', 'Dockerfile', 'app.log'];
const PREVIEW_FOLDERS = ['src', 'node_modules'];

type PreviewToken = 'plain' | 'comment' | 'keyword' | 'string' | 'number' | 'type' | 'identifier' | 'punctuation';

const EDITOR_PREVIEW_LINES: Array<Array<[PreviewToken, string]>> = [
  [['comment', '// Syntax preview']],
  [
    ['keyword', 'export function'],
    ['plain', ' '],
    ['identifier', 'sum'],
    ['punctuation', '('],
    ['plain', 'total'],
    ['punctuation', ': '],
    ['type', 'number'],
    ['punctuation', ') {'],
  ],
  [
    ['plain', '  '],
    ['keyword', 'const'],
    ['plain', ' label '],
    ['punctuation', '= '],
    ['string', "'Vela'"],
    ['punctuation', ';'],
  ],
  [
    ['plain', '  '],
    ['keyword', 'return'],
    ['plain', ' '],
    ['identifier', 'label'],
    ['plain', ' + '],
    ['number', '42'],
    ['plain', ' + '],
    ['identifier', 'total'],
    ['punctuation', ';'],
  ],
  [['punctuation', '}']],
];

function EditorThemePreview({ theme }: { theme: EditorThemeDefinition }) {
  const palette = theme.preview;
  return (
    <div
      aria-label="Editor theme preview"
      data-testid="editor-theme-preview"
      className="mt-3 rounded-lg border border-orca-border overflow-hidden font-mono text-[11px] leading-[1.7] select-none"
      style={{ background: palette.background, color: palette.foreground }}
    >
      {EDITOR_PREVIEW_LINES.map((tokens, index) => (
        <div
          key={index}
          className="flex gap-3 px-3"
          style={index === 2 ? { background: palette.lineHighlight } : undefined}
        >
          <span className="w-4 text-right shrink-0 tabular-nums" style={{ color: palette.lineNumber }}>
            {index + 1}
          </span>
          <span className="whitespace-pre">
            {tokens.map(([token, text], tokenIndex) => (
              <span key={tokenIndex} style={{ color: token === 'plain' ? palette.foreground : palette[token] }}>
                {text}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

type Section = 'appearance' | 'editor';

function Row({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <div className="py-2.5 flex items-center gap-4 border-b border-orca-border/60 last:border-b-0">
      <div className="flex-1 min-w-0">
        <div className="text-orca-text">{label}</div>
        {description && <div className="text-[11px] text-orca-muted mt-0.5">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`w-9 h-5 rounded-full border transition-colors relative ${
        checked ? 'bg-orca-accent border-orca-accent' : 'bg-orca-darkest border-orca-border'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`}
      />
    </button>
  );
}

const selectClass =
  'h-7 px-2 rounded border border-orca-border bg-orca-darkest text-orca-text text-xs focus:border-orca-accent outline-none';

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const ref = useDialog(true, onClose);
  const [section, setSection] = useState<Section>('appearance');
  const iconTheme = useSettingsStore((state) => state.iconTheme);
  const setIconTheme = useSettingsStore((state) => state.setIconTheme);
  const editor = useSettingsStore((state) => state.editor);
  const updateEditor = useSettingsStore((state) => state.updateEditor);
  const resetEditor = useSettingsStore((state) => state.resetEditor);
  const selectedTheme = EDITOR_THEMES.find((theme) => theme.id === editor.theme) ?? EDITOR_THEMES[0];
  const update = <K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => updateEditor({ [key]: value });

  return (
    <div className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-6 text-xs">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="w-full max-w-3xl h-[78vh] bg-orca-darker border border-orca-border rounded-xl flex flex-col overflow-hidden"
      >
        <header className="h-11 px-4 border-b border-orca-border flex items-center gap-2 shrink-0">
          <Codicon name="settings-gear" className="text-[15px] text-orca-accent" />
          <h2 id="settings-title" data-autofocus tabIndex={-1} className="font-semibold text-sm text-white">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            title="Close (Esc)"
            className="ml-auto w-7 h-7 rounded hover:bg-orca-hover text-orca-muted hover:text-white flex items-center justify-center"
          >
            <Codicon name="close" className="text-[14px]" />
          </button>
        </header>
        <div className="flex-1 min-h-0 flex">
          <nav aria-label="Settings sections" className="w-44 border-r border-orca-border p-2 space-y-0.5 shrink-0">
            {(
              [
                ['appearance', 'Appearance', 'symbol-color'],
                ['editor', 'Editor', 'code'],
              ] as const
            ).map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                aria-current={section === id ? 'page' : undefined}
                onClick={() => setSection(id)}
                className={`w-full h-7 px-2 rounded flex items-center gap-2 text-left ${
                  section === id
                    ? 'bg-orca-hover text-white'
                    : 'text-orca-muted hover:text-white hover:bg-orca-hover/60'
                }`}
              >
                <Codicon name={icon} className="text-[14px]" />
                {label}
              </button>
            ))}
          </nav>
          <div className="flex-1 min-w-0 overflow-y-auto p-5">
            {section === 'appearance' ? (
              <div className="space-y-6">
                <section aria-labelledby="icon-theme-title">
                  <h3 id="icon-theme-title" className="text-sm font-semibold text-white">
                    File Icon Theme
                  </h3>
                  <p className="text-orca-muted mt-1">
                    Icons in Explorer and editor tabs. All themes are bundled and work offline.
                  </p>
                  <div role="radiogroup" aria-labelledby="icon-theme-title" className="mt-3 grid gap-2">
                    {ICON_THEMES.map((theme) => (
                      <label
                        key={theme.id}
                        className={`p-3 rounded-lg border cursor-pointer flex items-start gap-3 ${
                          iconTheme === theme.id
                            ? 'border-orca-accent bg-orca-accent/10'
                            : 'border-orca-border hover:bg-orca-hover/50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="icon-theme"
                          value={theme.id}
                          checked={iconTheme === theme.id}
                          onChange={() => setIconTheme(theme.id)}
                          className="mt-0.5 accent-orca-accent"
                        />
                        <span className="flex-1 min-w-0">
                          <span className="block text-white font-medium">{theme.label}</span>
                          <span className="block text-orca-muted mt-0.5">{theme.description}</span>
                          <span className="block text-[10px] text-orca-muted/80 mt-1">{theme.attribution}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  <div
                    aria-label="Icon preview"
                    className="mt-3 p-3 rounded-lg border border-orca-border bg-orca-darkest grid grid-cols-3 gap-x-4 gap-y-1.5"
                  >
                    {PREVIEW_FOLDERS.map((name) => (
                      <span key={name} className="flex items-center gap-1.5 min-w-0">
                        <FolderIcon name={name} expanded={false} />
                        <span className="truncate">{name}</span>
                      </span>
                    ))}
                    {PREVIEW_FILES.map((name) => (
                      <span key={name} className="flex items-center gap-1.5 min-w-0">
                        <FileIcon name={name} />
                        <span className="truncate">{name}</span>
                      </span>
                    ))}
                  </div>
                </section>
                <section aria-labelledby="editor-theme-title">
                  <h3 id="editor-theme-title" className="text-sm font-semibold text-white">
                    Editor Theme
                  </h3>
                  <Row label="Color theme" description="Syntax colors for the code editor and diff views.">
                    <select
                      aria-label="Editor color theme"
                      value={editor.theme}
                      onChange={(event) => update('theme', event.target.value as EditorThemeId)}
                      className={selectClass}
                    >
                      {EDITOR_THEMES.map((theme) => (
                        <option key={theme.id} value={theme.id}>
                          {theme.label}
                        </option>
                      ))}
                    </select>
                  </Row>
                  <EditorThemePreview theme={selectedTheme} />
                </section>
              </div>
            ) : (
              <section aria-label="Editor settings">
                <Row label="Font size" description="JetBrains Mono, bundled with Vela.">
                  <select
                    aria-label="Font size"
                    value={editor.fontSize}
                    onChange={(event) => update('fontSize', Number(event.target.value))}
                    className={selectClass}
                  >
                    {Array.from(
                      { length: FONT_SIZE_RANGE.max - FONT_SIZE_RANGE.min + 1 },
                      (_, index) => FONT_SIZE_RANGE.min + index
                    ).map((size) => (
                      <option key={size} value={size}>
                        {size}px
                      </option>
                    ))}
                  </select>
                </Row>
                <Row label="Font ligatures" description="Render combined glyphs such as => and !==.">
                  <Toggle
                    label="Font ligatures"
                    checked={editor.fontLigatures}
                    onChange={(value) => update('fontLigatures', value)}
                  />
                </Row>
                <Row label="Tab size" description="Used when a file's own indentation cannot be detected.">
                  <select
                    aria-label="Tab size"
                    value={editor.tabSize}
                    onChange={(event) => update('tabSize', Number(event.target.value))}
                    className={selectClass}
                  >
                    {TAB_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row label="Indent with spaces">
                  <Toggle
                    label="Indent with spaces"
                    checked={editor.insertSpaces}
                    onChange={(value) => update('insertSpaces', value)}
                  />
                </Row>
                <Row label="Word wrap">
                  <Toggle
                    label="Word wrap"
                    checked={editor.wordWrap === 'on'}
                    onChange={(value) => update('wordWrap', value ? 'on' : 'off')}
                  />
                </Row>
                <Row label="Minimap">
                  <Toggle label="Minimap" checked={editor.minimap} onChange={(value) => update('minimap', value)} />
                </Row>
                <Row label="Line numbers">
                  <select
                    aria-label="Line numbers"
                    value={editor.lineNumbers}
                    onChange={(event) => update('lineNumbers', event.target.value as EditorSettings['lineNumbers'])}
                    className={selectClass}
                  >
                    <option value="on">On</option>
                    <option value="relative">Relative</option>
                    <option value="off">Off</option>
                  </select>
                </Row>
                <Row label="Render whitespace">
                  <select
                    aria-label="Render whitespace"
                    value={editor.renderWhitespace}
                    onChange={(event) =>
                      update('renderWhitespace', event.target.value as EditorSettings['renderWhitespace'])
                    }
                    className={selectClass}
                  >
                    <option value="none">None</option>
                    <option value="selection">In selection</option>
                    <option value="all">All</option>
                  </select>
                </Row>
                <Row label="Bracket pair colorization">
                  <Toggle
                    label="Bracket pair colorization"
                    checked={editor.bracketPairColorization}
                    onChange={(value) => update('bracketPairColorization', value)}
                  />
                </Row>
                <Row label="Sticky scroll" description="Keep the enclosing scopes pinned while scrolling.">
                  <Toggle
                    label="Sticky scroll"
                    checked={editor.stickyScroll}
                    onChange={(value) => update('stickyScroll', value)}
                  />
                </Row>
                <Row
                  label="Reload files changed on disk"
                  description="Files without unsaved edits refresh automatically. Files with unsaved edits always ask first."
                >
                  <Toggle
                    label="Reload files changed on disk"
                    checked={editor.autoReload}
                    onChange={(value) => update('autoReload', value)}
                  />
                </Row>
                <Row
                  label="Follow end of file"
                  description="When the cursor is on the last line, keep it there as the file grows (useful for logs)."
                >
                  <Toggle
                    label="Follow end of file"
                    checked={editor.followTail}
                    onChange={(value) => update('followTail', value)}
                  />
                </Row>
                <div className="pt-4">
                  <button
                    type="button"
                    onClick={resetEditor}
                    className="px-3 py-1.5 rounded border border-orca-border hover:bg-orca-hover"
                  >
                    Restore editor defaults
                  </button>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
