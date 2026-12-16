import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { EditorWorkspace } from './EditorWorkspace';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';

const ipc = vi.hoisted(() => ({
  readTextFile: vi.fn(),
  saveTextFile: vi.fn(),
  setUnsavedEditorChanges: vi.fn(async () => {}),
  onCloseBlockedByUnsavedFiles: vi.fn(),
  closeWindow: vi.fn(async () => {}),
  setWatchedFiles: vi.fn(async () => {}),
  onFileChanged: vi.fn(),
}));
vi.mock('../../lib/tauriIpc', () => ({ tauriIpc: ipc }));
vi.mock('./CodeEditor', () => ({
  CodeEditor: ({
    documents,
    activeDocumentId,
    shown,
  }: {
    documents: Array<{ id: string; content: string }>;
    activeDocumentId: string | null;
    shown: boolean;
  }) => {
    const doc = documents.find((item) => item.id === activeDocumentId);
    return shown && doc ? (
      <textarea
        aria-label="Code"
        value={doc.content}
        onChange={(e) => useEditorStore.getState().updateContent(doc.id, e.target.value)}
      />
    ) : null;
  },
}));
beforeEach(async () => {
  useEditorStore.setState(useEditorStore.getInitialState());
  ipc.readTextFile
    .mockReset()
    .mockResolvedValue({ content: 'original', revision: 'v1', line_ending: 'LF', has_bom: false });
  ipc.saveTextFile
    .mockReset()
    .mockResolvedValue({ content: 'changed', revision: 'v2', line_ending: 'LF', has_bom: false });
  ipc.setUnsavedEditorChanges.mockClear();
  ipc.onCloseBlockedByUnsavedFiles.mockReset().mockResolvedValue(() => {});
  ipc.closeWindow.mockClear();
  ipc.setWatchedFiles.mockClear();
  ipc.onFileChanged.mockReset().mockResolvedValue(() => {});
  useSettingsStore.setState(useSettingsStore.getInitialState());
  await useEditorStore.getState().openFile('C:/repo', 'a.ts');
});

it('saves with Ctrl+S and suspends saving while a dialog is open', async () => {
  render(<EditorWorkspace />);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'changed' } });
  fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved'));
  expect(ipc.saveTextFile).toHaveBeenCalledWith('C:/repo', 'a.ts', 'changed', 'v1');
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'new changes' } });
  fireEvent.click(screen.getByLabelText('Close a.ts'));
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  expect(ipc.saveTextFile).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(useEditorStore.getState().documents[0].content).toBe('new changes');
});

it('guards Ctrl+W and discards only after confirmation', async () => {
  render(<EditorWorkspace />);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'dirty' } });
  fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(useEditorStore.getState().documents).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: "Don't Save" }));
  await waitFor(() => expect(useEditorStore.getState().documents).toHaveLength(0));
});

it('removes discarded recovery drafts before confirming a window close', async () => {
  render(<EditorWorkspace />);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'discard this draft' } });
  act(() => ipc.onCloseBlockedByUnsavedFiles.mock.calls[0][0]());
  fireEvent.click(screen.getByRole('button', { name: "Don't Save" }));
  await waitFor(() => expect(ipc.closeWindow).toHaveBeenCalledWith(true));
  expect(useEditorStore.getState().documents).toHaveLength(0);
});

it('reports unsaved files to the backend close guard and releases it once saved', async () => {
  const { unmount } = render(<EditorWorkspace />);
  expect(ipc.setUnsavedEditorChanges).toHaveBeenLastCalledWith(false);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'dirty' } });
  expect(ipc.setUnsavedEditorChanges).toHaveBeenLastCalledWith(true);
  const calls = ipc.setUnsavedEditorChanges.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'dirtier' } });
  expect(ipc.setUnsavedEditorChanges).toHaveBeenCalledTimes(calls);
  fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  await waitFor(() => expect(ipc.setUnsavedEditorChanges).toHaveBeenLastCalledWith(false));
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'dirty again' } });
  unmount();
  expect(ipc.setUnsavedEditorChanges).toHaveBeenLastCalledWith(false);
});

it('closes immediately when the backend blocked a close that is no longer dirty', async () => {
  render(<EditorWorkspace />);
  await screen.findByLabelText('Code');
  act(() => ipc.onCloseBlockedByUnsavedFiles.mock.calls[0][0]());
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(ipc.closeWindow).toHaveBeenCalledWith(true));
});

