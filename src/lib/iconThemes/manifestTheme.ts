import { extensionCandidates } from '../languageDetection';
import { vscodeLanguageId } from '../languageDetection';
import type { IconColorScheme, IconTheme, ResolvedIcon } from './types';

type NameMap = Record<string, string>;
interface Associations {
  fileNames?: NameMap;
  fileExtensions?: NameMap;
  languageIds?: NameMap;
  folderNames?: NameMap;
  folderNamesExpanded?: NameMap;
}

/** The parts of a VS Code icon theme manifest (`material-icons.json`) the resolver reads. */
export interface IconThemeManifest extends Associations {
  iconDefinitions: Record<string, { iconPath: string }>;
  file: string;
  folder: string;
  folderExpanded: string;
  light?: Associations & { file?: string; folder?: string; folderExpanded?: string };
}

const lowerKeys = (map: NameMap | undefined): Map<string, string> => {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(map ?? {})) {
    const lower = key.toLowerCase();
    if (!result.has(lower)) result.set(lower, value);
  }
  return result;
};

interface Tables {
  fileNames: Map<string, string>;
  fileExtensions: Map<string, string>;
  languageIds: Map<string, string>;
  folderNames: Map<string, string>;
  folderNamesExpanded: Map<string, string>;
}
const tables = (source: Associations): Tables => ({
  fileNames: lowerKeys(source.fileNames),
  fileExtensions: lowerKeys(source.fileExtensions),
  languageIds: lowerKeys(source.languageIds),
  folderNames: lowerKeys(source.folderNames),
  folderNamesExpanded: lowerKeys(source.folderNamesExpanded),
});

/**
 * Builds a theme from a VS Code icon theme manifest, following VS Code's precedence:
 * exact file name → longest (compound) extension → language id → default file icon, and
 * folder name (expanded variant when open) → default folder. Light-scheme associations
 * override dark ones when present.
 */
export function createManifestTheme(manifest: IconThemeManifest, iconBaseUrl: string): IconTheme {
  const dark = tables(manifest);
  const light = manifest.light ? tables(manifest.light) : null;
  const svgName = (definition: string) => {
    const path = manifest.iconDefinitions[definition]?.iconPath;
    return path
      ? path
          .replace(/\\/g, '/')
          .split('/')
          .pop()!
          .replace(/\.svg$/i, '')
      : null;
  };
  const image = (definition: string | undefined, fallbackDefinition: string): ResolvedIcon => {
    const fallback = `${iconBaseUrl}${svgName(fallbackDefinition) ?? fallbackDefinition}.svg`;
    const name = definition ? svgName(definition) : null;
    return { kind: 'image', src: name ? `${iconBaseUrl}${name}.svg` : fallback, fallbackSrc: fallback };
  };
  const lookup = (scheme: IconColorScheme, table: keyof Tables, key: string) =>
    (scheme === 'light' ? light?.[table].get(key) : undefined) ?? dark[table].get(key);
  const defaults = (scheme: IconColorScheme) => ({
    file: (scheme === 'light' && manifest.light?.file) || manifest.file,
    folder: (scheme === 'light' && manifest.light?.folder) || manifest.folder,
    folderExpanded: (scheme === 'light' && manifest.light?.folderExpanded) || manifest.folderExpanded,
  });

  return {
    file(name, scheme) {
      const lower = name.toLowerCase();
      const fallback = defaults(scheme).file;
      let definition = lookup(scheme, 'fileNames', lower);
      if (!definition) {
        for (const extension of extensionCandidates(lower)) {
          definition = lookup(scheme, 'fileExtensions', extension);
          if (definition) break;
        }
      }
      if (!definition) {
        const language = vscodeLanguageId(lower);
        if (language !== 'plaintext') definition = lookup(scheme, 'languageIds', language);
      }
      return image(definition, fallback);
    },
    folder(name, expanded, scheme) {
      const lower = name.toLowerCase();
      const fallback = expanded ? defaults(scheme).folderExpanded : defaults(scheme).folder;
      return image(lookup(scheme, expanded ? 'folderNamesExpanded' : 'folderNames', lower), fallback);
    },
  };
}
