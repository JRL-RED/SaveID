import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backupCounts, createBackup, parseBackup, restoreBackup } from './backup';
import type { BackupFile } from './types';
import { memoryBrowser } from './test-helpers/browser';
const mock = vi.hoisted(() => ({ api: {} as ReturnType<typeof memoryBrowser>['api'] }));
vi.mock('wxt/browser', () => ({ get browser() { return mock.api; } }));
const fixture = (): BackupFile => ({ format: 'saveid-backup', version: 1, createdAt: '2026-11-25T12:00:00.000Z', browser: 'chrome', bookmarks: [{ kind: 'toolbar', children: [{ title: 'Pasta', children: [{ title: 'Novo', url: 'https://new' }] }] }], extensions: [] });
beforeEach(() => { vi.stubEnv('BROWSER', 'chrome'); mock.api = memoryBrowser().api; });
describe('backupCounts', () => {
  it('conta só favoritos com URL, em qualquer profundidade, e as extensões', () => {
    const backup = fixture();
    backup.bookmarks.push({ kind: 'other', children: [{ title: 'Solto', url: 'https://a' }, { title: 'Vazia', children: [] }] });
    backup.extensions.push({ id: 'x', name: 'X', enabled: true, type: 'extension', browser: 'chrome' });
    expect(backupCounts(backup)).toEqual({ bookmarks: 2, extensions: 1 });
  });
});
describe('parseBackup', () => {
  it('valida JSON e remove campos extras', () => {
    expect(parseBackup(JSON.stringify(fixture()))).toEqual(fixture());
    expect(parseBackup({ ...fixture(), extra: true })).toEqual(fixture());
  });
  it.each(['{', null, [], { ...fixture(), version: 2 }, { ...fixture(), format: 'other' }, { ...fixture(), browser: 'edge' }, { ...fixture(), createdAt: 'ontem' }, { ...fixture(), extensions: [{ id: 'x', name: 'X', enabled: 'yes', type: 'extension', browser: 'chrome' }] }, { ...fixture(), bookmarks: [{ kind: 'invalid', children: [] }] }, { ...fixture(), bookmarks: [{ kind: 'toolbar', children: [{ title: 42, url: 'x' }] }] }, { ...fixture(), bookmarks: [{ kind: 'toolbar', children: [{ title: 'X', url: 42 }] }] }])('rejeita dados inválidos %#', raw => { expect(() => parseBackup(raw)).toThrow(/backup|campo|versão|JSON/i); });
  it.each([
    { bookmarks: 'errado' }, { extensions: {} },
    { bookmarks: [{ kind: 'other', children: 'errado' }] },
    { bookmarks: [{ kind: 'other', children: [{ title: 'Pasta', children: {} }] }] },
    { bookmarks: [{ kind: 'other', children: [{ title: 'Link', url: undefined }] }] },
    { bookmarks: [{ kind: 'other', children: [{ title: 'Link', url: 'x', children: [] }] }] },
    ...['id', 'name', 'homepageUrl'].map(field => ({ extensions: [{ id: 'x', name: 'X', enabled: true, type: 'theme', browser: 'firefox', [field]: 1 }] })),
    ...[{ type: 'app' }, { browser: 'edge' }].map(fields => ({ extensions: [{ id: 'x', name: 'X', enabled: true, type: 'theme', browser: 'firefox', ...fields }] })),
  ])('valida campos aninhados %#', fields => {
    expect(() => parseBackup({ ...fixture(), ...fields })).toThrow(/Backup inválido/);
  });
  it('limita quantidade de itens e tamanho total de objetos já parseados', () => {
    expect(() => parseBackup({ ...fixture(), extensions: Array(100_001).fill({}) })).toThrow(/limite/);
    expect(() => parseBackup({ ...fixture(), bookmarks: [{ kind: 'other', children: [{ title: 'x'.repeat(25_000_001) }] }] })).toThrow(/limite/);
  });
  it('ignora propriedades extras em todos os níveis', () => {
    const b = fixture();
    b.extensions = [{ id: 'x', name: 'X', enabled: true, type: 'theme', browser: 'firefox' }];
    const raw = JSON.parse(JSON.stringify(b));
    raw.bookmarks[0].extra = true; raw.bookmarks[0].children[0].extra = true; raw.extensions[0].extra = true;
    expect(parseBackup(raw)).toEqual(b);
  });
  it('rejeita ciclos e profundidade excessiva', () => {
    const b = fixture(); const folder = { title: 'Ciclo', children: [] as unknown[] }; folder.children.push(folder); b.bookmarks[0]!.children = [folder as never];
    expect(() => parseBackup(b)).toThrow(/limite|profundidade|ciclo/i);
    expect(() => parseBackup(' '.repeat(25_000_001))).toThrow(/limite|tamanho/i);
  });
});
describe('restauração', () => {
  it('pula URLs globais e repetidas e é idempotente sem apagar', async () => {
    const mem = memoryBrowser(); mock.api = mem.api;
    mem.roots[1]!.children!.push({ id: 'old', title: 'Outra pasta', children: [{ id: 'old-url', title: 'Existente', url: 'https://existing' }] });
    const b = fixture(); b.bookmarks[0]!.children.push({ title: 'Repetido', url: 'https://new' }, { title: 'Existente', url: 'https://existing' }, { title: 'Vazia', children: [] });
    expect(await restoreBackup(b)).toMatchObject({ bookmarksCreated: 1, bookmarksSkipped: 2, bookmarksFailed: 0 });
    const calls = mem.api.bookmarks.create.mock.calls.length;
    expect(await restoreBackup(b)).toMatchObject({ bookmarksCreated: 0, bookmarksSkipped: 3 });
    expect(mem.api.bookmarks.create).toHaveBeenCalledTimes(calls);
    expect(mem.api.bookmarks.remove).not.toHaveBeenCalled(); expect(mem.api.bookmarks.removeTree).not.toHaveBeenCalled();
  });
  it('continua após URL recusada e não cria pastas vazias', async () => {
    const mem = memoryBrowser(); mock.api = mem.api; const b = fixture();
    b.bookmarks[0]!.children.unshift({ title: 'Falha', children: [{ title: 'inválido', url: 'about:config' }] });
    expect(await restoreBackup(b)).toMatchObject({ bookmarksCreated: 1, bookmarksFailed: 1 });
    expect(mem.roots[0]!.children?.map(n => n.title)).toEqual(['Pasta']);
  });
  it.each(['chrome', 'firefox'] as const)('mapeia todas as raízes para %s e reutiliza pastas', async target => {
    vi.stubEnv('BROWSER', target); const mem = memoryBrowser(target); mock.api = mem.api;
    const b = fixture(); b.browser = target === 'chrome' ? 'firefox' : 'chrome';
    b.bookmarks = (['toolbar', 'menu', 'other', 'mobile'] as const).map(kind => ({ kind, children: [{ title: 'Pasta', children: [{ title: kind, url: `https://${kind}` }] }] }));
    mem.roots[0]!.children!.push({ id: 'reuse', title: 'Pasta', children: [] });
    await restoreBackup(b);
    expect(mem.roots[0]!.children).toHaveLength(1);
    if (target === 'chrome') expect(mem.roots[1]!.children?.find(n => n.title === 'Menu de favoritos')?.children?.[0]?.children?.[0]?.url).toBe('https://menu');
    else expect(mem.roots[1]!.children?.[0]?.children?.[0]?.url).toBe('https://menu');
    const otherIndex = target === 'chrome' ? 1 : 2;
    const mobileIndex = target === 'chrome' ? 2 : 3;
    expect(mem.roots[otherIndex]?.children?.find(n => n.title === 'Pasta')?.children?.[0]?.url).toBe('https://other');
    expect(mem.roots[mobileIndex]?.children?.[0]?.children?.[0]?.url).toBe('https://mobile');
    expect(await restoreBackup(b)).toMatchObject({ bookmarksCreated: 0, bookmarksSkipped: 4 });
  });
});
it('createBackup produz formato neutro e extensões', async () => {
  const mem = memoryBrowser(); mock.api = mem.api; mem.roots[0]!.children!.push({ id: 'b', title: 'URL', url: 'https://x' });
  expect(await createBackup()).toMatchObject({ format: 'saveid-backup', version: 1, browser: 'chrome', bookmarks: [{ kind: 'toolbar', children: [{ title: 'URL', url: 'https://x' }] }, { kind: 'other', children: [] }, { kind: 'mobile', children: [] }], extensions: [] });
});
