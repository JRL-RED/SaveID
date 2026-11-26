import { backupFileName, type BackupFile } from './types';

const IDS = 'localDownloadIds';
type DownloadListener = Parameters<typeof browser.downloads.onChanged.addListener>[0];

function waitForDownload(id: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (state: string | undefined) => {
      if (settled || (state !== 'complete' && state !== 'interrupted')) return;
      settled = true;
      browser.downloads.onChanged.removeListener(changed);
      state === 'complete' ? resolve() : reject(new Error('O download do backup foi interrompido.'));
    };
    const changed: DownloadListener = (delta) => {
      if (delta.id === id) finish(delta.state?.current);
    };
    browser.downloads.onChanged.addListener(changed);
    // O download pode ter terminado antes de registrarmos o listener.
    void browser.downloads.search({ id }).then(([item]) => {
      if (item) finish(item.state);
      else if (!settled) {
        settled = true;
        browser.downloads.onChanged.removeListener(changed);
        reject(new Error('Download do backup não encontrado.'));
      }
    }, (error) => {
      if (settled) return;
      settled = true;
      browser.downloads.onChanged.removeListener(changed);
      reject(error);
    });
  });
}

export async function saveLocalBackup(backup: BackupFile, retention: number): Promise<void> {
  const json = JSON.stringify(backup);
  const blobUrl = typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL(new Blob([json], { type: 'application/json' })) : undefined;
  const url = blobUrl ?? `data:application/json;base64,${btoa(Array.from(new TextEncoder().encode(json), (byte) => String.fromCharCode(byte)).join(''))}`;
  // Chrome: esconde o aviso de download enquanto salva (permissão downloads.ui). O Firefox não tem como esconder.
  const ui = browser.downloads.setUiOptions?.bind(browser.downloads);
  let id: number;
  try {
    await ui?.({ enabled: false }).catch(() => {});
    id = await browser.downloads.download({ url, filename: `SaveID/${backupFileName(new Date(backup.createdAt))}`, saveAs: false, conflictAction: 'uniquify' });
    const { [IDS]: saved } = await browser.storage.local.get(IDS);
    await browser.storage.local.set({ [IDS]: [...(Array.isArray(saved) ? saved as number[] : []), id] });
    try {
      await waitForDownload(id);
    } catch (error) {
      const items = await browser.downloads.search({ id }).catch(() => undefined);
      if (items && (!items[0] || items[0].state === 'interrupted')) {
        const { [IDS]: tracked } = await browser.storage.local.get(IDS);
        await browser.storage.local.set({ [IDS]: (tracked as number[]).filter((trackedId) => trackedId !== id) });
      }
      throw error;
    }
  } finally {
    await ui?.({ enabled: true }).catch(() => {});
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
  const { [IDS]: saved } = await browser.storage.local.get(IDS);
  const ids = Array.isArray(saved) ? saved as number[] : [];
  const complete: number[] = [];
  const pending: number[] = [];
  for (const trackedId of ids) {
    const [item] = await browser.downloads.search({ id: trackedId });
    if (item?.state === 'complete') complete.push(trackedId);
    else if (item?.state === 'in_progress') pending.push(trackedId);
  }
  // Nunca remover o arquivo que esta chamada acabou de criar.
  const remove = complete.filter((trackedId) => trackedId !== id).slice(0, Math.max(0, complete.length - retention));
  await browser.storage.local.set({ [IDS]: ids.filter((trackedId) => !remove.includes(trackedId) && (complete.includes(trackedId) || pending.includes(trackedId))) });
  for (const oldId of remove) {
    // Em sequência: erase apaga o registro de que removeFile precisa para achar o arquivo.
    await browser.downloads.removeFile(oldId).catch(() => {});
    await browser.downloads.erase({ id: oldId }).catch(() => {});
  }
}
