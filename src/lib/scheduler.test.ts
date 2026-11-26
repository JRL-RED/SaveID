import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
vi.mock('wxt/browser', () => ({ get browser() { return Reflect.get(globalThis, 'browser'); } }));
vi.mock('./backup', () => ({ backupCounts: vi.fn(), createBackup: vi.fn(async () => ({ createdAt: '2026-11-25T10:00:00Z' })), parseBackup: vi.fn((x) => x), restoreBackup: vi.fn(async () => ({ bookmarksCreated: 1 })) }));
vi.mock('./drive', () => ({ uploadBackup: vi.fn(async () => ({})), listBackups: vi.fn(async () => []), downloadBackup: vi.fn() }));
vi.mock('./local', () => ({ saveLocalBackup: vi.fn(async () => {}) }));
vi.mock('./auth', () => ({ connect: vi.fn(), disconnect: vi.fn(), isConnected: vi.fn(async () => false) }));
import { backupCounts, createBackup, parseBackup, restoreBackup } from './backup';
import { uploadBackup, listBackups, downloadBackup } from './drive';
import { connect, disconnect } from './auth';
import { saveLocalBackup } from './local';
import { runBackup, routeMessages, scheduleBackup } from './scheduler';
import { FREQUENCY_MINUTES } from './types';
import { memoryBrowser } from './test-helpers/browser';

type MessageListener = Parameters<typeof browser.runtime.onMessage.addListener>[0];
let listener: MessageListener;
let alarm: { periodInMinutes: number } | undefined;
const alarms = {
  get: vi.fn(async () => alarm),
  clear: vi.fn(async () => { alarm = undefined; return true; }),
  create: vi.fn(async (_name: string, info: { periodInMinutes: number }) => { alarm = info; }),
};
const action = { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() };
const ownSender = { id: 'saveid', url: 'chrome-extension://saveid/popup.html' };

beforeEach(async () => {
  await fakeBrowser.reset();
  vi.resetAllMocks();
  alarm = undefined;
  vi.stubGlobal('browser', {
    storage: fakeBrowser.storage, alarms, action,
    runtime: { id: 'saveid', getURL: (path: string) => `chrome-extension://saveid${path}`, onMessage: { addListener: (callback: MessageListener) => { listener = callback; } } },
  });
  routeMessages();
});
afterEach(() => vi.unstubAllGlobals());

function message(request: unknown, sender = ownSender): Promise<any> {
  return new Promise((resolve) => {
    const keepAlive = listener(request, sender, resolve);
    if (sender === ownSender) expect(keepAlive).toBe(true);
  });
}

