import { extensionCandidates } from '../languageDetection';

/** Coarse file categories shared by the glyph-based themes (Vela, Symbols). */
export type FileCategory =
  | 'json'
  | 'typescript'
  | 'javascript'
  | 'code'
  | 'markup'
  | 'style'
  | 'markdown'
  | 'text'
  | 'log'
  | 'image'
  | 'shell'
  | 'config'
  | 'archive'
  | 'lock'
  | 'git'
  | 'env'
  | 'database'
  | 'default';

const NAMES: Record<string, FileCategory> = {
  'package.json': 'json',
  'package-lock.json': 'lock',
  'cargo.lock': 'lock',
  'yarn.lock': 'lock',
  'pnpm-lock.yaml': 'lock',
  'bun.lockb': 'lock',
  'poetry.lock': 'lock',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  '.gitkeep': 'git',
  dockerfile: 'config',
  makefile: 'config',
  license: 'text',
  'license.md': 'text',
  readme: 'markdown',
};

const EXTENSIONS: Record<string, FileCategory> = {
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  'd.ts': 'typescript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  rs: 'code',
  go: 'code',
  py: 'code',
  java: 'code',
  kt: 'code',
  swift: 'code',
  c: 'code',
  cpp: 'code',
  h: 'code',
  hpp: 'code',
  cs: 'code',
  rb: 'code',
  php: 'code',
  lua: 'code',
  dart: 'code',
  html: 'markup',
  htm: 'markup',
  vue: 'markup',
  svelte: 'markup',
  xml: 'markup',
  css: 'style',
  scss: 'style',
  sass: 'style',
  less: 'style',
  md: 'markdown',
  mdx: 'markdown',
  txt: 'text',
  log: 'log',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  ico: 'image',
  bmp: 'image',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'shell',
  psm1: 'shell',
  bat: 'shell',
  cmd: 'shell',
  toml: 'config',
  yaml: 'config',
  yml: 'config',
  ini: 'config',
  cfg: 'config',
  conf: 'config',
  editorconfig: 'config',
  lock: 'lock',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  'tar.gz': 'archive',
  '7z': 'archive',
  rar: 'archive',
  sql: 'database',
  db: 'database',
  sqlite: 'database',
};

export function fileCategory(name: string): FileCategory {
  const lower = name.toLowerCase();
  const exact = NAMES[lower];
  if (exact) return exact;
  if (lower === '.env' || lower.startsWith('.env.')) return 'env';
  for (const extension of extensionCandidates(lower)) {
    const category = EXTENSIONS[extension];
    if (category) return category;
  }
  return lower.startsWith('.') ? 'config' : 'default';
}

export type FolderCategory = 'git' | 'packages' | 'default';

export function folderCategory(name: string): FolderCategory {
  const lower = name.toLowerCase();
  if (lower === '.git' || lower === '.github') return 'git';
  if (lower === 'node_modules' || lower === 'vendor' || lower === 'target') return 'packages';
  return 'default';
}
