import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
vi.mock('./auth', () => ({ isConnected: vi.fn(async () => true) }));
import { isConnected } from './auth';
import { getSettings, getStatus, saveSettings, setStatus } from './settings';

beforeEach(async () => { vi.stubGlobal('browser', fakeBrowser); await fakeBrowser.reset(); vi.resetAllMocks(); });
describe('settings', () => {
  it('uses defaults, persists partial settings and reflects Drive connection', async () => {
    expect((await getSettings()).frequency).toBe('daily');
    expect((await saveSettings({ frequency: 'weekly' })).frequency).toBe('weekly');
    expect((await getStatus()).driveConnected).toBe(true);
  });
  it.each([0, 51, 2.5, '2'])('rejects invalid retention %s', async (retention) => {
    await expect(saveSettings({ retention: retention as number })).rejects.toThrow('Escolha entre 1 e 50 backups');
  });
  it('merges stored status and checks the current connection rather than a stale flag', async () => {
    await setStatus({ lastBackupAt: 'previous', driveConnected: true });
    vi.mocked(isConnected).mockResolvedValueOnce(false);
    expect(await getStatus()).toEqual({ lastBackupAt: 'previous', driveConnected: false });
    await setStatus({ lastError: { message: 'Erro', at: 'now', destination: 'local' } });
    expect(await getStatus()).toMatchObject({ lastBackupAt: 'previous', lastError: { message: 'Erro' } });
  });
  it('rejects invalid destination and frequency', async () => {
    await expect(saveSettings({ destination: 'cloud' as never })).rejects.toThrow('destino válido');
    await expect(saveSettings({ frequency: 'monthly' as never })).rejects.toThrow('frequência válida');
  });
});