describe('scheduler', () => {
  it.each(Object.entries(FREQUENCY_MINUTES))('changes to %s and preserves an existing matching alarm', async (frequency, periodInMinutes) => {
    alarm = { periodInMinutes: 15 };
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true, frequency } });
    await scheduleBackup();
    expect(alarms.create).toHaveBeenCalledExactlyOnceWith('saveid-backup', { periodInMinutes, when: expect.any(Number) });
    await scheduleBackup();
    expect(alarms.create).toHaveBeenCalledTimes(1);
    expect(alarms.clear).toHaveBeenCalledTimes(1);
  });
  it('clears stale alarms and never runs before onboarding; finishing schedules', async () => {
    alarm = { periodInMinutes: 60 };
    await scheduleBackup(); await runBackup();
    expect(alarm).toBeUndefined();
    expect(alarms.create).not.toHaveBeenCalled();
    expect(createBackup).not.toHaveBeenCalled();
    expect(await message({ type: 'finish-onboarding' })).toMatchObject({ ok: true, data: { settings: { onboardingDone: true } } });
    expect(alarms.create).toHaveBeenCalledExactlyOnceWith('saveid-backup', { periodInMinutes: 1440, when: expect.any(Number) });
  });
  it.each([8, 2])('recovers the weekly deadline after %s days without an alarm', async (days) => {
    vi.useFakeTimers();
    try {
      const now = new Date('2026-11-25T12:00:00Z').getTime();
      vi.setSystemTime(now);
      await fakeBrowser.storage.local.set({ settings: { onboardingDone: true, frequency: 'weekly' }, status: { lastBackupAt: new Date(now - days * 86400000).toISOString() } });
      await scheduleBackup();
      expect(alarms.create).toHaveBeenCalledWith('saveid-backup', { periodInMinutes: 10080, when: now + (days === 8 ? 60000 : 5 * 86400000) });
    } finally { vi.useRealTimers(); }
  });
  it('preserves the initial reference across restarts even before the first backup', async () => {
    vi.useFakeTimers();
    try {
      const now = new Date('2026-11-25T12:00:00Z').getTime();
      vi.setSystemTime(now);
      await fakeBrowser.storage.local.set({ settings: { onboardingDone: true, frequency: 'weekly' } });
      await scheduleBackup();
      alarm = undefined;
      vi.setSystemTime(now + 2 * 86400000);
      await scheduleBackup();
      expect(alarms.create).toHaveBeenLastCalledWith('saveid-backup', { periodInMinutes: 10080, when: now + 7 * 86400000 });
    } finally { vi.useRealTimers(); }
  });
  it('uses the last attempt as the reference after a failed backup', async () => {
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true, frequency: 'weekly' }, backupAttemptAt: Date.now() - 2 * 86400000 });
    await scheduleBackup();
    const { backupAttemptAt } = await fakeBrowser.storage.local.get('backupAttemptAt');
    expect(alarms.create).toHaveBeenCalledWith('saveid-backup', { periodInMinutes: 10080, when: (backupAttemptAt as number) + 7 * 86400000 });
  });
  it('rejects an unrestorable generated backup before touching either destination', async () => {
    const actual = await vi.importActual<typeof import('./backup')>('./backup');
    const invalid = { format: 'saveid-backup', version: 1, createdAt: '2026-11-25T12:00:00Z', browser: 'chrome', bookmarks: [{ kind: 'toolbar', children: Array.from({ length: 100001 }, () => ({ title: 'X', url: 'https://example.org/' })) }], extensions: [] };
    vi.mocked(createBackup).mockResolvedValueOnce(invalid as never);
    vi.mocked(parseBackup).mockImplementationOnce(actual.parseBackup);
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true, destination: 'both' } });
    await expect(runBackup()).rejects.toThrow(/não foi salvo.*limite/);
    expect(saveLocalBackup).not.toHaveBeenCalled();
    expect(uploadBackup).not.toHaveBeenCalled();
    expect(await fakeBrowser.storage.local.get('status')).toMatchObject({ status: { lastError: { message: expect.stringMatching(/não foi salvo.*limite/) } } });
  });
  it('also rejects serialized JSON that exceeds the importer size limit', async () => {
    const actual = await vi.importActual<typeof import('./backup')>('./backup');
    const backup = { format: 'saveid-backup', version: 1, createdAt: '2026-11-25T12:00:00Z', browser: 'chrome', bookmarks: [{ kind: 'toolbar', children: [{ title: '\n'.repeat(12500000), url: 'https://example.org/' }] }], extensions: [] };
    expect(() => actual.parseBackup(backup)).not.toThrow();
    vi.mocked(createBackup).mockResolvedValueOnce(backup as never);
    vi.mocked(parseBackup).mockImplementation(actual.parseBackup);
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true, destination: 'both' } });
    await expect(runBackup()).rejects.toThrow(/não foi salvo.*tamanho/);
    expect(saveLocalBackup).not.toHaveBeenCalled();
    expect(uploadBackup).not.toHaveBeenCalled();
  });
  it('records what the successful backup saved', async () => {
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true } });
    vi.mocked(backupCounts).mockReturnValue({ bookmarks: 1243, extensions: 18 });
    await runBackup();
    expect(await fakeBrowser.storage.local.get('status')).toMatchObject({ status: { lastBackupAt: expect.any(String), lastCounts: { bookmarks: 1243, extensions: 18 } } });
  });
  it('shares the exact promise for concurrent calls', async () => {
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true } });
    const first = runBackup();
    const second = runBackup();
    expect(first).toBe(second);
    await Promise.all([first, second]);
    expect(createBackup).toHaveBeenCalledTimes(1);
    await runBackup();
    expect(createBackup).toHaveBeenCalledTimes(2);
  });
  it.each(['drive', 'local'] as const)('keeps the other destination working if %s fails', async (destination) => {
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true, destination: 'both' }, status: { lastBackupAt: 'previous' } });
    vi.mocked(destination === 'drive' ? uploadBackup : saveLocalBackup).mockRejectedValueOnce(Error('Offline'));
    await expect(runBackup()).rejects.toThrow('Offline');
    expect(createBackup).toHaveBeenCalledTimes(1);
    expect(saveLocalBackup).toHaveBeenCalledTimes(1);
    expect(uploadBackup).toHaveBeenCalledTimes(1);
    expect(await fakeBrowser.storage.local.get('status')).toMatchObject({ status: { lastBackupAt: 'previous', lastError: { destination, message: 'Offline', at: expect.any(String) } } });
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '!' });
    expect(action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#d00' });
    await runBackup();
    const { status } = await fakeBrowser.storage.local.get('status');
    expect(status).toMatchObject({ lastBackupAt: expect.any(String) });
    expect((status as { lastError?: unknown }).lastError).toBeUndefined();
    expect(action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
  });
  it('records backup creation failures and releases the lock', async () => {
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true } });
    vi.mocked(createBackup).mockRejectedValueOnce(Error('Favoritos indisponíveis'));
    await expect(runBackup()).rejects.toThrow('Favoritos indisponíveis');
    expect(saveLocalBackup).not.toHaveBeenCalled();
    expect(await fakeBrowser.storage.local.get('status')).toMatchObject({ status: { lastError: { message: 'Favoritos indisponíveis' } } });
    await runBackup();
    expect(createBackup).toHaveBeenCalledTimes(2);
  });
});

