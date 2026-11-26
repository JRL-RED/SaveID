import { getToken } from './auth';
import { backupFileName, RETENTION_MIN, RETENTION_MAX, type BackupFile, type BackupRef } from './types';

const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';

interface DriveFile {
  id: string;
  name: string;
  createdTime: string;
  mimeType?: string;
  trashed?: boolean;
}

class DriveHttpError extends Error {
  constructor(readonly status: number) {
    const message = status === 401 ? 'autorização recusada. Reconecte o Google Drive' :
      status === 403 ? 'acesso negado ou cota excedida' :
      status === 404 ? 'arquivo ou pasta não encontrado' :
      status === 429 ? 'limite de solicitações excedido. Tente novamente em instantes' :
      status >= 500 ? 'serviço indisponível. Tente novamente em instantes' : 'não foi possível concluir a solicitação';
    super(`Google Drive (HTTP ${status}): ${message}.`);
  }
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  let token = await getToken(false);
  let refreshed = false;
  let retried = false;
  while (true) {
    const headers = new Headers(init.headers);
    let response: Response;
    try {
      headers.set('Authorization', `Bearer ${token}`);
      response = await fetch(url, { ...init, headers });
    } catch {
      throw new Error('Não foi possível acessar o Google Drive. Verifique sua conexão.');
    }
    if (response.ok) return response;
    if (response.status === 401) {
      await browser.storage.session.remove('driveAuth');
      if (!refreshed) {
        refreshed = true;
        token = await getToken(false);
        continue;
      }
    }

    let quotaExceeded = false;
    if (response.status === 403) {
      const body = await response.json().catch(() => null);
      quotaExceeded = body?.error?.status === 'RESOURCE_EXHAUSTED' ||
        (Array.isArray(body?.error?.errors) && body.error.errors.some((error: { reason?: unknown }) =>
          typeof error?.reason === 'string' && /quota|rateLimit|dailyLimit/i.test(error.reason)));
    }
    if (!retried && (quotaExceeded || response.status === 429 || response.status >= 500)) {
      retried = true;
      await new Promise(resolve => setTimeout(resolve, 500));
      continue;
    }
    throw new DriveHttpError(response.status);
  }
}

function queryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function listFiles(q: string): Promise<DriveFile[]> {
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      q, orderBy: 'createdTime desc', pageSize: '1000',
      fields: 'nextPageToken,files(id,name,createdTime,mimeType,trashed)',
      ...(pageToken && { pageToken }),
    });
    const page = await (await request(`${API}?${params}`)).json() as { files?: DriveFile[]; nextPageToken?: string };
    files.push(...(page.files ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

async function folderId(): Promise<string> {
  const cached = (await browser.storage.local.get('driveFolderId')).driveFolderId;
  if (typeof cached === 'string' && cached) {
    try {
      const folder = await (await request(`${API}/${encodeURIComponent(cached)}?fields=id,mimeType,trashed`)).json() as DriveFile;
      if (folder.mimeType === FOLDER_TYPE && !folder.trashed) return cached;
    } catch (error) {
      if (!(error instanceof DriveHttpError) || error.status !== 404) throw error;
    }
    await browser.storage.local.remove('driveFolderId');
  }
  const folders = await listFiles(`mimeType = '${FOLDER_TYPE}' and name = '${queryValue('SaveID')}' and trashed = false`);
  const id = folders[0]?.id ?? (await (await request(`${API}?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'SaveID', mimeType: FOLDER_TYPE }),
  })).json() as { id: string }).id;
  await browser.storage.local.set({ driveFolderId: id });
  return id;
}

async function backupsInFolder(folder: string): Promise<BackupRef[]> {
  const files = await listFiles(`'${queryValue(folder)}' in parents and trashed = false`);
  return files.filter(file => file.name.startsWith('saveid-') && file.name.endsWith('.json') && file.mimeType !== FOLDER_TYPE)
    .map(file => ({ id: file.id, name: file.name, createdAt: file.createdTime }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function uploadBackup(backup: BackupFile, retention: number): Promise<BackupRef> {
  if (!Number.isInteger(retention) || retention < RETENTION_MIN || retention > RETENTION_MAX) {
    throw new Error(`Informe uma retenção de ${RETENTION_MIN} a ${RETENTION_MAX}.`);
  }
  const folder = await folderId();
  const boundary = `saveid_${crypto.randomUUID()}`;
  const metadata = { name: backupFileName(new Date(backup.createdAt)), parents: [folder], mimeType: 'application/json' };
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(backup)}\r\n--${boundary}--\r\n`;
  const file = await (await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime', {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  })).json() as DriveFile;
  const uploaded = { id: file.id, name: file.name, createdAt: file.createdTime };
  const backups = await backupsInFolder(folder);
  if (!backups.some(item => item.id === uploaded.id)) backups.push(uploaded);
  backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const obsolete of backups.slice(retention)) {
    await request(`${API}/${encodeURIComponent(obsolete.id)}`, { method: 'DELETE' });
  }
  return uploaded;
}

export async function listBackups(): Promise<BackupRef[]> {
  return backupsInFolder(await folderId());
}

export async function downloadBackup(id: string): Promise<unknown> {
  return (await request(`${API}/${encodeURIComponent(id)}?alt=media`)).json();
}
