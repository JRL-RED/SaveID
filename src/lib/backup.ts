import type { BackupFile, BookmarkNode, BrowserName, ExtensionEntry, RestoreResult, RootKind } from './types';
import { readBookmarks, restoreBookmarks } from './bookmarks';
import { readExtensions, restoreExtensions } from './extensions';

export async function createBackup(): Promise<BackupFile> {
  return { format: 'saveid-backup', version: 1, createdAt: new Date().toISOString(), browser: import.meta.env.BROWSER as BrowserName,
    bookmarks: await readBookmarks(), extensions: await readExtensions() };
}

/** Favoritos (só os com URL, pastas não contam) e extensões de um backup. */
export function backupCounts(backup: BackupFile): { bookmarks: number; extensions: number } {
  let bookmarks = 0;
  const stack = backup.bookmarks.flatMap((root) => root.children);
  while (stack.length) { const node = stack.pop()!; if (node.url !== undefined) bookmarks++; stack.push(...(node.children ?? [])); }
  return { bookmarks, extensions: backup.extensions.length };
}

// Limites compartilhados por strings, arrays e nós, inclusive objetos recebidos sem JSON.
const MAX_BYTES = 25_000_000;
const MAX_ITEMS = 100_000;
const MAX_DEPTH = 64;
export function parseBackup(raw: unknown): BackupFile {
  if (typeof raw === 'string') {
    if (raw.length > MAX_BYTES) throw Error('O backup excede o limite de tamanho (25 MB).');
    try { raw = JSON.parse(raw); } catch { throw Error('O backup não contém JSON válido.'); }
  }
  let items = 0;
  let characters = 0;
  function invalid(field: string): never { throw Error(`Backup inválido: verifique o campo ${field}.`); }
  function object(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid('objeto');
    return value as Record<string, unknown>;
  }
  function string(value: unknown, field: string): string {
    if (typeof value !== 'string') return invalid(field);
    characters += value.length;
    if (characters > MAX_BYTES) throw Error('O backup excede o limite de tamanho (25 MB).');
    return value;
  }
  function array(value: unknown, field: string): unknown[] {
    if (!Array.isArray(value)) return invalid(field);
    items += value.length;
    if (items > MAX_ITEMS) throw Error('O backup excede o limite de 100 mil itens.');
    return value;
  }
  function browserName(value: unknown): BrowserName {
    if (value !== 'chrome' && value !== 'firefox') return invalid('browser');
    return value;
  }
  function node(value: unknown, depth: number): BookmarkNode {
    if (depth > MAX_DEPTH) throw Error('O backup excede o limite de profundidade (64 níveis) ou contém um ciclo.');
    const data = object(value);
    const title = string(data.title, 'title');
    if ('url' in data) {
      const url = string(data.url, 'url');
      if ('children' in data) return invalid('children de favorito');
      return { title, url };
    }
    return { title, children: 'children' in data ? array(data.children, 'children').map(child => node(child, depth + 1)) : [] };
  }
  const data = object(raw);
  if (data.format !== 'saveid-backup') return invalid('format');
  if (data.version !== 1) throw Error('Versão de backup incompatível: esperada versão 1.');
  const createdAt = string(data.createdAt, 'createdAt');
  const date = new Date(createdAt);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(createdAt) || !Number.isFinite(date.getTime()) || date.toISOString().replace('.000Z', 'Z') !== createdAt.replace('.000Z', 'Z')) return invalid('createdAt');
  const sourceBrowser = browserName(data.browser);
  const bookmarks = array(data.bookmarks, 'bookmarks').map(value => {
    const root = object(value);
    if (!['toolbar', 'menu', 'other', 'mobile'].includes(root.kind as string)) return invalid('kind');
    return { kind: root.kind as RootKind, children: array(root.children, 'children').map(child => node(child, 1)) };
  });
  const extensions = array(data.extensions, 'extensions').map((value): ExtensionEntry => {
    const entry = object(value);
    const id = string(entry.id, 'id'); const name = string(entry.name, 'name');
    if (typeof entry.enabled !== 'boolean') return invalid('enabled');
    if (entry.type !== 'extension' && entry.type !== 'theme') return invalid('type');
    return { id, name, enabled: entry.enabled, type: entry.type, browser: browserName(entry.browser),
      ...('homepageUrl' in entry ? { homepageUrl: string(entry.homepageUrl, 'homepageUrl') } : {}) };
  });
  return { format: 'saveid-backup', version: 1, createdAt, browser: sourceBrowser, bookmarks, extensions };
}
export async function restoreBackup(backup: BackupFile): Promise<RestoreResult> {
  const validated = parseBackup(backup);
  return { ...await restoreBookmarks(validated.bookmarks), extensions: await restoreExtensions(validated.extensions) };
}
