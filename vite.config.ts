import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { iconThemeAssets } from './build/iconThemeAssets';

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

export default defineConfig(async () => ({
  plugins: [react(), tailwindcss(), iconThemeAssets()],
  clearScreen: false,
  worker: {
    format: 'es',
  },
  build: {
    // Monaco is one lazily loaded chunk (~4 MB before compression) that only loads with the editor.
    chunkSizeWarningLimit: 5000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@xterm/addon-webgl')) return 'terminal-webgl';
          if (id.includes('node_modules/@xterm/xterm')) return 'terminal-core';
          if (id.includes('node_modules/@xterm/')) return 'terminal-addons';
        },
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
}));