describe('message router', () => {
  it.each([
    { id: 'other', url: ownSender.url },
    { id: 'saveid', url: 'https://example.org/' },
    { id: 'saveid', url: 'chrome-extension://saveid.evil/popup.html' },
    { id: 'saveid', url: '' },
  ])('rejects untrusted sender %j', async (sender) => {
    expect(await message({ type: 'finish-onboarding' }, sender)).toEqual({ ok: false, error: 'Remetente inválido.' });
    expect(alarms.create).not.toHaveBeenCalled();
  });
  it.each([null, {}, { type: 'unknown' }])('rejects unknown or malformed messages %j', async (request) => {
    expect(await message(request)).toEqual({ ok: false, error: 'Mensagem desconhecida.' });
  });
  it('removes onboardingDone from save-settings and schedules frequency changes', async () => {
    expect(await message({ type: 'save-settings', settings: { onboardingDone: true, frequency: 'weekly' } })).toMatchObject({ ok: true, data: { settings: { onboardingDone: false, frequency: 'weekly' } } });
    expect(alarms.create).not.toHaveBeenCalled();
    await message({ type: 'finish-onboarding' });
    expect(alarms.create).toHaveBeenLastCalledWith('saveid-backup', { periodInMinutes: 10080, when: expect.any(Number) });
    await message({ type: 'save-settings', settings: { onboardingDone: false, frequency: 'hourly' } });
    expect(alarms.create).toHaveBeenLastCalledWith('saveid-backup', { periodInMinutes: 60, when: expect.any(Number) });
    expect(await fakeBrowser.storage.local.get('settings')).toMatchObject({ settings: { onboardingDone: true } });
  });
  it('returns validation errors through sendResponse', async () => {
    expect(await message({ type: 'save-settings', settings: { retention: 0 } })).toEqual({ ok: false, error: 'Escolha entre 1 e 50 backups' });
  });
  it.each(['restore-file', 'restore-drive'])('serializes file restores with a parallel %s restore', async (type) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(restoreBackup).mockImplementationOnce(async () => { await gate; return { bookmarksCreated: 1 } as never; });
    vi.mocked(downloadBackup).mockResolvedValue({ second: true });
    const first = message({ type: 'restore-file', backup: { first: true } });
    await vi.waitFor(() => expect(restoreBackup).toHaveBeenCalledTimes(1));
    const second = message({ type, id: 'selected', backup: { second: true } });
    try {
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(restoreBackup).toHaveBeenCalledTimes(1);
    } finally { release(); await Promise.all([first, second]); }
    expect(restoreBackup).toHaveBeenCalledTimes(2);
  });
  it('reads a fresh tree for the second restoration and skips its duplicate URL', async () => {
    const actual = await vi.importActual<typeof import('./backup')>('./backup');
    const mem = memoryBrowser();
    vi.stubGlobal('browser', { ...Reflect.get(globalThis, 'browser'), bookmarks: mem.api.bookmarks, management: mem.api.management });
    vi.mocked(parseBackup).mockImplementation(actual.parseBackup);
    vi.mocked(restoreBackup).mockImplementation(actual.restoreBackup);
    const backup = { format: 'saveid-backup', version: 1, createdAt: '2026-11-25T12:00:00Z', browser: 'chrome', bookmarks: [{ kind: 'toolbar', children: [{ title: 'X', url: 'https://example.org/' }] }], extensions: [] };
    const results = await Promise.all([message({ type: 'restore-file', backup }), message({ type: 'restore-file', backup })]);
    expect(results.map((result) => result.data.bookmarksCreated)).toEqual([1, 0]);
    expect(mem.roots[0]!.children).toHaveLength(1);
  });
  it('continues the restore queue after an earlier restore fails', async () => {
    vi.mocked(restoreBackup).mockRejectedValueOnce(Error('Falhou'));
    const [first, second] = await Promise.all([message({ type: 'restore-file', backup: {} }), message({ type: 'restore-file', backup: {} })]);
    expect(first).toEqual({ ok: false, error: 'Falhou' });
    expect(second).toMatchObject({ ok: true });
  });
  it('parses file restores before applying them', async () => {
    const raw = { test: 'file' };
    expect(await message({ type: 'restore-file', backup: raw })).toMatchObject({ ok: true });
    expect(parseBackup).toHaveBeenCalledWith(raw);
    expect(restoreBackup).toHaveBeenCalledWith(raw);
    expect(alarms.create).not.toHaveBeenCalled();
  });
  it.each([undefined, 'selected'])('downloads and parses the requested or newest Drive backup (%s)', async (id) => {
    vi.mocked(listBackups).mockResolvedValueOnce([{ id: 'newest', name: 'new', createdAt: '2026-11-25' }]);
    vi.mocked(downloadBackup).mockResolvedValueOnce({ test: 'drive' });
    expect(await message({ type: 'restore-drive', id })).toMatchObject({ ok: true });
    expect(downloadBackup).toHaveBeenCalledWith(id ?? 'newest');
    expect(parseBackup).toHaveBeenCalledWith({ test: 'drive' });
    expect(restoreBackup).toHaveBeenCalledWith({ test: 'drive' });
    expect(listBackups).toHaveBeenCalledTimes(id ? 0 : 1);
  });
  it('reports when no Drive backup is available', async () => {
    expect(await message({ type: 'restore-drive' })).toEqual({ ok: false, error: 'Nenhum backup encontrado no Drive.' });
  });
  it('connects, disconnects and reads fresh status', async () => {
    expect(await message({ type: 'drive-connect' })).toMatchObject({ ok: true, data: { status: { driveConnected: false } } });
    expect(connect).toHaveBeenCalledOnce();
    expect(await message({ type: 'drive-disconnect' })).toMatchObject({ ok: true });
    expect(disconnect).toHaveBeenCalledOnce();
    expect(await message({ type: 'get-state' })).toMatchObject({ ok: true, data: { settings: { onboardingDone: false } } });
    expect(await message({ type: 'drive-list' })).toEqual({ ok: true, data: { backups: [] } });
  });
});


