import type * as Monaco from 'monaco-editor';

/** Highlighting for `.log` files: timestamps, levels, and quoted strings. */
export function registerLogLanguage(monaco: typeof Monaco) {
  if (monaco.languages.getLanguages().some((language) => language.id === 'log')) return;
  monaco.languages.register({ id: 'log', extensions: ['.log'], aliases: ['Log', 'log'] });
  monaco.languages.setMonarchTokensProvider('log', {
    defaultToken: '',
    ignoreCase: true,
    tokenizer: {
      root: [
        [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?/, 'log.date'],
        [/\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\b/, 'log.date'],
        [/\b(?:fatal|critical|crit|error|err|fail(?:ed|ure)?|panic|exception)\b/, 'log.error'],
        [/\b(?:warn(?:ing)?)\b/, 'log.warning'],
        [/\b(?:info|notice|information)\b/, 'log.info'],
        [/\b(?:debug|trace|verbose)\b/, 'log.debug'],
        [/"(?:[^"\\]|\\.)*"/, 'string'],
        [/'(?:[^'\\]|\\.)*'/, 'string'],
        [/\b0x[0-9a-f]+\b|\b\d+(?:\.\d+)?\b/, 'number'],
      ],
    },
  });
}
