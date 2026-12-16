import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import { EDITOR_THEMES } from './themes';
import { registerLogLanguage } from './logLanguage';

/**
 * Monaco runs fully offline: the editor, its language workers, and fonts are bundled by Vite and
 * served from the app origin. `loader.config({ monaco })` stops @monaco-editor/react from
 * fetching Monaco from its default CDN. Workers start only when a model of their language is
 * opened, and Monaco stops idle language workers on its own.
 */
self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    switch (label) {
      case 'json':
        return new JsonWorker();
      case 'css':
      case 'scss':
      case 'less':
        return new CssWorker();
      case 'html':
      case 'handlebars':
      case 'razor':
        return new HtmlWorker();
      case 'typescript':
      case 'javascript':
        return new TsWorker();
      default:
        return new EditorWorker();
    }
  },
};

loader.config({ monaco });

for (const theme of EDITOR_THEMES) {
  if (theme.data) monaco.editor.defineTheme(theme.id, theme.data);
}
registerLogLanguage(monaco);

// Files are edited without their project's node_modules or tsconfig, so semantic errors
// ("Cannot find module 'react'") would be noise. Syntax errors and completions stay on.
for (const defaults of [monaco.typescript.typescriptDefaults, monaco.typescript.javascriptDefaults]) {
  defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
  defaults.setCompilerOptions({
    allowJs: true,
    allowNonTsExtensions: true,
    jsx: monaco.typescript.JsxEmit.Preserve,
    module: monaco.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
    target: monaco.typescript.ScriptTarget.ESNext,
  });
}

/** Resolves once JetBrains Mono is ready so Monaco measures glyph widths with the real font. */
export const fontsReady: Promise<void> =
  typeof document !== 'undefined' && document.fonts
    ? Promise.all(
        ['400 13px "JetBrains Mono"', '700 13px "JetBrains Mono"', 'italic 400 13px "JetBrains Mono"'].map((font) =>
          document.fonts.load(font)
        )
      )
        .then(() => monaco.editor.remeasureFonts())
        .catch(() => {})
    : Promise.resolve();

export { monaco };
