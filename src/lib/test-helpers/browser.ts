import { vi } from 'vitest';
import type { BrowserName } from '../types';

export interface TestNode {
  id: string; title: string; url?: string; children?: TestNode[];
  folderType?: string; type?: string; unmodifiable?: string;
}
export function memoryBrowser(name: BrowserName = 'chrome') {
  let serial = 10;
  const roots: TestNode[] = name === 'chrome'
    ? [{ id: '1', title: 'Barra', children: [] }, { id: '2', title: 'Outros', children: [] }, { id: '3', title: 'Móvel', children: [] }]
    : ['toolbar_____', 'menu________', 'unfiled_____', 'mobile______'].map(id => ({ id, title: id, children: [] }));
  const tree: TestNode[] = [{ id: '0', title: '', children: roots }];
  const find = (id: string, nodes = tree): TestNode | undefined => {
    for (const node of nodes) { if (node.id === id) return node; const child = find(id, node.children ?? []); if (child) return child; }
  };
  const api = {
    runtime: { id: 'saveid' },
    bookmarks: {
      getTree: vi.fn(async () => structuredClone(tree)),
      create: vi.fn(async ({ parentId, title = '', url }: { parentId: string; title?: string; url?: string }) => {
        if (url?.startsWith('about:')) throw Error('URL recusada');
        const parent = find(parentId); if (!parent) throw Error('Pasta inexistente');
        const node: TestNode = { id: String(serial++), title, ...(url === undefined ? { children: [] } : { url }) };
        (parent.children ??= []).push(node); return structuredClone(node);
      }),
      move: vi.fn(async (id: string, { parentId }: { parentId: string }) => {
        const node = find(id)!;
        const detach = (nodes: TestNode[]): boolean => { const i = nodes.findIndex(n => n.id === id); if (i >= 0) { nodes.splice(i, 1); return true; } return nodes.some(n => detach(n.children ?? [])); };
        detach(tree); find(parentId)!.children!.push(node); return structuredClone(node);
      }),
      remove: vi.fn(), removeTree: vi.fn(),
    },
    management: { getAll: vi.fn(async (): Promise<Record<string, unknown>[]> => []), setEnabled: vi.fn(async (_id: string, _enabled: boolean) => {}) },
  };
  return { api, tree, roots, find };
}