it('asks before a backend-blocked window close until files are saved, including failed-save retry', async () => {
  render(<EditorWorkspace />);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'dirty' } });
  act(() => ipc.onCloseBlockedByUnsavedFiles.mock.calls[0][0]());
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  ipc.saveTextFile.mockRejectedValueOnce(new Error('Disk conflict'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes('Disk conflict'))).toBe(true)
  );
  expect(ipc.closeWindow).not.toHaveBeenCalled();
  expect(useEditorStore.getState().documents[0].content).toBe('dirty');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(ipc.closeWindow).toHaveBeenCalledTimes(1));
  expect(ipc.closeWindow).toHaveBeenCalledWith(true);
});

it('switches open editor tabs with Ctrl+Tab, Ctrl+Shift+Tab, and Ctrl+1..9 when no modal is open', async () => {
  await useEditorStore.getState().openFile('C:/repo', 'b.ts');
  await useEditorStore.getState().openFile('C:/repo', 'c.ts');
  const docs = useEditorStore.getState().documents;
  useEditorStore.getState().activate(docs[0].id);

  render(<EditorWorkspace />);
  await screen.findByLabelText('Code');

  fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
  expect(useEditorStore.getState().activeDocumentId).toBe(docs[1].id);

  fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
  expect(useEditorStore.getState().activeDocumentId).toBe(docs[0].id);

  fireEvent.keyDown(window, { key: '3', ctrlKey: true });
  expect(useEditorStore.getState().activeDocumentId).toBe(docs[2].id);

  // Suspend shortcuts while an UnsavedDialog modal is open.
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'dirty' } });
  fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
  expect(screen.getByRole('alertdialog')).toBeTruthy();

  fireEvent.keyDown(window, { key: '1', ctrlKey: true });
  expect(useEditorStore.getState().activeDocumentId).toBe(docs[2].id);
});

it('watches open files and reloads a clean file when it changes on disk', async () => {
  render(<EditorWorkspace />);
  await screen.findByLabelText('Code');
  await waitFor(() => expect(ipc.setWatchedFiles).toHaveBeenLastCalledWith([{ root: 'C:/repo', path: 'a.ts' }]));
  ipc.readTextFile.mockResolvedValueOnce({
    content: 'log line 1\nlog line 2',
    revision: 'v2',
    line_ending: 'LF',
    has_bom: false,
  });
  await act(async () => {
    await ipc.onFileChanged.mock.calls[0][0]({ root: 'C:/repo', path: 'a.ts', exists: true });
  });
  await waitFor(() =>
    expect((screen.getByLabelText('Code') as HTMLTextAreaElement).value).toBe('log line 1\nlog line 2')
  );
  expect(screen.queryByRole('alert')).toBeNull();
  expect(useEditorStore.getState().documents[0].revision).toBe('v2');
});

it('never overwrites unsaved edits when the file changes on disk and lets the user choose', async () => {
  render(<EditorWorkspace />);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'my edits' } });
  ipc.readTextFile.mockResolvedValue({ content: 'agent edits', revision: 'v2', line_ending: 'LF', has_bom: false });
  await act(async () => {
    await ipc.onFileChanged.mock.calls[0][0]({ root: 'C:/repo', path: 'a.ts', exists: true });
  });
  const banner = await screen.findByRole('alert');
  expect(banner.textContent).toContain('changed on disk while you have unsaved edits');
  expect((screen.getByLabelText('Code') as HTMLTextAreaElement).value).toBe('my edits');

  fireEvent.click(screen.getByRole('button', { name: 'Keep my edits' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(useEditorStore.getState().documents[0].revision).toBe('v2');
  fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  await waitFor(() => expect(ipc.saveTextFile).toHaveBeenCalledWith('C:/repo', 'a.ts', 'my edits', 'v2'));
});

it('reloads the disk version over unsaved edits only when asked', async () => {
  render(<EditorWorkspace />);
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: 'my edits' } });
  ipc.readTextFile.mockResolvedValue({ content: 'agent edits', revision: 'v2', line_ending: 'LF', has_bom: false });
  await act(async () => {
    await ipc.onFileChanged.mock.calls[0][0]({ root: 'C:/repo', path: 'a.ts', exists: true });
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Reload from disk' }));
  await waitFor(() => expect((screen.getByLabelText('Code') as HTMLTextAreaElement).value).toBe('agent edits'));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('Saved');
});

it('reports a deleted file without closing its tab', async () => {
  render(<EditorWorkspace />);
  await screen.findByLabelText('Code');
  await act(async () => {
    await ipc.onFileChanged.mock.calls[0][0]({ root: 'C:/repo', path: 'a.ts', exists: false });
  });
  expect((await screen.findByRole('alert')).textContent).toContain('deleted on disk');
  expect(useEditorStore.getState().documents).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('stops watching when the editor workspace unmounts', async () => {
  const { unmount } = render(<EditorWorkspace />);
  await screen.findByLabelText('Code');
  unmount();
  expect(ipc.setWatchedFiles).toHaveBeenLastCalledWith([]);
});
