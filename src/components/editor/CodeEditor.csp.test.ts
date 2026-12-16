import { expect, it } from 'vitest';
import tauriConfig from '../../../src-tauri/tauri.conf.json';

// Monaco injects theme and decoration rules through nonce-less <style> tags. If Tauri adds its
// style nonce to style-src, browsers ignore 'unsafe-inline' and the editor renders unstyled.
it('keeps inline styles allowed for the Monaco editor', () => {
  const { security } = tauriConfig.app;
  expect(security.dangerousDisableAssetCspModification).toContain('style-src');
  expect(security.csp['style-src']).toContain("'unsafe-inline'");
  expect(security.devCsp['style-src']).toContain("'unsafe-inline'");
});

// Error and warning squiggles are data: SVG backgrounds; language services run in same-origin
// module workers bundled by Vite (no CDN, no blob: workers).
it('allows Monaco squiggle images and same-origin workers without remote sources', () => {
  for (const csp of [tauriConfig.app.security.csp, tauriConfig.app.security.devCsp]) {
    expect(csp['img-src']).toContain('data:');
    expect(csp['worker-src']).toContain("'self'");
    expect(csp['worker-src']).not.toContain('blob:');
    expect(Object.values(csp).join(' ')).not.toMatch(/cdn|jsdelivr|unpkg/i);
  }
});
