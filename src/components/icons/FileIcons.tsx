import {
  Braces,
  Database,
  File,
  FileArchive,
  FileCode2,
  FileJson2,
  FileLock2,
  FileText,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Image,
  KeyRound,
  Package,
  Settings2,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import type { ResolvedIcon, VelaGlyph } from '../../lib/iconThemes/types';
import { useFileIconResolver } from './iconThemeContext';

const GLYPHS: Record<VelaGlyph, LucideIcon> = {
  file: File,
  'file-code': FileCode2,
  'file-json': FileJson2,
  'file-text': FileText,
  'file-archive': FileArchive,
  'file-lock': FileLock2,
  image: Image,
  settings: Settings2,
  terminal: Terminal,
  braces: Braces,
  database: Database,
  key: KeyRound,
  git: GitBranch,
  folder: Folder,
  'folder-open': FolderOpen,
  'folder-git': FolderGit2,
  package: Package,
};

/** One @vscode/codicons glyph. Size follows the font size set by `className` (default 16px). */
export function Codicon({ name, className = '', title }: { name: string; className?: string; title?: string }) {
  return (
    <span
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      aria-label={title}
      title={title}
      className={`codicon codicon-${name} shrink-0 ${className}`}
    />
  );
}

export function ResolvedIconView({ icon, className }: { icon: ResolvedIcon; className: string }) {
  if (icon.kind === 'image') {
    return (
      <img
        src={icon.src}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-icon-src={icon.src}
        className={`${className} shrink-0 object-contain`}
        onError={(event) => {
          const image = event.currentTarget;
          if (image.dataset.fallback !== '1' && icon.fallbackSrc !== icon.src) {
            image.dataset.fallback = '1';
            image.src = icon.fallbackSrc;
          }
        }}
      />
    );
  }
  if (icon.kind === 'codicon') {
    return (
      <span
        aria-hidden="true"
        style={{ fontSize: 15 }}
        className={`codicon codicon-${icon.name} ${icon.color} ${className} shrink-0 flex items-center justify-center`}
      />
    );
  }
  const Glyph = GLYPHS[icon.glyph];
  return <Glyph aria-hidden="true" className={`${className} ${icon.color} shrink-0`} strokeWidth={1.6} />;
}

/** File icon from the active file icon theme. */
export function FileIcon({ name, className = 'w-4 h-4' }: { name: string; className?: string }) {
  const resolver = useFileIconResolver();
  return <ResolvedIconView icon={resolver.file(name)} className={className} />;
}

/** Folder icon from the active file icon theme, with distinct open and closed variants. */
export function FolderIcon({
  name,
  expanded,
  className = 'w-4 h-4',
}: {
  name: string;
  expanded: boolean;
  className?: string;
}) {
  const resolver = useFileIconResolver();
  return <ResolvedIconView icon={resolver.folder(name, expanded)} className={className} />;
}
