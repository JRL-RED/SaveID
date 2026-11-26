import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
vi.mock('wxt/browser', () => ({ get browser() { return Reflect.get(globalThis, 'browser'); } }));
import { saveLocalBackup } from './local';
import type { BackupFile } from './types';

const backup: BackupFile = { format: 'saveid-backup', version: 1, createdAt: '2026-11-25T10:00:00.000Z', browser: 'chrome', bookmarks: [{ kind: 'toolbar', children: [{ title: 'Ação 😀', url: 'https://example.org' }] }], extensions: [] };
type Listener = Parameters<typeof browser.downloads.onChanged.addListener>[0];
let listeners: Set<Listener>;
const downloads = {
  download: vi.fn<() => Promise<number>>(),
  search: vi.fn<(query: { id: number }) => Promise<{ id: number; state: string }[]>>(),
  removeFile: vi.fn<() => Promise<void>>(),
  erase: vi.fn<() => Promise<number[]>>(),
  setUiOptions: vi.fn<(options: { enabled: boolean }) => Promise<void>>(),
  onChanged: { addListener: vi.fn((listener: Listener) => { listeners.add(listener); }), removeListener: vi.fn((listener: Listener) => { listeners.delete(listener); }) },
};
beforeEach(async () => {
  await fakeBrowser.reset();
  vi.resetAllMocks();
  listeners = new Set();
  downloads.onChanged.addListener.mockImplementation((listener) => { listeners.add(listener); });
  downloads.onChanged.removeListener.mockImplementation((listener) => { listeners.delete(listener); });
  downloads.download.mockResolvedValue(5);
  downloads.search.mockImplementation(async ({ id }) => [{ id, state: 'complete' }]);
  downloads.removeFile.mockResolvedValue();
  downloads.erase.mockResolvedValue([]);
  downloads.setUiOptions.mockResolvedValue();
  vi.stubGlobal('browser', { storage: fakeBrowser.storage, downloads });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:backup');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('saveLocalBackup', () => {
  it('hides the download bubble only while saving, and restores it even on failure', async () => {
    await saveLocalBackup(backup, 2);
    expect(downloads.setUiOptions.mock.calls).toEqual([[{ enabled: false }], [{ enabled: true }]]);
    expect(downloads.setUiOptions.mock.invocationCallOrder[0]).toBeLessThan(downloads.download.mock.invocationCallOrder[0]!);
    downloads.download.mockRejectedValueOnce(Error('Disco cheio'));
    await expect(saveLocalBackup(backup, 2)).rejects.toThrow('Disco cheio');
    expect(downloads.setUiOptions).toHaveBeenLastCalledWith({ enabled: true });
  });
  it('still saves where the browser cannot hide downloads (Firefox)', async () => {
    vi.stubGlobal('browser', { storage: fakeBrowser.storage, downloads: { ...downloads, setUiOptions: undefined } });
    await expect(saveLocalBackup(backup, 2)).resolves.toBeUndefined();
    expect(downloads.download).toHaveBeenCalledOnce();
  });
  it('retains exactly the requested number and only prunes tracked files', async () => {
    downloads.download.mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    for (let i = 0; i < 3; i++) await saveLocalBackup(backup, 2);
    expect(await fakeBrowser.storage.local.get('localDownloadIds')).toEqual({ localDownloadIds: [2, 3] });
    expect(downloads.removeFile).toHaveBeenCalledExactlyOnceWith(1);
    expect(downloads.erase).toHaveBeenCalledExactlyOnceWith({ id: 1 });
    expect(downloads.download).toHaveBeenCalledWith({ url: 'blob:backup', filename: 'SaveID/saveid-2026-11-25T10-00-00Z.json', saveAs: false, conflictAction: 'uniquify' });
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
  });
  it('waits for completion before counting or pruning a download', async () => {
    await fakeBrowser.storage.local.set({ localDownloadIds: [4] });
    downloads.search.mockResolvedValue([{ id: 5, state: 'in_progress' }]);
    const pending = saveLocalBackup(backup, 1);
    await vi.waitFor(() => expect(downloads.search).toHaveBeenCalled());
    expect(await fakeBrowser.storage.local.get('localDownloadIds')).toEqual({ localDownloadIds: [4, 5] });
    expect(downloads.removeFile).not.toHaveBeenCalled();
    for (const listener of listeners) listener({ id: 99, state: { current: 'complete' } });
    expect(listeners.size).toBe(1);
    downloads.search.mockImplementation(async ({ id }) => [{ id, state: 'complete' }]);
    for (const listener of listeners) listener({ id: 5, state: { current: 'complete' } });
    await pending;
    expect(await fakeBrowser.storage.local.get('localDownloadIds')).toEqual({ localDownloadIds: [5] });
    expect(listeners.size).toBe(0);
  });
  it.each(['search', 'event'])('does not prune interrupted downloads (%s)', async (source) => {
    await fakeBrowser.storage.local.set({ localDownloadIds: [4] });
    downloads.search.mockResolvedValue([{ id: 5, state: source === 'search' ? 'interrupted' : 'in_progress' }]);
    const pending = saveLocalBackup(backup, 1);
    const assertion = expect(pending).rejects.toThrow('interrompido');
    if (source === 'event') {
      await vi.waitFor(() => expect(downloads.search).toHaveBeenCalled());
      downloads.search.mockResolvedValue([{ id: 5, state: 'interrupted' }]);
      for (const listener of listeners) listener({ id: 5, state: { current: 'interrupted' } });
    }
    await assertion;
    expect(downloads.removeFile).not.toHaveBeenCalled();
    expect(await fakeBrowser.storage.local.get('localDownloadIds')).toEqual({ localDownloadIds: [4] });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:backup');
    expect(listeners.size).toBe(0);
  });
  it('persists an in-progress id before the worker can terminate', async () => {
    downloads.search.mockResolvedValue([{ id: 5, state: 'in_progress' }]);
    const pending = saveLocalBackup(backup, 1);
    await vi.waitFor(() => expect(downloads.search).toHaveBeenCalled());
    const stored = await fakeBrowser.storage.local.get('localDownloadIds');
    downloads.search.mockImplementation(async ({ id }) => [{ id, state: 'complete' }]);
    for (const listener of listeners) listener({ id: 5, state: { current: 'complete' } });
    await pending;
    expect(stored).toEqual({ localDownloadIds: [5] });
  });
  it('reconciles persisted pending ids after restart without pruning active or vanished downloads', async () => {
    await fakeBrowser.storage.local.set({ localDownloadIds: [1, 2, 3, 4] });
    downloads.search.mockImplementation(async ({ id }) => {
      return id === 4 ? [] : [{ id, state: id === 2 ? 'in_progress' : id === 3 ? 'interrupted' : 'complete' }];
    });
    await saveLocalBackup(backup, 1);
    expect(downloads.removeFile).toHaveBeenCalledExactlyOnceWith(1);
    expect(downloads.erase).toHaveBeenCalledExactlyOnceWith({ id: 1 });
    expect(await fakeBrowser.storage.local.get('localDownloadIds')).toEqual({ localDownloadIds: [2, 5] });
  });
  it('keeps the pending id if querying the download fails temporarily', async () => {
    downloads.search.mockRejectedValue(Error('API indisponível'));
    await expect(saveLocalBackup(backup, 1)).rejects.toThrow('API indisponível');
    expect(await fakeBrowser.storage.local.get('localDownloadIds')).toEqual({ localDownloadIds: [5] });
    expect(downloads.removeFile).not.toHaveBeenCalled();
  });
  it('uses a UTF-8 data URL in service workers without blob URLs', async () => {
    vi.stubGlobal('URL', { createObjectURL: undefined });
    await saveLocalBackup(backup, 1);
    const options = vi.mocked(downloads.download).mock.calls[0] as unknown as [{ url: string }];
    const encoded = options[0].url.split(',')[1];
    expect(options[0].url).toMatch(/^data:application\/json;base64,/);
    expect(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded!), (c) => c.charCodeAt(0))))).toEqual(backup);
  });
  it('revokes blob URLs on failed download creation', async () => {
    downloads.download.mockRejectedValue(Error('Sem espaço'));
    await expect(saveLocalBackup(backup, 1)).rejects.toThrow('Sem espaço');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:backup');
    expect(downloads.removeFile).not.toHaveBeenCalled();
  });
  it('ignores missing old files while removing their download history', async () => {
    await fakeBrowser.storage.local.set({ localDownloadIds: [4] });
    downloads.removeFile.mockRejectedValue(Error('Arquivo removido'));
    await saveLocalBackup(backup, 1);
    expect(downloads.erase).toHaveBeenCalledWith({ id: 4 });
    expect(await fakeBrowser.storage.local.get('localDownloadIds')).toEqual({ localDownloadIds: [5] });
  });
});
