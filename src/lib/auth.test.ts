import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { connect, disconnect, DriveAuthError, getToken, isConnected } from './auth';

const NOW = Date.parse('2026-11-25T12:00:00Z');
const CHROME_REDIRECT = 'https://saveid.chromiumapp.org/';
const FIREFOX_REDIRECT = 'https://hash.extensions.allizom.org/';
let redirect = CHROME_REDIRECT;
const fetchMock = vi.fn<typeof fetch>();
const launch = vi.fn(async ({ url }: { url: string }): Promise<string | undefined> => {
  const state = new URL(url).searchParams.get('state')!;
  return `${redirect}#${new URLSearchParams({ access_token: 'secret-token', expires_in: '3600', state })}`;
});

beforeEach(() => {
  fakeBrowser.reset();
  redirect = CHROME_REDIRECT;
  vi.stubEnv('WXT_GOOGLE_CLIENT_ID', 'saveid.apps.googleusercontent.com');
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.spyOn(fakeBrowser.identity, 'getRedirectURL').mockImplementation(() => redirect);
  vi.spyOn(fakeBrowser.identity, 'launchWebAuthFlow').mockImplementation(launch);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('conexão OAuth', () => {
  it.each([CHROME_REDIRECT, FIREFOX_REDIRECT])('conecta com %s e guarda o token apenas na sessão', async uri => {
    redirect = uri;
    await connect();
    expect(await isConnected()).toBe(true);
    expect(await getToken()).toBe('secret-token');
    expect(launch).toHaveBeenCalledTimes(1);
    const options = vi.mocked(fakeBrowser.identity.launchWebAuthFlow).mock.calls[0]![0];
    const auth = new URL(options.url);
    expect(options.interactive).toBe(true);
    expect(auth.origin + auth.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(auth.searchParams)).toMatchObject({
      client_id: 'saveid.apps.googleusercontent.com', response_type: 'token', redirect_uri: uri,
      scope: 'https://www.googleapis.com/auth/drive.file',
    });
    expect(auth.searchParams.get('state')).toMatch(/^[0-9a-f]{64}$/);
    expect(auth.searchParams.has('prompt')).toBe(false);
    expect(await fakeBrowser.storage.session.get(null)).toEqual({
      driveAuth: { accessToken: 'secret-token', expiresAt: NOW + 3_600_000 },
    });
    expect(await fakeBrowser.storage.local.get(null)).toEqual({ driveConnected: true });
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('getToken(true) abre um novo fluxo interativo com state novo mesmo com token válido', async () => {
    await connect();
    await getToken(true);
    const calls = vi.mocked(fakeBrowser.identity.launchWebAuthFlow).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]![0].interactive).toBe(true);
    expect(new URL(calls[0]![0].url).searchParams.get('state')).not.toBe(new URL(calls[1]![0].url).searchParams.get('state'));
  });

  it('rejeita state divergente sem guardar credenciais', async () => {
    launch.mockResolvedValueOnce(`${redirect}#state=errado&access_token=secret-token&expires_in=3600`);
    await expect(connect()).rejects.toThrow(DriveAuthError);
    expect(await fakeBrowser.storage.session.get(null)).toEqual({});
    expect(await isConnected()).toBe(false);
  });

  it.each(['0', '-1', 'NaN', 'Infinity', '1e308', ''])('rejeita expires_in inválido (%s)', async expires => {
    launch.mockImplementationOnce(async ({ url }) => `${redirect}#${new URLSearchParams({
      state: new URL(url).searchParams.get('state')!, access_token: 'secret-token', expires_in: expires,
    })}`);
    await expect(connect()).rejects.toThrow(DriveAuthError);
    expect(await fakeBrowser.storage.session.get(null)).toEqual({});
  });

  it('rejeita callback de outro domínio mesmo com state correto', async () => {
    launch.mockImplementationOnce(async ({ url }) => `https://example.org/#${new URLSearchParams({
      state: new URL(url).searchParams.get('state')!, access_token: 'secret-token', expires_in: '3600',
    })}`);
    await expect(connect()).rejects.toThrow(DriveAuthError);
  });

  it.each(['', '  ', 'PLACEHOLDER', 'abc-placeholder.apps.googleusercontent.com'])('recusa Client ID não configurado (%s)', async clientId => {
    vi.stubEnv('WXT_GOOGLE_CLIENT_ID', clientId);
    await expect(connect()).rejects.toThrow('Client ID do Google não configurado');
    expect(launch).not.toHaveBeenCalled();
  });
});

describe('renovação e desconexão', () => {
  it.each([NOW - 1, NOW + 59_000])('renova silenciosamente token vencido ou perto de vencer (%s)', async expiresAt => {
    await fakeBrowser.storage.local.set({ driveConnected: true });
    await fakeBrowser.storage.session.set({ driveAuth: { accessToken: 'expired-token', expiresAt } });
    expect(await getToken(false)).toBe('secret-token');
    const options = vi.mocked(fakeBrowser.identity.launchWebAuthFlow).mock.calls[0]![0];
    expect(options.interactive).toBe(false);
    expect(new URL(options.url).searchParams.get('prompt')).toBe('none');
  });

  it('renova depois de reiniciar o navegador sem guardar token em disco', async () => {
    await fakeBrowser.storage.local.set({ driveConnected: true });
    expect(await getToken()).toBe('secret-token');
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('falha silenciosa pede reconexão e não expõe a mensagem do provedor', async () => {
    await fakeBrowser.storage.local.set({ driveConnected: true });
    await fakeBrowser.storage.session.set({ driveAuth: { accessToken: 'expired-token', expiresAt: NOW - 1 } });
    launch.mockRejectedValueOnce(new Error('https://callback/#access_token=secret-token'));
    await expect(getToken(false)).rejects.toThrow('Reconecte o Google Drive');
    expect(await fakeBrowser.storage.session.get(null)).toEqual({});
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it('não tenta conectar silenciosamente quem nunca conectou', async () => {
    await expect(getToken()).rejects.toThrow(DriveAuthError);
    expect(launch).not.toHaveBeenCalled();
  });

  it.each([false, true])('revoga e remove só os dados do Drive, inclusive com falha de rede (%s)', async offline => {
    await connect();
    await fakeBrowser.storage.local.set({ driveFolderId: 'folder', settings: { retention: 5 } });
    if (offline) fetchMock.mockRejectedValueOnce(new Error('offline'));
    else fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }));
    await disconnect();
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(new URL(String(url)).origin + new URL(String(url)).pathname).toBe('https://oauth2.googleapis.com/revoke');
    expect(new URL(String(url)).searchParams.get('token')).toBe('secret-token');
    expect(options?.method).toBe('POST');
    expect(await isConnected()).toBe(false);
    expect(await fakeBrowser.storage.session.get(null)).toEqual({});
    expect(await fakeBrowser.storage.local.get(null)).toEqual({ settings: { retention: 5 } });
    await expect(getToken()).rejects.toThrow(DriveAuthError);
  });
});
