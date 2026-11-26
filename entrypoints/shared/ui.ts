import type { RestoreResult } from '~/src/lib/types';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', text = '',
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

export function button(text: string, style = 'btn-outline'): HTMLButtonElement {
  const control = el('button', `btn ${style} focus-visible:outline-2 focus-visible:outline-offset-2`, text);
  control.type = 'button';
  return control;
}

export function message(): HTMLParagraphElement {
  const node = el('p');
  node.setAttribute('aria-live', 'polite');
  node.setAttribute('aria-atomic', 'true');
  return node;
}

/** "agora mesmo", "hoje, 14h00", "ontem, 9h05", "amanhã, 14h00", "25/11, 14h00" ou "25/11/2025, 14h00". */
export function when(date: Date, now = new Date()): string {
  if (Math.abs(now.getTime() - date.getTime()) < 60000) return 'agora mesmo';
  const time = `${date.getHours()}h${String(date.getMinutes()).padStart(2, '0')}`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(date) - day(now)) / 86400000);
  const label = { [-1]: 'ontem', 0: 'hoje', 1: 'amanhã' }[days]
    ?? date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
  return `${label}, ${time}`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function showRestoreResult(parent: HTMLElement, result: RestoreResult): void {
  const stats = el('div', 'restored-stats');
  const stat = (value: number, label: string, kind = '') => {
    const box = el('div', `restored-stat ${kind}`);
    box.append(el('b', '', value.toLocaleString('pt-BR')), el('small', '', label));
    stats.append(box);
  };
  stat(result.bookmarksCreated, result.bookmarksCreated === 1 ? 'favorito voltou' : 'favoritos voltaram', 'good');
  stat(result.bookmarksSkipped, 'já estavam aqui');
  if (result.bookmarksFailed > 0) stat(result.bookmarksFailed, 'o navegador recusou', 'warn');
  parent.replaceChildren(el('h2', 'restored-title', 'O que voltou'), stats);
  if (!result.extensions.length) {
    parent.append(el('p', 'restored-hint', 'Esse backup não tinha extensões.'));
    return;
  }
  parent.append(el('h3', 'restored-title', `Extensões (${result.extensions.length})`),
    el('p', 'restored-hint', 'O navegador não deixa eu instalar sozinho: é um clique em cada.'));
  const list = el('ul', 'restored-list');
  for (const extension of result.extensions) {
    const row = el('li');
    row.append(el('span', 'restored-name', extension.name));
    if (extension.status === 'installed') {
      row.append(el('span', 'badge badge-success badge-sm', 'Já instalada'));
      if (extension.enabledNotApplied) {
        row.append(el('span', 'badge badge-warning badge-sm', extension.enabled ? 'Ative manualmente' : 'Desative manualmente'));
      }
    } else {
      const link = el('a', 'btn btn-sm btn-primary', 'Instalar');
      // Links arrive from the backup pipeline; only web URLs may be opened.
      try {
        const url = new URL(extension.installUrl);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error();
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        row.append(link);
      } catch {
        row.append(el('span', 'text-error text-sm', 'Link de instalação indisponível'));
      }
    }
    list.append(row);
  }
  parent.append(list);
}
