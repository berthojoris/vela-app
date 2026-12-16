import { fileCategory, folderCategory, type FileCategory } from './categories';
import type { IconTheme, ResolvedIcon, VelaGlyph } from './types';

const VELA: Record<FileCategory, [VelaGlyph, string]> = {
  json: ['file-json', 'text-orca-amber'],
  typescript: ['file-code', 'text-blue-400'],
  javascript: ['file-code', 'text-yellow-400'],
  code: ['file-code', 'text-orange-400'],
  markup: ['file-code', 'text-orange-400'],
  style: ['braces', 'text-violet-400'],
  markdown: ['file-text', 'text-sky-300'],
  text: ['file-text', 'text-sky-300'],
  log: ['file-text', 'text-sky-300'],
  image: ['image', 'text-orca-emerald'],
  shell: ['terminal', 'text-orca-emerald'],
  config: ['settings', 'text-orca-muted'],
  archive: ['file-archive', 'text-orca-amber'],
  lock: ['file-lock', 'text-orca-muted'],
  git: ['git', 'text-orange-400'],
  env: ['key', 'text-orca-amber'],
  database: ['database', 'text-sky-300'],
  default: ['file', 'text-orca-muted'],
};

/** Vela Default: the original lucide glyphs, needs no extra assets. */
export const velaTheme: IconTheme = {
  file(name) {
    const [glyph, color] = VELA[fileCategory(name)];
    return { kind: 'glyph', glyph, color };
  },
  folder(name, expanded) {
    const category = folderCategory(name);
    const glyph: VelaGlyph =
      category === 'git' ? 'folder-git' : category === 'packages' ? 'package' : expanded ? 'folder-open' : 'folder';
    return { kind: 'glyph', glyph, color: category === 'default' ? 'text-orca-accent' : 'text-orca-muted' };
  },
};

const SYMBOLS: Record<FileCategory, [string, string]> = {
  json: ['json', 'text-orca-amber'],
  typescript: ['file-code', 'text-blue-400'],
  javascript: ['file-code', 'text-yellow-400'],
  code: ['file-code', 'text-orange-300'],
  markup: ['code', 'text-orange-300'],
  style: ['symbol-color', 'text-violet-400'],
  markdown: ['markdown', 'text-sky-300'],
  text: ['file', 'text-orca-text'],
  log: ['output', 'text-sky-300'],
  image: ['file-media', 'text-orca-emerald'],
  shell: ['terminal', 'text-orca-emerald'],
  config: ['gear', 'text-orca-muted'],
  archive: ['file-zip', 'text-orca-amber'],
  lock: ['lock', 'text-orca-muted'],
  git: ['source-control', 'text-orange-400'],
  env: ['key', 'text-orca-amber'],
  database: ['database', 'text-sky-300'],
  default: ['file', 'text-orca-muted'],
};

/** Symbols: minimal monochrome-leaning glyphs from @vscode/codicons. */
export const symbolsTheme: IconTheme = {
  file(name): ResolvedIcon {
    const [codicon, color] = SYMBOLS[fileCategory(name)];
    return { kind: 'codicon', name: codicon, color };
  },
  folder(name, expanded): ResolvedIcon {
    const category = folderCategory(name);
    const codicon =
      category === 'git' ? 'repo' : category === 'packages' ? 'library' : expanded ? 'folder-opened' : 'folder';
    return { kind: 'codicon', name: codicon, color: category === 'default' ? 'text-orca-muted' : 'text-orca-muted/70' };
  },
};
