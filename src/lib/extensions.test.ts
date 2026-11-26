import { beforeEach, expect, it, vi } from 'vitest';
import { readExtensions, restoreExtensions } from './extensions';
import { memoryBrowser } from './test-helpers/browser';
import type { ExtensionEntry } from './types';
const mock = vi.hoisted(() => ({ api: {} as ReturnType<typeof memoryBrowser>['api'] }));
vi.mock('wxt/browser', () => ({ get browser() { return mock.api; } }));
const extension: ExtensionEntry = { id: 'example-id', name: 'Nome & espaço', enabled: false, type: 'extension', browser: 'chrome', homepageUrl: 'https://example.com' };
beforeEach(() => { mock.api = memoryBrowser().api; vi.stubEnv('BROWSER', 'chrome'); });
it('exporta extensões e temas e exclui a SaveID e aplicativos', async () => {
  mock.api.management.getAll.mockResolvedValue([{ ...extension }, { ...extension, id: 'theme', type: 'theme' }, { ...extension, id: 'saveid' }, { ...extension, id: 'app', type: 'hosted_app' }]);
  expect(await readExtensions()).toEqual([extension, { ...extension, id: 'theme', type: 'theme' }]);
});
it.each([
  ['chrome', 'chrome', 'https://chromewebstore.google.com/detail/example-id'],
  ['firefox', 'firefox', 'https://addons.mozilla.org/firefox/addon/example-id/'],
  ['chrome', 'firefox', 'https://chromewebstore.google.com/search/Nome%20%26%20espa%C3%A7o'],
  ['firefox', 'chrome', 'https://addons.mozilla.org/firefox/search/?q=Nome%20%26%20espa%C3%A7o'],
] as const)('gera link: alvo %s, origem %s', async (target, source, url) => {
  vi.stubEnv('BROWSER', target);
  expect(await restoreExtensions([{ ...extension, browser: source }])).toEqual([{ id: extension.id, name: extension.name, enabled: extension.enabled, status: 'missing', installUrl: url }]);
});
it('reporta falhas ao aplicar enabled e nunca altera SaveID', async () => {
  mock.api.management.getAll.mockResolvedValue([{ id: extension.id, enabled: true }, { id: 'second', enabled: false }, { id: 'saveid', enabled: true }]);
  mock.api.management.setEnabled.mockRejectedValueOnce(Error('Protegida'));
  const result = await restoreExtensions([extension, { ...extension, id: 'second', enabled: true }, { ...extension, id: 'saveid' }, { ...extension, id: 'missing' }]);
  expect(result.map(r => r.enabled)).toEqual([false, true, false]);
  expect(result[0]).toHaveProperty('enabledNotApplied', true);
  expect(result[1]).not.toHaveProperty('enabledNotApplied');
  expect(result[2]).not.toHaveProperty('enabledNotApplied');
  expect(result.map(r => r.status)).toEqual(['installed', 'installed', 'missing']);
  expect(mock.api.management.setEnabled.mock.calls).toEqual([[extension.id, false], ['second', true]]);
});

it.each([true, false])('não aplica enabled quando já corresponde ao backup: %s', async enabled => {
  mock.api.management.getAll.mockResolvedValue([{ ...extension, enabled }]);
  const [result] = await restoreExtensions([{ ...extension, enabled }]);
  expect(mock.api.management.setEnabled).not.toHaveBeenCalled();
  expect(result).toMatchObject({ status: 'installed', enabled });
  expect(result).not.toHaveProperty('enabledNotApplied');
});

it('reporta recusa do Firefox ao alterar uma extensão comum', async () => {
  vi.stubEnv('BROWSER', 'firefox');
  mock.api.management.getAll.mockResolvedValue([{ ...extension, enabled: true }]);
  mock.api.management.setEnabled.mockRejectedValue(Error('Only themes are supported'));
  const [result] = await restoreExtensions([extension]);
  expect(result).toMatchObject({ status: 'installed', enabled: false, enabledNotApplied: true });
});
