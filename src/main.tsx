import React, { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import '@vscode/codicons/dist/codicon.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/400-italic.css';
import '@fontsource/jetbrains-mono/700.css';
import './index.css';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { IconThemeProvider } from './components/icons/IconThemeProvider';
import { tauriIpc } from './lib/tauriIpc';
import { initializeWorkspaceRecovery } from './lib/workspaceRecovery';

/**
 * Renders the workspace immediately and reveals the window once React mounts.
 * The native window is created hidden so WebView2 cannot flash a white frame.
 */
const Root: React.FC = () => {
  useEffect(() => {
    void tauriIpc.showWindow();
  }, []);

  return (
    <ErrorBoundary>
      <IconThemeProvider>
        <App />
      </IconThemeProvider>
    </ErrorBoundary>
  );
};

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);

void initializeWorkspaceRecovery();
