import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { connect, DriveAuthError } from './auth';
import { downloadBackup, listBackups, uploadBackup } from './drive';
import { backupFileName, type BackupFile } from './types';

const fetchMock = vi.fn<typeof fetch>();
const launch = vi.fn(async ({ url }: { url: string }): Promise<string> =>
  `https://saveid.chromiumapp.org/#${new URLSearchParams({
    state: new URL(url).searchParams.get('state')!, access_token: 'renewed-secret', expires_in: '3600',
  })}`);
const backup: BackupFile = {
  format: 'saveid-backup', version: 1, createdAt: '2026-11-25T12:00:00.000Z',
  browser: 'chrome', bookmarks: [], extensions: [],
};
const folder = { id: 'folder', name: 'SaveID', mimeType: 'application/vnd.google-apps.folder' };
const file = (id: string, createdTime: string, name = `saveid-${id}.json`) => ({ id, name, createdTime, mimeType: 'application/json' });
const uploaded = file('new', backup.createdAt, backupFileName(new Date(backup.createdAt)));
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const httpError = (status: number, reason = 'backendError') => json({ error: {
  message: 'server echoed secret-token', errors: [{ reason }],
} }, status);
const callUrl = (index: number) => new URL(String(fetchMock.mock.calls[index]![0]));
const callOptions = (index: number) => fetchMock.mock.calls[index]![1]!;