describe('background wiring', () => {
  it('registers synchronously, handles only its alarm, and opens onboarding only on install', async () => {
    const alarmListeners: ((alarm: { name: string }) => void)[] = [];
    const startupListeners: (() => void)[] = [];
    const installedListeners: ((details: { reason: string }) => void)[] = [];
    const tabs = { create: vi.fn() };
    const current = Reflect.get(globalThis, 'browser');
    vi.stubGlobal('browser', {
      ...current, tabs,
      alarms: { ...alarms, onAlarm: { addListener: (callback: (alarm: { name: string }) => void) => alarmListeners.push(callback) } },
      runtime: {
        ...current.runtime,
        onStartup: { addListener: (callback: () => void) => startupListeners.push(callback) },
        onInstalled: { addListener: (callback: (details: { reason: string }) => void) => installedListeners.push(callback) },
      },
    });
    const { default: background } = await import('../../entrypoints/background');
    background.main();
    expect(alarmListeners).toHaveLength(1);
    expect(startupListeners).toHaveLength(1);
    expect(installedListeners).toHaveLength(1);
    await fakeBrowser.storage.local.set({ settings: { onboardingDone: true } });
    alarmListeners[0]!({ name: 'unrelated' });
    expect(createBackup).not.toHaveBeenCalled();
    alarmListeners[0]!({ name: 'saveid-backup' });
    await vi.waitFor(() => expect(action.setBadgeText).toHaveBeenCalledWith({ text: '' }));
    expect(createBackup).toHaveBeenCalledTimes(1);
    startupListeners[0]!();
    await vi.waitFor(() => expect(alarms.create).toHaveBeenCalledTimes(1));
    installedListeners[0]!({ reason: 'update' });
    expect(tabs.create).not.toHaveBeenCalled();
    installedListeners[0]!({ reason: 'install' });
    expect(tabs.create).toHaveBeenCalledExactlyOnceWith({ url: 'chrome-extension://saveid/onboarding.html' });
    await vi.waitFor(() => expect(alarms.get).toHaveBeenCalledTimes(3));
    expect(alarms.create).toHaveBeenCalledTimes(1);
  });
});
