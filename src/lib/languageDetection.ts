/**
 * File name → Monaco language id. Pure data so the explorer, icon themes, and tests can use it
 * without loading Monaco. Lookup order mirrors VS Code: exact file name, then the longest
 * matching (compound) extension, then Monaco's own language registry, then plain text.
 */

export interface DetectedLanguage {
  /** Monaco language id used for tokenization. */
  id: string;
  /** Name shown in the status bar. */
  label: string;
}

/** Subset of `monaco.languages.ILanguageExtensionPoint` used as a fallback registry. */
export interface LanguageRegistryEntry {
  id: string;
  extensions?: string[];
  filenames?: string[];
  aliases?: string[];
}

const LABELS: Record<string, string> = {
  plaintext: 'Plain Text',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  json: 'JSON',
  markdown: 'Markdown',
  mdx: 'MDX',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  rust: 'Rust',
  python: 'Python',
  go: 'Go',
  java: 'Java',
  kotlin: 'Kotlin',
  swift: 'Swift',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  fsharp: 'F#',
  php: 'PHP',
  ruby: 'Ruby',
  lua: 'Lua',
  shell: 'Shell Script',
  powershell: 'PowerShell',
  bat: 'Batch',
  sql: 'SQL',
  yaml: 'YAML',
  xml: 'XML',
  ini: 'INI',
  dockerfile: 'Dockerfile',
  graphql: 'GraphQL',
  r: 'R',
  dart: 'Dart',
  scala: 'Scala',
  clojure: 'Clojure',
  elixir: 'Elixir',
  perl: 'Perl',
  protobuf: 'Protocol Buffers',
  hcl: 'HCL',
  sol: 'Solidity',
  razor: 'Razor',
  vb: 'Visual Basic',
  objectivec: 'Objective-C',
  log: 'Log',
};

const FILE_NAMES: Record<string, DetectedLanguage> = {
  dockerfile: { id: 'dockerfile', label: 'Dockerfile' },
  containerfile: { id: 'dockerfile', label: 'Dockerfile' },
  'cargo.lock': { id: 'ini', label: 'TOML' },
  'poetry.lock': { id: 'ini', label: 'TOML' },
  '.editorconfig': { id: 'ini', label: 'EditorConfig' },
  '.gitconfig': { id: 'ini', label: 'Git Config' },
  '.npmrc': { id: 'ini', label: 'npm Config' },
  '.env': { id: 'ini', label: 'Environment' },
  '.prettierrc': { id: 'json', label: 'JSON' },
  '.eslintrc': { id: 'json', label: 'JSON' },
  '.babelrc': { id: 'json', label: 'JSON' },
  '.gitignore': { id: 'plaintext', label: 'Ignore' },
  '.dockerignore': { id: 'plaintext', label: 'Ignore' },
  '.prettierignore': { id: 'plaintext', label: 'Ignore' },
  '.bashrc': { id: 'shell', label: 'Shell Script' },
  '.zshrc': { id: 'shell', label: 'Shell Script' },
  '.bash_profile': { id: 'shell', label: 'Shell Script' },
  gemfile: { id: 'ruby', label: 'Ruby' },
  rakefile: { id: 'ruby', label: 'Ruby' },
  jenkinsfile: { id: 'java', label: 'Groovy' },
};

const EXTENSIONS: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  webmanifest: 'json',
  'code-workspace': 'json',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'mdx',
  html: 'html',
  htm: 'html',
  xhtml: 'html',
  vue: 'html',
  svelte: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  rs: 'rust',
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  cs: 'csharp',
  csx: 'csharp',
  fs: 'fsharp',
  fsx: 'fsharp',
  php: 'php',
  rb: 'ruby',
  lua: 'lua',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  ps1: 'powershell',
  psm1: 'powershell',
  psd1: 'powershell',
  bat: 'bat',
  cmd: 'bat',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  svg: 'xml',
  plist: 'xml',
  csproj: 'xml',
  props: 'xml',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  properties: 'ini',
  toml: 'ini',
  env: 'ini',
  graphql: 'graphql',
  gql: 'graphql',
  r: 'r',
  dart: 'dart',
  scala: 'scala',
  sc: 'scala',
  clj: 'clojure',
  cljs: 'clojure',
  ex: 'elixir',
  exs: 'elixir',
  pl: 'perl',
  pm: 'perl',
  proto: 'protobuf',
  tf: 'hcl',
  hcl: 'hcl',
  sol: 'sol',
  cshtml: 'razor',
  vb: 'vb',
  m: 'objectivec',
  log: 'log',
};

/** Extension-specific labels where the Monaco grammar is only an approximation. */
const EXTENSION_LABELS: Record<string, string> = {
  tsx: 'TypeScript JSX',
  jsx: 'JavaScript JSX',
  toml: 'TOML',
  env: 'Environment',
  vue: 'Vue',
  svelte: 'Svelte',
  jsonc: 'JSON with Comments',
};

/** `a.spec.ts` → `['spec.ts', 'ts']`; `.gitignore` → `['gitignore']`; `Makefile` → `[]`. */
export function extensionCandidates(fileName: string): string[] {
  const parts = fileName.toLowerCase().split('.');
  const result: string[] = [];
  for (let index = 1; index < parts.length; index++) {
    const extension = parts.slice(index).join('.');
    if (extension) result.push(extension);
  }
  return result;
}

export const baseName = (path: string) => path.replace(/\\/g, '/').split('/').pop() ?? path;

export function languageLabel(id: string, registry?: LanguageRegistryEntry[]): string {
  return LABELS[id] ?? registry?.find((entry) => entry.id === id)?.aliases?.[0] ?? id;
}

export function detectLanguage(path: string, registry?: LanguageRegistryEntry[]): DetectedLanguage {
  const name = baseName(path).toLowerCase();
  const exact = FILE_NAMES[name] ?? (name.startsWith('.env.') ? FILE_NAMES['.env'] : undefined);
  if (exact) return exact;
  const candidates = extensionCandidates(name);
  for (const extension of candidates) {
    const id = EXTENSIONS[extension];
    if (id) return { id, label: EXTENSION_LABELS[extension] ?? languageLabel(id) };
  }
  if (registry) {
    for (const entry of registry) {
      if (entry.filenames?.some((candidate) => candidate.toLowerCase() === name)) {
        return { id: entry.id, label: languageLabel(entry.id, registry) };
      }
    }
    for (const extension of candidates) {
      const entry = registry.find((item) => item.extensions?.some((ext) => ext.toLowerCase() === `.${extension}`));
      if (entry) return { id: entry.id, label: languageLabel(entry.id, registry) };
    }
  }
  return { id: 'plaintext', label: LABELS.plaintext };
}

/** VS Code language ids differ from Monaco's in a few places; icon themes key on VS Code's. */
const VSCODE_IDS: Record<string, string> = {
  shell: 'shellscript',
  objectivec: 'objective-c',
};
const VSCODE_EXTENSION_IDS: Record<string, string> = {
  tsx: 'typescriptreact',
  jsx: 'javascriptreact',
  toml: 'toml',
  vue: 'vue',
  svelte: 'svelte',
};

export function vscodeLanguageId(path: string): string {
  const name = baseName(path).toLowerCase();
  const extension = extensionCandidates(name).find((ext) => VSCODE_EXTENSION_IDS[ext]);
  if (extension) return VSCODE_EXTENSION_IDS[extension];
  const { id } = detectLanguage(name);
  return VSCODE_IDS[id] ?? id;
}
