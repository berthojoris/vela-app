import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Bundles file icon theme SVGs and third-party license texts as static assets so icon themes
 * work offline. Icons are served from `icon-themes/<theme>/<icon>.svg` (same origin, allowed by
 * the `img-src 'self'` CSP) and only the icons a view actually shows are ever loaded.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modules = path.join(root, 'node_modules');
const ICON_ROUTE = 'icon-themes';
const LICENSE_ROUTE = 'third-party-licenses';

interface IconPack {
  names(): string[];
  read(name: string): string | null;
}

function materialPack(): IconPack {
  const dir = path.join(modules, 'material-icon-theme', 'icons');
  return {
    names: () =>
      fs
        .readdirSync(dir)
        .filter((file) => file.endsWith('.svg'))
        .map((file) => file.slice(0, -4)),
    read: (name) => {
      const file = path.join(dir, `${name}.svg`);
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    },
  };
}

interface IconifyIcon {
  body: string;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
}
interface IconifySet {
  icons: Record<string, IconifyIcon>;
  aliases?: Record<string, { parent: string } & Partial<IconifyIcon>>;
  width?: number;
  height?: number;
}

function iconifyPack(packageName: string): IconPack {
  let data: IconifySet | undefined;
  const load = () => (data ??= JSON.parse(fs.readFileSync(path.join(modules, packageName, 'icons.json'), 'utf8')));
  const resolve = (name: string, depth = 0): IconifyIcon | null => {
    const set = load();
    if (set.icons[name]) return set.icons[name];
    const alias = set.aliases?.[name];
    if (!alias || depth > 4) return null;
    const parent = resolve(alias.parent, depth + 1);
    return parent ? { ...parent, ...alias, body: parent.body } : null;
  };
  return {
    names: () => [...Object.keys(load().icons), ...Object.keys(load().aliases ?? {})],
    read: (name) => {
      const icon = resolve(name);
      if (!icon) return null;
      const set = load();
      const width = icon.width ?? set.width ?? 16;
      const height = icon.height ?? set.height ?? 16;
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.left ?? 0} ${icon.top ?? 0} ${width} ${height}" width="${width}" height="${height}">${icon.body}</svg>`;
    },
  };
}

const packs: Record<string, () => IconPack> = {
  material: materialPack,
  'vscode-icons': () => iconifyPack('@iconify-json/vscode-icons'),
};

/** License files shipped next to the bundled assets. Missing files are skipped. */
const licenses: Array<[string, string]> = [
  ['material-icon-theme.txt', 'material-icon-theme/LICENSE'],
  ['vscode-codicons.txt', '@vscode/codicons/LICENSE'],
  ['vscode-codicons-code.txt', '@vscode/codicons/LICENSE-CODE'],
  ['vscode-icons-js.txt', 'vscode-icons-js/LICENSE'],
  ['monaco-editor.txt', 'monaco-editor/LICENSE'],
  ['monaco-editor-third-party.txt', 'monaco-editor/ThirdPartyNotices.txt'],
  ['monaco-editor-react.txt', '@monaco-editor/react/LICENSE'],
  ['jetbrains-mono.txt', '@fontsource/jetbrains-mono/LICENSE'],
];

const SAFE_NAME = /^[a-z0-9][a-z0-9._-]*$/i;

export function iconThemeAssets(): Plugin {
  const cache = new Map<string, IconPack>();
  const pack = (id: string) => {
    if (!packs[id]) return null;
    if (!cache.has(id)) cache.set(id, packs[id]());
    return cache.get(id)!;
  };
  return {
    name: 'vela-icon-theme-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = decodeURIComponent((request.url ?? '').split('?')[0]);
        const icon = url.match(new RegExp(`^/${ICON_ROUTE}/([^/]+)/([^/]+)\\.svg$`));
        if (icon && SAFE_NAME.test(icon[2])) {
          const svg = pack(icon[1])?.read(icon[2]);
          if (svg) {
            response.setHeader('Content-Type', 'image/svg+xml');
            response.setHeader('Cache-Control', 'max-age=3600');
            response.end(svg);
            return;
          }
          response.statusCode = 404;
          response.end();
          return;
        }
        next();
      });
    },
    generateBundle() {
      for (const id of Object.keys(packs)) {
        const source = pack(id)!;
        for (const name of source.names()) {
          if (!SAFE_NAME.test(name)) continue;
          const svg = source.read(name);
          if (svg) this.emitFile({ type: 'asset', fileName: `${ICON_ROUTE}/${id}/${name}.svg`, source: svg });
        }
      }
      for (const [fileName, from] of licenses) {
        const file = path.join(modules, from);
        if (fs.existsSync(file)) {
          this.emitFile({ type: 'asset', fileName: `${LICENSE_ROUTE}/${fileName}`, source: fs.readFileSync(file) });
        }
      }
      const notices = path.join(root, 'THIRD_PARTY_NOTICES.md');
      if (fs.existsSync(notices)) {
        this.emitFile({
          type: 'asset',
          fileName: `${LICENSE_ROUTE}/THIRD_PARTY_NOTICES.md`,
          source: fs.readFileSync(notices),
        });
      }
    },
  };
}
