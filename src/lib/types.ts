// Contrato compartilhado entre os módulos da SaveID.
// Só o orquestrador altera este arquivo: peça a mudança em vez de editar.

export type BrowserName = 'chrome' | 'firefox';

// ---------- Formato do arquivo de backup (versionado) ----------

/** Pastas raiz neutras: Chrome "Barra de favoritos"/"Outros favoritos"/"Favoritos de dispositivos móveis";
 *  Firefox toolbar_____/menu________/unfiled_____/mobile______. Chrome não tem "menu". */
export type RootKind = 'toolbar' | 'menu' | 'other' | 'mobile';

export interface BookmarkNode {
  title: string;
  /** Presente = favorito; ausente = pasta. Separadores do Firefox não são salvos. */
  url?: string;
  children?: BookmarkNode[];
}

export interface BookmarkRoot {
  kind: RootKind;
  children: BookmarkNode[];
}

export interface ExtensionEntry {
  id: string;
  name: string;
  enabled: boolean;
  type: 'extension' | 'theme';
  /** Navegador em que a extensão estava instalada (define a loja do link). */
  browser: BrowserName;
  homepageUrl?: string;
}

export interface BackupFile {
  format: 'saveid-backup';
  version: 1;
  /** ISO 8601 em UTC. */
  createdAt: string;
  browser: BrowserName;
  bookmarks: BookmarkRoot[];
  extensions: ExtensionEntry[];
}

// ---------- Resultado da restauração ----------

export interface ExtensionRestoreItem {
  id: string;
  name: string;
  /** installed = já está neste navegador; missing = precisa instalar. */
  status: 'installed' | 'missing';
  /** Estado (ligada/desligada) que a extensão tinha no backup. */
  enabled: boolean;
  /** true quando está instalada, mas o navegador recusou aplicar `enabled` (ex.: Firefox só permite para temas).
   *  A interface deve pedir o ajuste manual. */
  enabledNotApplied?: boolean;
  /** Página da loja (mesmo navegador) ou busca pelo nome (navegador diferente). */
  installUrl: string;
}

export interface RestoreResult {
  bookmarksCreated: number;
  /** URLs que já existiam em qualquer lugar dos favoritos do usuário. */
  bookmarksSkipped: number;
  /** Favoritos que o navegador recusou criar (ex.: URL place: ou about: no Chrome). Não interrompem a restauração. */
  bookmarksFailed: number;
  extensions: ExtensionRestoreItem[];
}

// ---------- Configurações e status ----------

export type Frequency = 'hourly' | 'daily' | 'weekly';
export type Destination = 'local' | 'drive' | 'both';

export const FREQUENCY_MINUTES: Record<Frequency, number> = {
  hourly: 60,
  daily: 1440,
  weekly: 10080,
};

export const RETENTION_MIN = 1;
export const RETENTION_MAX = 50;

export interface Settings {
  destination: Destination;
  frequency: Frequency;
  /** Quantos backups manter em cada destino (RETENTION_MIN..RETENTION_MAX). */
  retention: number;
  /** false até o usuário restaurar ou escolher "começar do zero". Sem isso, nenhum backup automático roda. */
  onboardingDone: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  destination: 'local',
  frequency: 'daily',
  retention: 10,
  onboardingDone: false,
};

export interface Status {
  lastBackupAt?: string;
  /** Quanto o último backup bem-sucedido guardou (ausente em backups anteriores a este campo). */
  lastCounts?: { bookmarks: number; extensions: number };
  lastError?: { message: string; at: string; destination: 'local' | 'drive' };
  driveConnected: boolean;
}

/** Referência a um backup salvo no Drive. */
export interface BackupRef {
  id: string;
  name: string;
  createdAt: string;
}

/** Nome dos arquivos de backup, igual no Drive e no disco: saveid-2026-11-25T14-00-00Z.json */
export function backupFileName(date: Date): string {
  return `saveid-${date.toISOString().slice(0, 19).replace(/:/g, '-')}Z.json`;
}

// ---------- Mensagens interface → background ----------

export interface MessageMap {
  'get-state': { req: {}; res: { settings: Settings; status: Status } };
  /** Valida no background; valores inválidos voltam como erro. */
  'save-settings': { req: { settings: Partial<Omit<Settings, 'onboardingDone'>> }; res: { settings: Settings } };
  'backup-now': { req: {}; res: { status: Status } };
  'drive-connect': { req: {}; res: { status: Status } };
  'drive-disconnect': { req: {}; res: { status: Status } };
  /** Mais recente primeiro. */
  'drive-list': { req: {}; res: { backups: BackupRef[] } };
  /** Sem id = o mais recente. */
  'restore-drive': { req: { id?: string }; res: RestoreResult };
  /** A interface lê o arquivo e manda o JSON já parseado; o background valida. */
  'restore-file': { req: { backup: unknown }; res: RestoreResult };
  /** "Começar do zero" ou fim do onboarding após restaurar. */
  'finish-onboarding': { req: {}; res: { settings: Settings } };
}

export type MessageType = keyof MessageMap;
export type Request<T extends MessageType = MessageType> = { type: T } & MessageMap[T]['req'];
export type Response<T extends MessageType> = { ok: true; data: MessageMap[T]['res'] } | { ok: false; error: string };

// ---------- Assinaturas que cada módulo exporta ----------
// src/lib/backup.ts  (Arquivista)
//   createBackup(): Promise<BackupFile>
//   parseBackup(raw: unknown): BackupFile            -- lança Error com mensagem em pt-BR se inválido
//   restoreBackup(backup: BackupFile): Promise<RestoreResult>
// src/lib/auth.ts    (Ponte)
//   connect(): Promise<void>                          -- interativo
//   disconnect(): Promise<void>
//   getToken(interactive?: boolean): Promise<string>  -- lança DriveAuthError se precisar reconectar
//   isConnected(): Promise<boolean>
//   class DriveAuthError extends Error
// src/lib/drive.ts   (Ponte)
//   uploadBackup(backup: BackupFile, retention: number): Promise<BackupRef>
//   listBackups(): Promise<BackupRef[]>               -- mais recente primeiro
//   downloadBackup(id: string): Promise<unknown>
// src/lib/local.ts   (Relógio)
//   saveLocalBackup(backup: BackupFile, retention: number): Promise<void>
// src/lib/settings.ts (Relógio)
//   getSettings(), saveSettings(partial), getStatus(), setStatus(partial)  -- ver stub
