import { symbolsTheme, velaTheme } from './glyphThemes';
import { createManifestTheme, type IconThemeManifest } from './manifestTheme';
import { createVscodeIconsTheme, type VscodeIconsLookup } from './vscodeIconsTheme';
import type { IconColorScheme, IconTheme, IconThemeId, IconThemeInfo, ResolvedIcon } from './types';

export const DEFAULT_ICON_THEME: IconThemeId = 'material';

export const ICON_THEMES: IconThemeInfo[] = [
  {
    id: 'material',
    label: 'Material Icon Theme',
    description: 'Colorful icons for over 1,200 file types and folder names.',
    attribution: 'material-icon-theme, MIT License, Copyright (c) Material Extensions',
  },
  {
    id: 'vscode-icons',
    label: 'VSCode Icons',
    description: 'The vscode-icons set, matched by file name, extension, and folder name.',
    attribution: 'vscode-icons (MIT, Roberto Huertas) via @iconify-json/vscode-icons and vscode-icons-js (MIT)',
  },
  {
    id: 'symbols',
    label: 'Symbols',
    description: 'Minimal glyphs drawn from the VS Code codicon font.',
    attribution: '@vscode/codicons, CC BY 4.0, Copyright (c) Microsoft Corporation',
  },
  {
    id: 'vela',
    label: 'Vela Default',
    description: 'The original Vela outline icons. Needs no extra assets.',
    attribution: 'lucide-react, ISC License',
  },
];

export const isIconThemeId = (value: unknown): value is IconThemeId => ICON_THEMES.some((theme) => theme.id === value);

const MAX_CACHE = 4096;

/** Resolves and caches icons for one theme and color scheme. */
export class FileIconResolver {
  private readonly cache = new Map<string, ResolvedIcon>();

  constructor(
    readonly themeId: IconThemeId,
    private readonly theme: IconTheme,
    readonly colorScheme: IconColorScheme = 'dark'
  ) {}

  file(name: string): ResolvedIcon {
    return this.cached(`f:${name.toLowerCase()}`, () => this.theme.file(name, this.colorScheme));
  }

  folder(name: string, expanded: boolean): ResolvedIcon {
    return this.cached(`${expanded ? 'o' : 'd'}:${name.toLowerCase()}`, () =>
      this.theme.folder(name, expanded, this.colorScheme)
    );
  }

  get size() {
    return this.cache.size;
  }

  private cached(key: string, resolve: () => ResolvedIcon): ResolvedIcon {
    const hit = this.cache.get(key);
    if (hit) return hit;
    const icon = resolve();
    if (this.cache.size >= MAX_CACHE) this.cache.clear();
    this.cache.set(key, icon);
    return icon;
  }
}

const iconBase = (theme: string) => `${import.meta.env?.BASE_URL ?? '/'}icon-themes/${theme}/`;

const loaders: Record<IconThemeId, () => Promise<IconTheme>> = {
  vela: async () => velaTheme,
  symbols: async () => symbolsTheme,
  material: async () => {
    // Large manifest; loaded on demand so it stays out of the startup chunk.
    const module = await import('material-icon-theme/dist/material-icons.json');
    return createManifestTheme((module.default ?? module) as unknown as IconThemeManifest, iconBase('material'));
  },
  'vscode-icons': async () => {
    const module = (await import('vscode-icons-js')) as unknown as VscodeIconsLookup & { default?: VscodeIconsLookup };
    const lookup = typeof module.getIconForFile === 'function' ? module : module.default!;
    return createVscodeIconsTheme(lookup, iconBase('vscode-icons'));
  },
};

const themes = new Map<IconThemeId, Promise<IconTheme>>();
const resolvers = new Map<string, FileIconResolver>();

/** Synchronous built-in resolver used before a theme finishes loading and in tests. */
export const velaResolver = new FileIconResolver('vela', velaTheme);

export async function loadIconResolver(id: IconThemeId, scheme: IconColorScheme = 'dark'): Promise<FileIconResolver> {
  const key = `${id}:${scheme}`;
  const existing = resolvers.get(key);
  if (existing) return existing;
  let theme = themes.get(id);
  if (!theme) {
    theme = loaders[id]();
    themes.set(id, theme);
    // A failed load must be retryable.
    theme.catch(() => themes.delete(id));
  }
  const resolver = new FileIconResolver(id, await theme, scheme);
  resolvers.set(key, resolver);
  return resolver;
}
