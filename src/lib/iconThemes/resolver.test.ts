import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileIconResolver, loadIconResolver, velaResolver } from './resolver';
import { createManifestTheme, type IconThemeManifest } from './manifestTheme';
import { iconifyName } from './vscodeIconsTheme';
import type { ResolvedIcon } from './types';

const modules = path.resolve(__dirname, '../../../node_modules');
const src = (icon: ResolvedIcon) => (icon.kind === 'image' ? icon.src : `${icon.kind}:${JSON.stringify(icon)}`);
const svg = (icon: ResolvedIcon) =>
  src(icon)
    .split('/')
    .pop()!
    .replace(/\.svg$/, '');

describe('Material Icon Theme', () => {
  it('resolves exact names, compound extensions, extensions, languages, and folders', async () => {
    const material = await loadIconResolver('material');
    expect(svg(material.file('package.json'))).toBe('nodejs');
    expect(svg(material.file('Cargo.toml'))).toBe('toml');
    expect(svg(material.file('types.d.ts'))).toBe('typescript-def');
    expect(svg(material.file('button.spec.ts'))).toBe('test-ts');
    expect(svg(material.file('main.rs'))).toBe('rust');
    expect(svg(material.file('App.TSX'))).toBe('react_ts');
    expect(svg(material.file('Dockerfile'))).toBe('docker');
    expect(svg(material.file('no-extension-at-all'))).toBe('file');
    expect(svg(material.file('archive.unknownext'))).toBe('file');
    expect(svg(material.folder('src', false))).toBe('folder-src');
    expect(svg(material.folder('src', true))).toBe('folder-src-open');
    expect(svg(material.folder('some-random-folder', false))).toBe('folder');
    expect(svg(material.folder('some-random-folder', true))).toBe('folder-open');
    expect(src(material.file('main.rs'))).toBe('/icon-themes/material/rust.svg');
  });

  it('only points at SVGs that ship with material-icon-theme', async () => {
    const material = await loadIconResolver('material');
    const names = ['package.json', 'index.ts', 'a.log', '.gitignore', 'README.md', 'x.unknownext'];
    for (const icon of [...names.map((name) => material.file(name)), material.folder('node_modules', true)]) {
      if (icon.kind !== 'image') throw new Error('expected an image icon');
      for (const url of [icon.src, icon.fallbackSrc]) {
        const file = path.join(modules, 'material-icon-theme/icons', url.split('/').pop()!);
        expect(fs.existsSync(file), file).toBe(true);
      }
    }
  });

  it('prefers light variants for the light color scheme', () => {
    const manifest: IconThemeManifest = {
      iconDefinitions: {
        file: { iconPath: './icons/file.svg' },
        folder: { iconPath: './icons/folder.svg' },
        'folder-open': { iconPath: './icons/folder-open.svg' },
        json: { iconPath: './icons/json.svg' },
        json_light: { iconPath: './icons/json_light.svg' },
      },
      file: 'file',
      folder: 'folder',
      folderExpanded: 'folder-open',
      fileExtensions: { json: 'json' },
      light: { fileExtensions: { json: 'json_light' } },
    };
    const theme = createManifestTheme(manifest, '/i/');
    expect(src(theme.file('a.json', 'dark'))).toBe('/i/json.svg');
    expect(src(theme.file('a.json', 'light'))).toBe('/i/json_light.svg');
    expect(src(theme.file('a.txt', 'light'))).toBe('/i/file.svg');
  });
});

describe('VSCode Icons', () => {
  it('maps vscode-icons-js results to bundled Iconify icons with fallbacks', async () => {
    const icons = await loadIconResolver('vscode-icons');
    const set = JSON.parse(fs.readFileSync(path.join(modules, '@iconify-json/vscode-icons/icons.json'), 'utf8'));
    const exists = (name: string) => Boolean(set.icons[name] || set.aliases?.[name]);
    const file = icons.file('index.ts');
    expect(svg(file)).toBe('file-type-typescript');
    expect(svg(icons.folder('src', false))).toBe('folder-type-src');
    expect(svg(icons.folder('src', true))).toBe('folder-type-src-opened');
    expect(svg(icons.file('x.unknownext'))).toBe('default-file');
    expect(svg(icons.folder('zzz-not-a-folder', true))).toBe('default-folder-opened');
    for (const icon of [file, icons.folder('src', true), icons.file('package.json')]) {
      if (icon.kind !== 'image') throw new Error('expected an image icon');
      expect(exists(svg(icon))).toBe(true);
      expect(
        exists(
          icon.fallbackSrc
            .split('/')
            .pop()!
            .replace(/\.svg$/, '')
        )
      ).toBe(true);
    }
  });

  it('converts vscode-icons file names to Iconify names', () => {
    expect(iconifyName('file_type_light_js.svg')).toBe('file-type-light-js');
    expect(iconifyName('default_folder_opened.svg')).toBe('default-folder-opened');
  });
});

describe('glyph themes and caching', () => {
  it('resolves Vela and Symbols icons without assets', async () => {
    expect(velaResolver.file('package.json')).toMatchObject({ kind: 'glyph', glyph: 'file-json' });
    expect(velaResolver.folder('src', true)).toMatchObject({ kind: 'glyph', glyph: 'folder-open' });
    expect(velaResolver.folder('.git', false)).toMatchObject({ kind: 'glyph', glyph: 'folder-git' });
    const symbols = await loadIconResolver('symbols');
    expect(symbols.file('README.md')).toMatchObject({ kind: 'codicon', name: 'markdown' });
    expect(symbols.file('server.log')).toMatchObject({ kind: 'codicon', name: 'output' });
    expect(symbols.folder('src', true)).toMatchObject({ kind: 'codicon', name: 'folder-opened' });
  });

  it('caches resolutions per name and reuses loaded themes', async () => {
    let calls = 0;
    const resolver = new FileIconResolver('vela', {
      file: () => {
        calls++;
        return { kind: 'glyph', glyph: 'file', color: '' };
      },
      folder: () => ({ kind: 'glyph', glyph: 'folder', color: '' }),
    });
    const first = resolver.file('A.ts');
    expect(resolver.file('a.ts')).toBe(first);
    expect(calls).toBe(1);
    expect(await loadIconResolver('material')).toBe(await loadIconResolver('material'));
  });
});
