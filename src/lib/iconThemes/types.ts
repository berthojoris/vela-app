/** Icon resolved for one file or folder name. Pure data: rendering lives in the React layer. */
export type ResolvedIcon =
  /** Bundled SVG served from `icon-themes/<theme>/`. `fallbackSrc` covers icons missing from the pack. */
  | { kind: 'image'; src: string; fallbackSrc: string }
  /** Built-in Vela glyph (rendered with lucide). */
  | { kind: 'glyph'; glyph: VelaGlyph; color: string }
  /** Monochrome @vscode/codicons glyph. */
  | { kind: 'codicon'; name: string; color: string };

export type VelaGlyph =
  | 'file'
  | 'file-code'
  | 'file-json'
  | 'file-text'
  | 'file-archive'
  | 'file-lock'
  | 'image'
  | 'settings'
  | 'terminal'
  | 'braces'
  | 'database'
  | 'key'
  | 'git'
  | 'folder'
  | 'folder-open'
  | 'folder-git'
  | 'package';

export type IconThemeId = 'material' | 'vscode-icons' | 'symbols' | 'vela';
export type IconColorScheme = 'dark' | 'light';

/** A loaded icon theme. Implementations must be pure and cheap; the resolver caches results. */
export interface IconTheme {
  file(name: string, scheme: IconColorScheme): ResolvedIcon;
  folder(name: string, expanded: boolean, scheme: IconColorScheme): ResolvedIcon;
}

export interface IconThemeInfo {
  id: IconThemeId;
  label: string;
  description: string;
  /** Attribution shown in settings; full texts ship in `third-party-licenses/`. */
  attribution: string;
}
