import { expect, test } from '@playwright/test';

test('restores terminal layout and live Monaco drafts across reload, including disk conflicts', async ({
  page,
}, info) => {
  // The dev server compiles Monaco on first use, which can take longer than the default wait.
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
  await page.route('**/src/lib/tauriIpc.ts*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body:
        (await response.text()) +
        `
      tauriIpc.selectDirectory = async () => 'C:/repo';
      tauriIpc.listDirectory = async () => ({ entries: [{ name: 'draft.ts', path: 'draft.ts', is_dir: false }], truncated: false });
      tauriIpc.readTextFile = async () => ({ content: 'disk baseline', revision: localStorage.getItem('fixtureRevision') || 'v1', line_ending: 'LF', has_bom: false });
      tauriIpc.saveTextFile = async (_root, _path, content, revision) => {
        if (revision !== (localStorage.getItem('fixtureRevision') || 'v1')) throw new Error('The file changed on disk.');
        return { content, revision, line_ending: 'LF', has_bom: false };
      };
    `,
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'New Terminal Tab (Ctrl+T)' }).click();
  await page.getByLabel('Working directory path').fill('C:/one');
  await page.getByRole('button', { name: 'Launch Terminal', exact: true }).click();
  await expect(page.locator('.xterm:visible')).toHaveCount(1);
  await page.keyboard.press('Control+t');
  await page.getByLabel('Working directory path').fill('C:/two');
  await page.getByRole('button', { name: 'Launch Terminal', exact: true }).click();
  await page.getByTitle('Split Vertically', { exact: true }).click();
  await expect(page.locator('.xterm:visible')).toHaveCount(2);
  await page.getByRole('button', { name: 'Open Files', exact: true }).click();
  await page.getByRole('treeitem', { name: 'draft.ts', exact: true }).dblclick();
  const editor = page.getByRole('textbox', { name: 'Edit draft.ts' });
  const editorText = page.getByTestId('monaco-host').locator('.view-lines');
  const replaceText = async (text: string) => {
    await editor.focus();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(text);
  };
  const alert = (text: string) => page.getByRole('alert').filter({ hasText: text });
  await expect(editorText).toHaveText('disk baseline', { timeout: 60000 });
  await replaceText('first draft');
  // A second edit while already dirty must be captured from the live Monaco model.
  await replaceText('latest draft');
  await editor.press('End');
  // Paste through the clipboard path: synthetic IME insertion of megabytes is quadratic in Monaco.
  await editor.evaluate(
    (element, size) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'x'.repeat(size));
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    2 * 1024 * 1024 + 1
  );
  await expect(alert('buffer limit')).toBeVisible();
  await expect(editorText).toHaveText('latest draft');
  await page.getByRole('button', { name: 'Dismiss error' }).click();
  await page.evaluate(
    `(async () => { const recovery = await import('/src/lib/workspaceRecovery.ts'); await recovery.flushWorkspaceRecovery(); })()`
  );
  await page.reload();
  await expect(editorText).toContainText('latest draft');
  await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: /^draft\.ts/ })).toBeVisible();
  await editor.press('End');
  await editor.press('x');
  await editor.press('Control+z');
  await expect(page.getByText('Unsaved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Terminal', exact: true }).click();
  await expect(page.locator('.xterm:visible')).toHaveCount(2);
  await expect(page.getByText('2 sessions', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Editor/ }).click();
  await page.evaluate(
    `(async () => { const recovery = await import('/src/lib/workspaceRecovery.ts'); await recovery.flushWorkspaceRecovery(); localStorage.setItem('fixtureRevision', 'v2'); })()`
  );
  await page.reload();
  await expect(editorText).toContainText('latest draft');
  await expect(alert('disk version')).toBeVisible();
  await editor.press('Control+s');
  await expect(alert('The file changed on disk.')).toBeVisible();
  // The rejected save also raises the conflict banner offering compare/reload/keep.
  await expect(alert('This file changed on disk')).toBeVisible();
  await page.screenshot({ path: info.outputPath('recovered-workspace.png'), fullPage: true });
  await page.getByLabel('Close draft.ts', { exact: true }).click();
  await page.getByRole('button', { name: "Don't Save", exact: true }).click();
  await page.evaluate(
    `(async () => { const recovery = await import('/src/lib/workspaceRecovery.ts'); await recovery.flushWorkspaceRecovery(); })()`
  );
  await page.reload();
  await expect(page.getByText('2 sessions', { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'draft.ts' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
