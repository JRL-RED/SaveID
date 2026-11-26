import { browser } from 'wxt/browser';
import type { Browser } from 'wxt/browser';
import type { BookmarkNode, BookmarkRoot, RestoreResult, RootKind } from './types';

type TreeNode = Browser.bookmarks.BookmarkTreeNode & { type?: string };
const rootIds: Record<string, RootKind> = {
  '1': 'toolbar', '2': 'other', '3': 'mobile', toolbar_____: 'toolbar',
  menu________: 'menu', unfiled_____: 'other', mobile______: 'mobile',
};
function rootsOf(tree: TreeNode[]): { kind: RootKind; node: TreeNode }[] {
  const result: { kind: RootKind; node: TreeNode }[] = [];
  for (const node of tree) {
    if (node.unmodifiable === 'managed' || node.folderType === 'managed') continue;
    const kind = node.folderType === 'bookmarks-bar' ? 'toolbar'
      : node.folderType === 'other' ? 'other' : node.folderType === 'mobile' ? 'mobile' : rootIds[node.id];
    if (kind) result.push({ kind, node });
    else result.push(...rootsOf(node.children ?? []));
  }
  return result;
}
function normalize(nodes: TreeNode[]): BookmarkNode[] {
  return nodes.filter(n => n.type !== 'separator' && n.unmodifiable !== 'managed' && n.folderType !== 'managed')
    .map(n => n.url !== undefined ? { title: n.title, url: n.url } : { title: n.title, children: normalize(n.children ?? []) });
}
export async function readBookmarks(): Promise<BookmarkRoot[]> {
  return rootsOf(await browser.bookmarks.getTree()).map(({ kind, node }) => ({ kind, children: normalize(node.children ?? []) }));
}
export async function restoreBookmarks(roots: BookmarkRoot[]): Promise<Omit<RestoreResult, 'extensions'>> {
  const tree = await browser.bookmarks.getTree();
  const currentRoots = rootsOf(tree);
  const urls = new Set<string>();
  const stack = [...tree];
  while (stack.length) { const node = stack.pop()!; if (node.url !== undefined) urls.add(node.url); stack.push(...(node.children ?? [])); }
  const result = { bookmarksCreated: 0, bookmarksSkipped: 0, bookmarksFailed: 0 };
  async function merge(nodes: BookmarkNode[], base: TreeNode | undefined, path: string[]): Promise<void> {
    for (const node of nodes) {
      if (node.url === undefined) { await merge(node.children ?? [], base, [...path, node.title]); continue; }
      if (urls.has(node.url)) { result.bookmarksSkipped++; continue; }
      if (!base) { result.bookmarksFailed++; continue; }
      let parent = base;
      let depth = 0;
      for (; depth < path.length; depth++) {
        const folder = parent.children?.find(n => n.url === undefined && n.title === path[depth] && !n.unmodifiable);
        if (!folder) break;
        parent = folder;
      }
      let created: TreeNode;
      try { created = await browser.bookmarks.create({ parentId: parent.id, title: node.title, url: node.url }); }
      catch { result.bookmarksFailed++; continue; }
      urls.add(node.url); result.bookmarksCreated++;
      (parent.children ??= []).push(created);
      // Só materialize pastas depois que o navegador aceitar a URL; não deixe pastas vazias por URLs recusadas.
      try {
        for (; depth < path.length; depth++) {
          const folder = await browser.bookmarks.create({ parentId: parent.id, title: path[depth] });
          (parent.children ??= []).push(folder);
          await browser.bookmarks.move(created.id, { parentId: folder.id });
          parent.children = parent.children.filter(n => n.id !== created.id);
          (folder.children ??= []).push(created);
          parent = folder;
        }
      } catch { /* Preserve o favorito no ancestral se o navegador recusar a pasta ou o movimento. */ }
    }
  }
  for (const root of roots) {
    let target = currentRoots.find(r => r.kind === root.kind)?.node;
    const path: string[] = [];
    if (!target && root.kind === 'menu') { target = currentRoots.find(r => r.kind === 'other')?.node; path.push('Menu de favoritos'); }
    // Alguns perfis desktop não expõem a raiz móvel.
    target ??= currentRoots.find(r => r.kind === 'other')?.node;
    await merge(root.children, target, path);
  }
  return result;
}
