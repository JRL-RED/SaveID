import { browser } from 'wxt/browser';
import type { BrowserName, ExtensionEntry, ExtensionRestoreItem } from './types';

export async function readExtensions(): Promise<ExtensionEntry[]> {
  return (await browser.management.getAll())
    .filter(item => item.id !== browser.runtime.id && (item.type === 'extension' || item.type === 'theme'))
    .map(item => ({ id: item.id, name: item.name, enabled: item.enabled, type: item.type as ExtensionEntry['type'], browser: import.meta.env.BROWSER as BrowserName,
      ...(item.homepageUrl !== undefined ? { homepageUrl: item.homepageUrl } : {}) }));
}
export async function restoreExtensions(entries: ExtensionEntry[]): Promise<ExtensionRestoreItem[]> {
  const installed = new Map((await browser.management.getAll()).map(item => [item.id, item]));
  const target = import.meta.env.BROWSER;
  const result: ExtensionRestoreItem[] = [];
  for (const entry of entries) {
    if (entry.id === browser.runtime.id) continue;
    const status = installed.has(entry.id) ? 'installed' : 'missing';
    let enabledNotApplied = false;
    if (status === 'installed' && installed.get(entry.id)?.enabled !== entry.enabled) {
      try { await browser.management.setEnabled(entry.id, entry.enabled); }
      catch { enabledNotApplied = true; }
    }
    const installUrl = target === 'firefox'
      ? entry.browser === target ? `https://addons.mozilla.org/firefox/addon/${encodeURIComponent(entry.id)}/` : `https://addons.mozilla.org/firefox/search/?q=${encodeURIComponent(entry.name)}`
      : entry.browser === target ? `https://chromewebstore.google.com/detail/${encodeURIComponent(entry.id)}` : `https://chromewebstore.google.com/search/${encodeURIComponent(entry.name)}`;
    result.push({ id: entry.id, name: entry.name, enabled: entry.enabled, status, installUrl, ...(enabledNotApplied ? { enabledNotApplied: true } : {}) });
  }
  return result;
}
