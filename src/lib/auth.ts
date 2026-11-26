export class DriveAuthError extends Error {
  constructor() {
    super('Reconecte o Google Drive');
    this.name = 'DriveAuthError';
  }
}

interface DriveAuth {
  accessToken: string;
  expiresAt: number;
}

async function authorize(clientId: string, interactive: boolean): Promise<string> {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
  const redirectUri = browser.identity.getRedirectURL();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'token',
    redirect_uri: redirectUri,
    scope: 'https://www.googleapis.com/auth/drive.file',
    state,
    ...(!interactive && { prompt: 'none' }),
  }).toString();

  try {
    const responseUrl = await browser.identity.launchWebAuthFlow({ url: url.href, interactive });
    if (!responseUrl) throw new DriveAuthError();
    const response = new URL(responseUrl);
    const params = new URLSearchParams(response.hash.slice(1));
    response.hash = '';
    const accessToken = params.get('access_token');
    const expiresIn = Number(params.get('expires_in'));
    const expiresAt = Date.now() + expiresIn * 1000;
    if (response.href !== redirectUri || params.get('state') !== state || params.has('error') ||
        !accessToken || !Number.isFinite(expiresAt) || expiresIn <= 0) {
      throw new DriveAuthError();
    }

    await browser.storage.session.set({ driveAuth: { accessToken, expiresAt } });
    await browser.storage.local.set({ driveConnected: true });
    return accessToken;
  } catch {
    await browser.storage.session.remove('driveAuth');
    // Errors from identity can contain the full callback URL, including its token.
    throw new DriveAuthError();
  }
}

export async function connect(): Promise<void> {
  await getToken(true);
  await browser.storage.local.remove('driveFolderId');
}

export async function disconnect(): Promise<void> {
  const { driveAuth } = await browser.storage.session.get<{ driveAuth?: DriveAuth }>('driveAuth');
  await browser.storage.session.remove('driveAuth');
  await browser.storage.local.remove(['driveConnected', 'driveFolderId']);
  if (driveAuth?.accessToken) {
    try {
      const url = new URL('https://oauth2.googleapis.com/revoke');
      url.searchParams.set('token', driveAuth.accessToken);
      await fetch(url.href, { method: 'POST' });
    } catch {
      // Local disconnection must succeed even when Google is offline.
    }
  }
}

export async function getToken(interactive = false): Promise<string> {
  const clientId = import.meta.env.WXT_GOOGLE_CLIENT_ID?.trim();
  if (!clientId || /PLACEHOLDER/i.test(clientId)) throw new Error('Client ID do Google não configurado');
  if (!interactive) {
    if (!await isConnected()) throw new DriveAuthError();
    const { driveAuth } = await browser.storage.session.get<{ driveAuth?: DriveAuth }>('driveAuth');
    if (driveAuth?.accessToken && driveAuth.expiresAt > Date.now() + 60_000) return driveAuth.accessToken;
    await browser.storage.session.remove('driveAuth');
  }
  return authorize(clientId, interactive);
}

export async function isConnected(): Promise<boolean> {
  return (await browser.storage.local.get('driveConnected')).driveConnected === true;
}
