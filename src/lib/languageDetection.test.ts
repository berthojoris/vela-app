import { expect, it } from 'vitest';
import { detectLanguage, extensionCandidates, vscodeLanguageId } from './languageDetection';

it('detects languages by exact name, compound extension, extension, and registry fallback', () => {
  expect(detectLanguage('src/App.tsx')).toEqual({ id: 'typescript', label: 'TypeScript JSX' });
  expect(detectLanguage('C:\\repo\\Dockerfile')).toEqual({ id: 'dockerfile', label: 'Dockerfile' });
  expect(detectLanguage('.env.local').id).toBe('ini');
  expect(detectLanguage('Cargo.lock').label).toBe('TOML');
  expect(detectLanguage('server.log')).toEqual({ id: 'log', label: 'Log' });
  expect(detectLanguage('main.rs').id).toBe('rust');
  expect(detectLanguage('notes.unknown')).toEqual({ id: 'plaintext', label: 'Plain Text' });
  expect(detectLanguage('query.cypher', [{ id: 'cypher', extensions: ['.cypher'], aliases: ['Cypher'] }])).toEqual({
    id: 'cypher',
    label: 'Cypher',
  });
});

it('lists compound extensions longest first and maps VS Code language ids', () => {
  expect(extensionCandidates('a.spec.ts')).toEqual(['spec.ts', 'ts']);
  expect(extensionCandidates('Makefile')).toEqual([]);
  expect(vscodeLanguageId('a.tsx')).toBe('typescriptreact');
  expect(vscodeLanguageId('run.sh')).toBe('shellscript');
});
