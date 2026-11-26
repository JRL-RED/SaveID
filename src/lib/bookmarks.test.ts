import { beforeEach, expect, it, vi } from 'vitest';
import { readBookmarks, restoreBookmarks } from './bookmarks';
import { memoryBrowser } from './test-helpers/browser';
const mock = vi.hoisted(() => ({ api: {} as ReturnType<typeof memoryBrowser>['api'] }));
vi.mock('wxt/browser', () => ({ get browser() { return mock.api; } }));
beforeEach(() => { mock.api = memoryBrowser().api; });
it('prefere folderType ao id e ignora managed e separadores', async () => {
  const mem = memoryBrowser(); mock.api = mem.api;
  mem.roots[0]!.id = '42'; mem.roots[0]!.folderType = 'bookmarks-bar';
  mem.roots[0]!.children!.push({ id: 's', type: 'separator', title: '' }, { id: 'b', title: 'Link', url: 'https://x' });
  mem.roots.push({ id: '1', folderType: 'managed', title: 'Empresa', children: [{ id: 'corp', title: 'Empresa', url: 'https://corp' }] });
  expect(await readBookmarks()).toEqual([{ kind: 'toolbar', children: [{ title: 'Link', url: 'https://x' }] }, { kind: 'other', children: [] }, { kind: 'mobile', children: [] }]);
});
it('normaliza as quatro raízes do Firefox sem separadores', async () => {
  mock.api = memoryBrowser('firefox').api;
  expect((await readBookmarks()).map(r => r.kind)).toEqual(['toolbar', 'menu', 'other', 'mobile']);
});
it('preserva múltiplas raízes Chrome do mesmo tipo', async () => {
  const mem = memoryBrowser(); mock.api = mem.api;
  mem.roots.push({ id: 'account', folderType: 'bookmarks-bar', title: 'Conta', children: [{ id: 'b', title: 'B', url: 'https://b' }] });
  expect((await readBookmarks()).filter(r => r.kind === 'toolbar')).toHaveLength(2);
});
it('URLs são comparadas exatamente e folders com nomes iguais em níveis diferentes ficam separados', async () => {
  const mem = memoryBrowser(); mock.api = mem.api;
  await restoreBookmarks([{ kind: 'toolbar', children: [{ title: 'A', children: [{ title: 'A', children: [{ title: 'X', url: 'https://x' }, { title: 'X/', url: 'https://x/' }] }] }] }]);
  expect(mem.roots[0]!.children?.[0]?.children?.[0]?.children?.map(n => n.url)).toEqual(['https://x', 'https://x/']);
});
it('cai em outros favoritos quando raiz móvel não existe', async () => {
  const mem = memoryBrowser(); mem.roots.pop(); mock.api = mem.api;
  expect(await restoreBookmarks([{ kind: 'mobile', children: [{ title: 'X', url: 'https://x' }] }])).toMatchObject({ bookmarksCreated: 1 });
  expect(mem.roots[1]!.children?.[0]?.url).toBe('https://x');
});
it('preserva o favorito e continua se uma pasta ou movimento for recusado', async () => {
  const mem = memoryBrowser(); mock.api = mem.api;
  mem.api.bookmarks.move.mockRejectedValueOnce(Error('Movimento recusado'));
  const result = await restoreBookmarks([{ kind: 'toolbar', children: [{ title: 'Pasta', children: [{ title: 'X', url: 'https://x' }, { title: 'Y', url: 'https://y' }] }] }]);
  expect(result).toMatchObject({ bookmarksCreated: 2, bookmarksFailed: 0 });
  expect(mem.roots[0]!.children?.find(n => n.url === 'https://x')).toBeDefined();
  expect(mem.roots[0]!.children?.find(n => n.title === 'Pasta')?.children?.[0]?.url).toBe('https://y');
  expect(mem.api.bookmarks.remove).not.toHaveBeenCalled();
});
