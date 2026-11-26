import { DEFAULT_SETTINGS, RETENTION_MAX, RETENTION_MIN, type Settings, type Status } from './types';
import { isConnected } from './auth';

const SETTINGS = 'settings';
const STATUS = 'status';

export async function getSettings(): Promise<Settings> {
  const { [SETTINGS]: stored } = await browser.storage.local.get(SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(stored as Partial<Settings> | undefined) };
}
export async function saveSettings(partial: Partial<Settings>): Promise<Settings> {
  const next = { ...await getSettings(), ...partial };
  if (!['local', 'drive', 'both'].includes(next.destination)) throw new Error('Escolha um destino válido.');
  if (!['hourly', 'daily', 'weekly'].includes(next.frequency)) throw new Error('Escolha uma frequência válida.');
  if (!Number.isInteger(next.retention) || next.retention < RETENTION_MIN || next.retention > RETENTION_MAX) throw new Error(`Escolha entre ${RETENTION_MIN} e ${RETENTION_MAX} backups`);
  await browser.storage.local.set({ [SETTINGS]: next });
  return next;
}
export async function getStatus(): Promise<Status> {
  const { [STATUS]: stored } = await browser.storage.local.get(STATUS);
  return { ...(stored as Partial<Status> | undefined), driveConnected: await isConnected() } as Status;
}
export async function setStatus(partial: Partial<Status>): Promise<Status> {
  const { [STATUS]: stored } = await browser.storage.local.get(STATUS);
  const next: Status = { driveConnected: false, ...(stored as Partial<Status> | undefined), ...partial };
  await browser.storage.local.set({ [STATUS]: next });
  return next;
}
