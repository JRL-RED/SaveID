import { backupCounts, createBackup, parseBackup, restoreBackup } from './backup';
import { uploadBackup, listBackups, downloadBackup } from './drive';
import { saveLocalBackup } from './local';
import { connect, disconnect } from './auth';
import { getSettings, getStatus, saveSettings, setStatus } from './settings';
import { FREQUENCY_MINUTES, type MessageType, type Settings } from './types';

export async function scheduleBackup(): Promise<void> {
  const { onboardingDone, frequency } = await getSettings();
  if (!onboardingDone) { await browser.alarms.clear('saveid-backup'); return; }
  const periodInMinutes = FREQUENCY_MINUTES[frequency];
  const alarm = await browser.alarms.get('saveid-backup');
  if (alarm?.periodInMinutes !== periodInMinutes) {
    await browser.alarms.clear('saveid-backup');
    const { backupAttemptAt, status } = await browser.storage.local.get(['backupAttemptAt', 'status']);
    const lastBackupAt = (status as { lastBackupAt?: string } | undefined)?.lastBackupAt;
    let reference = Math.max(Date.parse(lastBackupAt ?? '') || 0, typeof backupAttemptAt === 'number' ? backupAttemptAt : 0);
    if (!reference) {
      reference = Date.now();
      await browser.storage.local.set({ backupAttemptAt: reference });
    }
    const due = reference + periodInMinutes * 60000;
    await browser.alarms.create('saveid-backup', { periodInMinutes, when: due <= Date.now() ? Date.now() + 60000 : due });
  }
}
let running: Promise<void> | undefined;
export function runBackup(): Promise<void> {
  if (running) return running;
  running = (async () => {
    const settings = await getSettings();
    if (!settings.onboardingDone) return;
    const destinations: ('local' | 'drive')[] = settings.destination === 'both' ? ['local', 'drive'] : [settings.destination];
    let failedDestination: 'local' | 'drive' = settings.destination === 'drive' ? 'drive' : 'local';
    try {
      await browser.storage.local.set({ backupAttemptAt: Date.now() });
      const backup = await createBackup();
      try {
        parseBackup(backup);
        // O JSON também precisa caber no limite do importador, incluindo escapes e estrutura.
        parseBackup(JSON.stringify(backup));
      } catch (error) {
        throw new Error(`O backup não foi salvo: ${error instanceof Error ? error.message : String(error)}`);
      }
      const results = await Promise.allSettled(destinations.map((destination) =>
        destination === 'local' ? saveLocalBackup(backup, settings.retention) : uploadBackup(backup, settings.retention),
      ));
      const failed = results.findIndex((result) => result.status === 'rejected');
      if (failed >= 0) {
        failedDestination = destinations[failed]!;
        throw (results[failed] as PromiseRejectedResult).reason;
      }
      await setStatus({ lastBackupAt: new Date().toISOString(), lastCounts: backupCounts(backup), lastError: undefined });
      await browser.action.setBadgeText({ text: '' });
    } catch (error) {
      await setStatus({ lastError: {
        message: error instanceof Error ? error.message : String(error),
        at: new Date().toISOString(), destination: failedDestination,
      } });
      await browser.action.setBadgeBackgroundColor({ color: '#d00' });
      await browser.action.setBadgeText({ text: '!' });
      throw error;
    }
  })().finally(() => { running = undefined; });
  return running;
}

let restoring: Promise<unknown> = Promise.resolve();
function queueRestore(task: () => Promise<unknown>): Promise<unknown> {
  const next = restoring.then(task);
  restoring = next.catch(() => {});
  return next;
}

export function routeMessages(): void {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const base = browser.runtime.getURL('/');
    if (sender.id !== browser.runtime.id || !sender.url?.startsWith(base)) { sendResponse({ ok: false, error: 'Remetente inválido.' }); return; }
    (async () => {
      if (!message || typeof message !== 'object') throw new Error('Mensagem desconhecida.');
      const m = message as { type: MessageType; settings?: Partial<Settings>; backup?: unknown; id?: string };
      let data: unknown;
      switch (m.type as MessageType) {
        case 'get-state': data = { settings: await getSettings(), status: await getStatus() }; break;
        case 'save-settings': { const { onboardingDone: _ignored, ...settings } = m.settings ?? {}; data = { settings: await saveSettings(settings) }; await scheduleBackup(); break; }
        case 'backup-now': await runBackup(); data = { status: await getStatus() }; break;
        case 'finish-onboarding': data = { settings: await saveSettings({ onboardingDone: true }) }; await scheduleBackup(); break;
        case 'drive-connect': await connect(); data = { status: await getStatus() }; break;
        case 'drive-disconnect': await disconnect(); data = { status: await getStatus() }; break;
        case 'drive-list': data = { backups: await listBackups() }; break;
        case 'restore-file': data = await queueRestore(() => restoreBackup(parseBackup(m.backup))); break;
        case 'restore-drive': data = await queueRestore(async () => { const refs = m.id ? undefined : await listBackups(); const id = m.id ?? refs?.[0]?.id; if (!id) throw new Error('Nenhum backup encontrado no Drive.'); const raw = await downloadBackup(id); return restoreBackup(parseBackup(raw)); }); break;
        default: throw new Error('Mensagem desconhecida.');
      }
      return { ok: true, data };
    })().then(sendResponse, (e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    return true;
  });
}
