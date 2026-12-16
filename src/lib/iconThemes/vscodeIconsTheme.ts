import type { IconTheme, ResolvedIcon } from './types';

/** Subset of the `vscode-icons-js` API: returns file names such as `file_type_typescript.svg`. */
export interface VscodeIconsLookup {
  getIconForFile(name: string): string | undefined;
  getIconForFolder(name: string): string | undefined;
  getIconForOpenFolder(name: string): string | undefined;
}

/** `file_type_typescript.svg` → `file-type-typescript` (the bundled Iconify icon name). */
export const iconifyName = (fileName: string) => fileName.replace(/\.svg$/i, '').replace(/_/g, '-');

/**
 * VSCode Icons theme. Name/extension/folder matching comes from `vscode-icons-js`; SVGs are
 * the matching `@iconify-json/vscode-icons` icons, emitted locally by the build. Light-scheme
 * variants (`file-type-light-*`) fall back to the dark icon when a light variant does not exist.
 */
export function createVscodeIconsTheme(lookup: VscodeIconsLookup, iconBaseUrl: string): IconTheme {
  const url = (name: string) => `${iconBaseUrl}${name}.svg`;
  const defaultFile = url('default-file');
  return {
    file(name, scheme): ResolvedIcon {
      const resolved = lookup.getIconForFile(name.toLowerCase()) ?? lookup.getIconForFile(name);
      if (!resolved) return { kind: 'image', src: defaultFile, fallbackSrc: defaultFile };
      const icon = iconifyName(resolved);
      if (scheme === 'light' && icon.startsWith('file-type-') && !icon.startsWith('file-type-light-')) {
        return { kind: 'image', src: url(icon.replace('file-type-', 'file-type-light-')), fallbackSrc: url(icon) };
      }
      return { kind: 'image', src: url(icon), fallbackSrc: defaultFile };
    },
    folder(name, expanded): ResolvedIcon {
      const resolved = expanded ? lookup.getIconForOpenFolder(name) : lookup.getIconForFolder(name);
      const fallback = url(expanded ? 'default-folder-opened' : 'default-folder');
      return { kind: 'image', src: resolved ? url(iconifyName(resolved)) : fallback, fallbackSrc: fallback };
    },
  };
}