beforeEach(async () => {
  fakeBrowser.reset();
  fetchMock.mockReset();
  launch.mockClear();
  vi.stubEnv('WXT_GOOGLE_CLIENT_ID', 'saveid.apps.googleusercontent.com');
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(fakeBrowser.identity, 'getRedirectURL').mockReturnValue('https://saveid.chromiumapp.org/');
  vi.spyOn(fakeBrowser.identity, 'launchWebAuthFlow').mockImplementation(launch);
  await fakeBrowser.storage.local.set({ driveConnected: true });
  await fakeBrowser.storage.session.set({ driveAuth: { accessToken: 'secret-token', expiresAt: Date.now() + 3_600_000 } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('arquivos no Drive', () => {
  it('conecta, cria a pasta, envia multipart, lista e baixa o backup', async () => {
    await connect();
    fetchMock.mockResolvedValueOnce(json({ files: [] }))
      .mockResolvedValueOnce(json(folder))
      .mockResolvedValueOnce(json(uploaded))
      .mockResolvedValueOnce(json({ files: [uploaded] }))
      .mockResolvedValueOnce(json(folder))
      .mockResolvedValueOnce(json({ files: [uploaded] }))
      .mockResolvedValueOnce(json(backup));
    const ref = { id: uploaded.id, name: uploaded.name, createdAt: uploaded.createdTime };
    expect(await uploadBackup(backup, 10)).toEqual(ref);
    expect(await listBackups()).toEqual([ref]);
    expect(await downloadBackup('new')).toEqual(backup);
    expect(callUrl(0).searchParams.get('q')).toBe("mimeType = 'application/vnd.google-apps.folder' and name = 'SaveID' and trashed = false");
    expect(JSON.parse(String(callOptions(1).body))).toEqual({ name: 'SaveID', mimeType: folder.mimeType });
    expect(callUrl(2).pathname).toBe('/upload/drive/v3/files');
    expect(callUrl(2).searchParams.get('uploadType')).toBe('multipart');
    const headers = new Headers(callOptions(2).headers);
    expect(headers.get('Content-Type')).toMatch(/^multipart\/related; boundary=saveid_/);
    const body = String(callOptions(2).body);
    const boundary = headers.get('Content-Type')!.split('boundary=')[1]!;
    const parts = body.split(`--${boundary}`);
    expect(JSON.parse(parts[1]!.split('\r\n\r\n')[1]!.trim())).toEqual({
      name: backupFileName(new Date(backup.createdAt)), parents: ['folder'], mimeType: 'application/json',
    });
    expect(JSON.parse(parts[2]!.split('\r\n\r\n')[1]!.trim())).toEqual(backup);
    expect(body).not.toContain('secret');
    expect(callUrl(6).searchParams.get('alt')).toBe('media');
    for (const [, options] of fetchMock.mock.calls) expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer renewed-secret');
    expect(await fakeBrowser.storage.local.get(null)).toEqual({ driveConnected: true, driveFolderId: 'folder' });
  });

  it('reutiliza pasta existente e pagina, ordena e filtra backups', async () => {
    fetchMock.mockResolvedValueOnce(json({ files: [folder] }))
      .mockResolvedValueOnce(json({ files: [file('new', '2026-11-25T12:00:00Z'), file('unrelated', '2026-11-26T12:00:00Z', 'notes.json')], nextPageToken: 'next' }))
      .mockResolvedValueOnce(json({ files: [file('old', '2026-11-24T12:00:00Z'), file('text', '2026-11-24T12:00:00Z', 'saveid-keep.txt')] }));
    expect((await listBackups()).map(item => item.id)).toEqual(['new', 'old']);
    expect(callUrl(1).searchParams.get('orderBy')).toBe('createdTime desc');
    expect(callUrl(2).searchParams.get('pageToken')).toBe('next');
    expect(fetchMock.mock.calls.every(([, options]) => !options?.method)).toBe(true);
  });

  it('recria pasta em cache que devolve 404', async () => {
    await fakeBrowser.storage.local.set({ driveFolderId: 'deleted' });
    fetchMock.mockResolvedValueOnce(httpError(404)).mockResolvedValueOnce(json({ files: [] }))
      .mockResolvedValueOnce(json(folder)).mockResolvedValueOnce(json({ files: [] }));
    expect(await listBackups()).toEqual([]);
    expect(callUrl(0).pathname).toBe('/drive/v3/files/deleted');
    expect(callOptions(2).method).toBe('POST');
    expect((await fakeBrowser.storage.local.get('driveFolderId')).driveFolderId).toBe('folder');
  });

  it('escapa aspas e barras do id da pasta na query', async () => {
    const id = "folder'\\value";
    await fakeBrowser.storage.local.set({ driveFolderId: id });
    fetchMock.mockResolvedValueOnce(json({ ...folder, id })).mockResolvedValueOnce(json({ files: [] }));
    await listBackups();
    expect(callUrl(0).pathname).toBe(`/drive/v3/files/${encodeURIComponent(id)}`);
    expect(callUrl(1).searchParams.get('q')).toBe("'folder\\'\\\\value' in parents and trashed = false");
  });

  it('devolve JSON sem validar seu formato', async () => {
    fetchMock.mockResolvedValueOnce(json({ version: 'invalid' }));
    expect(await downloadBackup('id/with?special')).toEqual({ version: 'invalid' });
    expect(callUrl(0).pathname).toBe('/drive/v3/files/id%2Fwith%3Fspecial');
  });
});

describe('retenção', () => {
  it.each([1, 2, 3])('mantém exatamente %s backups e preserva outros arquivos, inclusive entre páginas', async retention => {
    const old = file('old', '2026-11-23T12:00:00Z');
    const middle = file('middle', '2026-11-24T12:00:00Z');
    const unrelated = file('notes', '2026-11-22T12:00:00Z', 'notes.json');
    fetchMock.mockResolvedValueOnce(json({ files: [folder] })).mockResolvedValueOnce(json(uploaded))
      .mockResolvedValueOnce(json({ files: [uploaded, middle, unrelated], nextPageToken: 'older' }))
      .mockResolvedValueOnce(json({ files: [old, file('text', old.createdTime, 'saveid-keep.txt'), { ...folder, name: 'saveid-folder.json' }] }))
      .mockImplementation(async () => new Response(null, { status: 204 }));
    await uploadBackup(backup, retention);
    const deleted = fetchMock.mock.calls.filter(([, options]) => options?.method === 'DELETE').map(([url]) => new URL(String(url)).pathname.split('/').at(-1));
    expect(deleted).toEqual(['new', 'middle', 'old'].slice(retention));
    expect(3 - deleted.length).toBe(retention);
    expect(callUrl(3).searchParams.get('pageToken')).toBe('older');
    expect(fetchMock.mock.calls.findIndex(([, options]) => options?.method === 'DELETE')).toBe(retention < 3 ? 4 : -1);
  });

  it('não lista nem apaga backups quando o envio falha', async () => {
    fetchMock.mockResolvedValueOnce(json({ files: [folder] })).mockResolvedValueOnce(httpError(400));
    await expect(uploadBackup(backup, 1)).rejects.toThrow('HTTP 400');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'DELETE')).toBe(false);
  });

  it('inclui o backup recém enviado se ele ainda não aparecer na listagem', async () => {
    fetchMock.mockResolvedValueOnce(json({ files: [folder] })).mockResolvedValueOnce(json(uploaded))
      .mockResolvedValueOnce(json({ files: [file('old', '2026-11-24T12:00:00Z')] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await uploadBackup(backup, 1);
    expect(callUrl(3).pathname).toBe('/drive/v3/files/old');
  });

  it.each([0, -1, 51, 1.5, NaN])('recusa retenção inválida (%s) antes de gravar ou apagar', async retention => {
    await expect(uploadBackup(backup, retention)).rejects.toThrow('retenção');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('erros HTTP e credenciais', () => {
  it('401 invalida o token, renova silenciosamente uma vez e repete com o novo Bearer', async () => {
    const storageRemove = vi.spyOn(fakeBrowser.storage.session, 'remove');
    fetchMock.mockResolvedValueOnce(httpError(401)).mockResolvedValueOnce(json(backup));
    expect(await downloadBackup('backup')).toEqual(backup);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(storageRemove).toHaveBeenCalledWith('driveAuth');
    expect(new Headers(callOptions(0).headers).get('Authorization')).toBe('Bearer secret-token');
    expect(new Headers(callOptions(1).headers).get('Authorization')).toBe('Bearer renewed-secret');
    const auth = vi.mocked(fakeBrowser.identity.launchWebAuthFlow).mock.calls[0]![0];
    expect(auth.interactive).toBe(false);
    expect(new URL(auth.url).searchParams.get('prompt')).toBe('none');
  });

  it('não repete renovação quando o novo token também recebe 401', async () => {
    fetchMock.mockResolvedValueOnce(httpError(401)).mockResolvedValueOnce(httpError(401));
    await expect(downloadBackup('backup')).rejects.toThrow('HTTP 401');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(await fakeBrowser.storage.session.get(null)).toEqual({});
  });

  it('falha de renovação após 401 propaga DriveAuthError sem nova requisição', async () => {
    launch.mockRejectedValueOnce(new Error('login_required'));
    fetchMock.mockResolvedValueOnce(httpError(401));
    await expect(downloadBackup('backup')).rejects.toThrow(DriveAuthError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([429, 500, 503])('HTTP %s espera, repete uma vez e dá erro em pt-BR', async status => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => httpError(status));
    const rejected = expect(downloadBackup('backup')).rejects.toThrow(new RegExp(`HTTP ${status}.*(?:limite|serviço)`));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(launch).not.toHaveBeenCalled();
  });

  it.each(['userRateLimitExceeded', 'storageQuotaExceeded', 'dailyLimitExceeded'])('403 de cota (%s) recebe só uma nova tentativa', async reason => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => httpError(403, reason));
    const rejected = expect(downloadBackup('backup')).rejects.toThrow('HTTP 403');
    await vi.advanceTimersByTimeAsync(500);
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uma falha transitória pode recuperar na nova tentativa', async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(httpError(429)).mockResolvedValueOnce(json(backup));
    const pending = downloadBackup('backup');
    await vi.advanceTimersByTimeAsync(500);
    expect(await pending).toEqual(backup);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([400, 403, 404])('HTTP %s comum não repete nem reproduz resposta do servidor', async status => {
    fetchMock.mockResolvedValueOnce(httpError(status, 'insufficientPermissions'));
    const error = await downloadBackup('backup').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(`HTTP ${status}`);
    expect((error as Error).message).not.toContain('secret-token');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('erro de rede não vaza detalhes de fetch', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Bearer secret-token'));
    await expect(downloadBackup('backup')).rejects.toThrow('Não foi possível acessar o Google Drive. Verifique sua conexão.');
  });

  it('token malformado não vaza em erros nativos de Headers', async () => {
    await fakeBrowser.storage.session.set({ driveAuth: { accessToken: 'secret\ntoken', expiresAt: Date.now() + 3_600_000 } });
    await expect(downloadBackup('backup')).rejects.toThrow('Não foi possível acessar o Google Drive. Verifique sua conexão.');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
