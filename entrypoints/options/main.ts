import '~/assets/app.css';
import './style.css';
import { send } from '~/src/lib/messages';
import { RETENTION_MAX, RETENTION_MIN, type BackupRef, type Destination, type Frequency, type Settings, type Status } from '~/src/lib/types';
import { avatar, jump, orbit } from '../shared/art';
import { button, el, errorMessage, showRestoreResult, when } from '../shared/ui';

// Tudo salva sozinho. O cadeado fica no topo fixo e reage: feliz a cada "Salvo", anel e fogos ao restaurar.
const app = document.querySelector<HTMLElement>('#app')!;
const header = el('header', 'bar');
const stage = el('div', 'stage');
const mascot = avatar('lock', 64);
stage.append(mascot.node);
const titles = el('div', 'titles');
const saved = el('span', 'saved');
saved.setAttribute('role', 'status');
titles.append(el('h1', '', 'Configurações'), saved);
header.append(stage, titles);
const body = el('div', 'sections');
app.replaceChildren(header, body);

let settings: Settings;
let status: Status;
let moodTimer = 0;
let saveTimer = 0;

function showSaved(kind: 'saving' | 'saved' | 'error', text: string) {
  saved.className = `saved ${kind}`;
  saved.textContent = text;
  clearTimeout(moodTimer);
  if (kind === 'saved') {
    mascot.bot.update({ state: 'idle', mood: 'happy' });
    moodTimer = window.setTimeout(() => { mascot.bot.update({ mood: 'neutral' }); saved.textContent = ''; }, 1800);
  } else if (kind === 'error') mascot.bot.update({ state: 'blocked', mood: 'neutral' });
}

async function save(partial: Partial<Omit<Settings, 'onboardingDone'>>, revert: () => void) {
  showSaved('saving', 'Salvando…');
  try {
    settings = (await send('save-settings', { settings: partial })).settings;
    showSaved('saved', 'Salvo');
  } catch (error) {
    revert();
    showSaved('error', `Não salvei: ${errorMessage(error)}`);
  }
}

function section(title: string, hint?: string) {
  const node = el('section', 'block');
  node.append(el('h2', '', title));
  if (hint) node.append(el('p', 'hint', hint));
  body.append(node);
  return node;
}

// ---------- Onde guardar ----------
// Escolher Drive (ou os dois) sem conexão só marca o cartão e mostra "Conectar" dentro dele; o destino é salvo
// depois que a conexão dá certo. Sair sem conectar mantém o destino anterior.
type Bot = ReturnType<typeof avatar>['bot'];
const destinationCards = new Map<Destination, { card: HTMLButtonElement; slot: HTMLElement; nodes: HTMLElement[]; bots: Bot[] }>();
let pending: Destination | undefined;
let checking: Destination | undefined;
function buildDestination() {
  const node = section('Onde guardar');
  const grid = el('div', 'grid3');
  for (const [value, name, hint, kinds] of [
    ['drive', 'Google Drive', 'Abre em qualquer computador', ['cloud']],
    ['local', 'Este computador', 'Na pasta Downloads/SaveID', ['computer']],
    ['both', 'Os dois', 'Uma cópia em cada lugar', ['cloud', 'computer']],
  ] as const) {
    // O botão de conectar fica fora do botão do cartão (botão dentro de botão não é permitido).
    const box = el('div', 'pick');
    const card = el('button', 'choice');
    card.type = 'button';
    const art = el('span', 'art');
    const made = kinds.map(kind => avatar(kind, kinds.length > 1 ? 46 : 64));
    art.append(...made.map(m => m.node));
    card.append(art, el('b', '', name), el('small', '', hint));
    card.onclick = () => void chooseDestination(value);
    const slot = el('div', 'slot');
    box.append(card, slot);
    destinationCards.set(value, { card, slot, nodes: made.map(m => m.node), bots: made.map(m => m.bot) });
    grid.append(box);
  }
  node.append(grid);
}
function paintDestination() {
  const shown = pending ?? settings.destination;
  for (const [value, { card, slot }] of destinationCards) {
    card.setAttribute('aria-pressed', String(shown === value));
    const mode = checking === value ? 'checking' : shown !== value || value === 'local' ? '' : status.driveConnected ? 'connected' : 'connect';
    // Com o slot aberto a descrição do cartão some (CSS .open) e o botão sobe no lugar dela.
    card.parentElement!.classList.toggle('open', !!mode);
    if (slot.dataset.mode === mode) continue;
    slot.dataset.mode = mode;
    slot.replaceChildren();
    if (mode === 'checking') {
      const wait = el('span', 'btn btn-sm w-full pointer-events-none');
      wait.setAttribute('role', 'status');
      wait.append(el('span', 'loading loading-spinner loading-xs'), document.createTextNode('Verificando…'));
      slot.append(wait);
    } else if (mode === 'connected') {
      const row = el('div', 'linked');
      const off = button('Desconectar', 'btn-xs btn-ghost');
      off.onclick = () => void disconnectDrive(off);
      row.append(el('span', '', '✓ Conectado'), off);
      slot.append(row);
    } else if (mode === 'connect') {
      const connect = button('Conectar ao Google Drive', 'btn-primary btn-sm w-full');
      connect.onclick = () => void connectFlow(connect).then(() => pending && savePending(), () => {});
      slot.append(connect);
    }
  }
}
async function savePending() {
  const value = pending!;
  pending = undefined;
  const previous = settings.destination;
  settings = { ...settings, destination: value };
  paintDestination();
  await save({ destination: value }, () => { settings = { ...settings, destination: previous }; paintDestination(); });
}

/**
 * Login do Google: a nuvem ocupa o lado esquerdo pedindo a conta, e a janela do Google — que o navegador abre
 * onde quiser — é movida para o lado direito assim que aparece.
 */
async function connectFlow(trigger?: HTMLButtonElement) {
  if (trigger) trigger.disabled = true;
  const overlay = el('div', 'connect');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'connect-title');
  const side = el('div', 'connect-side');
  const size = Math.round(Math.min(innerHeight * 0.42, innerWidth * 0.3));
  const cloud = avatar('cloud', size);
  const title = el('p', 'bubble connect-bubble', 'Escolha a conta Google onde vou guardar seus backups');
  title.id = 'connect-title';
  const note = el('p', 'hint', 'A janela do Google abriu do lado →');
  const cancel = button('Cancelar', 'btn-ghost');
  side.append(title, cloud.node, note, cancel);
  overlay.append(side);
  document.body.append(overlay);
  cancel.focus();
  cloud.bot.update({ lookAt: { x: 1, y: 0 } });

  let authWindow: number | undefined;
  // Metade direita da janela do navegador onde esta página está (o navegador recusa posições fora da tela).
  const here = await browser.windows.getCurrent().catch(() => undefined);
  const place = (created: { id?: number; type?: string }) => {
    if (authWindow !== undefined || created.id === undefined || created.type === 'normal') return;
    authWindow = created.id;
    const area = { left: here?.left ?? 0, top: here?.top ?? 0, width: here?.width ?? screen.availWidth, height: here?.height ?? screen.availHeight };
    const width = Math.min(520, Math.round(area.width / 2) - 24);
    const height = Math.min(720, area.height - 80);
    void browser.windows.update(created.id, { left: area.left + area.width - width - 24, top: area.top + 60, width, height, focused: true }).catch(() => {});
  };
  browser.windows.onCreated.addListener(place);
  // Fechar a janela do Google encerra o login com erro, como se a pessoa desistisse.
  cancel.onclick = () => { if (authWindow !== undefined) void browser.windows.remove(authWindow).catch(() => {}); else close(); };
  const close = () => { browser.windows.onCreated.removeListener(place); cloud.bot.destroy(); overlay.remove(); if (trigger) trigger.disabled = false; };
  try {
    await connectDrive();
    title.textContent = 'Pronto! Conectei sua conta.';
    note.textContent = '';
    cancel.hidden = true;
    cloud.bot.update({ lookAt: null, mood: 'happy' });
    jump(cloud.node, 30);
    await new Promise(resolve => setTimeout(resolve, 1300));
  } finally { close(); }
}
async function connectDrive() {
  showSaved('saving', 'Termine o login na janela do Google…');
  try {
    status = (await send('drive-connect')).status;
    showSaved('saved', 'Google Drive conectado');
  } catch (error) {
    showSaved('error', errorMessage(error));
    throw error;
  } finally { paintDestination(); }
}
async function disconnectDrive(control: HTMLButtonElement) {
  control.disabled = true;
  try {
    status = (await send('drive-disconnect')).status;
    showSaved('saved', 'Google Drive desconectado');
  } catch (error) { showSaved('error', errorMessage(error)); }
  paintDestination();
}
async function chooseDestination(value: Destination) {
  const { nodes, bots } = destinationCards.get(value)!;
  bots.forEach(bot => { bot.update({ mood: 'happy' }); setTimeout(() => bot.update({ mood: 'neutral' }), 1600); });
  nodes.forEach(node => jump(node, 16));
  if (value !== 'local') {
    // Confere a conexão de verdade antes de decidir: conectado salva direto; senão mostra "Conectar".
    pending = value === settings.destination ? undefined : value;
    checking = value;
    paintDestination();
    const [fresh] = await Promise.all([send('get-state').catch(() => undefined), new Promise(resolve => setTimeout(resolve, 600))]);
    if (fresh) status = fresh.status;
    checking = undefined;
    if ((pending ?? settings.destination) !== value) return paintDestination(); // a pessoa já escolheu outro
    if (!status.driveConnected) {
      paintDestination();
      destinationCards.get(value)!.slot.querySelector('button')?.focus();
      return;
    }
  }
  pending = value;
  if (value === settings.destination) { pending = undefined; paintDestination(); return; }
  await savePending();
}

// ---------- Frequência e retenção ----------
const frequencyCards = new Map<Frequency, HTMLButtonElement>();
const retention = el('input', 'input w-24');
const retentionError = el('p', 'field-error');
function buildFrequency() {
  const node = section('Com que frequência');
  const grid = el('div', 'grid3');
  for (const [value, label, note] of [['hourly', 'A cada hora', ''], ['daily', 'Todo dia', 'Mais comum'], ['weekly', 'Toda semana', '']] as const) {
    const card = el('button', 'choice small');
    card.type = 'button';
    card.append(el('b', '', label));
    if (note) card.append(el('span', 'badge badge-secondary badge-sm', note));
    card.onclick = () => {
      if (settings.frequency === value) return;
      const previous = settings.frequency;
      settings = { ...settings, frequency: value };
      paintFrequency();
      void save({ frequency: value }, () => { settings = { ...settings, frequency: previous }; paintFrequency(); });
    };
    frequencyCards.set(value, card);
    grid.append(card);
  }
  const more = el('details', 'more');
  const summary = el('summary', '', 'Mais opções');
  const row = el('div', 'retention');
  retention.id = 'retention';
  retention.type = 'number';
  retention.min = String(RETENTION_MIN);
  retention.max = String(RETENTION_MAX);
  retention.step = '1';
  retention.setAttribute('aria-describedby', 'retention-hint retention-error');
  const label = el('label', '', 'Quantos backups guardar');
  label.htmlFor = retention.id;
  const hint = el('p', 'hint', 'Os mais antigos são apagados. De 1 a 50.');
  hint.id = 'retention-hint';
  retentionError.id = 'retention-error';
  retentionError.setAttribute('aria-live', 'polite');
  row.append(label, retention);
  more.append(summary, row, hint, retentionError);
  retention.oninput = () => {
    clearTimeout(saveTimer);
    const value = Number(retention.value);
    const valid = retention.value.trim() !== '' && Number.isInteger(value) && value >= RETENTION_MIN && value <= RETENTION_MAX;
    retention.setAttribute('aria-invalid', String(!valid));
    retentionError.textContent = valid ? '' : `Use um número inteiro de ${RETENTION_MIN} a ${RETENTION_MAX}.`;
    if (!valid || value === settings.retention) return;
    // Espera a pessoa parar de digitar antes de salvar.
    saveTimer = window.setTimeout(() => {
      const previous = settings.retention;
      settings = { ...settings, retention: value };
      void save({ retention: value }, () => { settings = { ...settings, retention: previous }; retention.value = String(previous); });
    }, 600);
  };
  node.append(grid, more);
}
function paintFrequency() {
  for (const [value, card] of frequencyCards) card.setAttribute('aria-pressed', String(settings.frequency === value));
  if (document.activeElement !== retention) retention.value = String(settings.retention);
}

// ---------- Trazer de volta ----------
const result = el('section', 'result');
result.setAttribute('aria-live', 'polite');
const restoreError = el('p', 'field-error');
restoreError.setAttribute('role', 'alert');
const restoreControls: (HTMLButtonElement | HTMLInputElement)[] = [];
let restoring = false;
async function restore(task: () => Promise<Awaited<ReturnType<typeof send<'restore-file'>>>>) {
  if (restoring) return;
  restoring = true;
  restoreControls.forEach(control => { control.disabled = true; });
  restoreError.textContent = '';
  showSaved('saving', 'Trazendo seus favoritos de volta…');
  header.scrollIntoView({ block: 'nearest' });
  try {
    const restored = await orbit(stage, mascot, task());
    showSaved('saved', 'Restaurado');
    showRestoreResult(result, restored);
    result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    restoreError.textContent = errorMessage(error);
    showSaved('error', 'A restauração falhou');
  } finally {
    restoring = false;
    restoreControls.forEach(control => { control.disabled = false; });
  }
}
function buildRestore() {
  const node = section('Trazer de volta', 'Só adiciono o que falta. Nada é apagado.');
  const grid = el('div', 'grid2');
  // Drive
  const driveCard = el('div', 'panel');
  const list = el('div', 'backups');
  const look = button('Ver meus backups no Drive', 'btn-outline w-full');
  restoreControls.push(look);
  driveCard.append(el('h3', '', 'Do Google Drive'), look, list);
  look.onclick = async () => {
    look.disabled = true;
    list.replaceChildren(el('p', 'hint', 'Buscando seus backups…'));
    try {
      if (!status.driveConnected) await connectFlow(look);
      const { backups } = await send('drive-list');
      showBackups(list, backups);
    } catch (error) {
      list.replaceChildren(el('p', 'field-error', errorMessage(error)));
    } finally { look.disabled = false; }
  };
  // Arquivo
  const fileCard = el('div', 'panel');
  const file = el('input', 'file-input w-full');
  file.id = 'restore-file';
  file.type = 'file';
  file.accept = '.json,application/json';
  restoreControls.push(file);
  const fileLabel = el('label', 'hint', 'Um arquivo .json salvo pelo SaveID');
  fileLabel.htmlFor = file.id;
  fileCard.append(el('h3', '', 'De um arquivo'), fileLabel, file);
  file.onchange = () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    void restore(async () => {
      let backup: unknown;
      try { backup = JSON.parse(await chosen.text()); }
      catch { throw new Error('Não consegui ler este arquivo. Escolha um backup .json do SaveID.'); }
      return send('restore-file', { backup });
    }).finally(() => { file.value = ''; });
  };
  grid.append(driveCard, fileCard);
  node.append(grid, restoreError, result);
}

// Confirmação antes de restaurar do Drive (decisão: o modal fica nas configurações).
const dialog = el('dialog', 'modal');
dialog.setAttribute('aria-labelledby', 'restore-title');
const box = el('div', 'modal-box');
const dialogTitle = el('h2', 'text-xl font-bold', 'Trazer este backup de volta?');
dialogTitle.id = 'restore-title';
const dialogWhich = el('p', 'py-3 break-all');
const cancel = button('Cancelar', 'btn-ghost');
const confirm = button('Restaurar', 'btn-primary');
const dialogActions = el('div', 'modal-action');
dialogActions.append(cancel, confirm);
box.append(dialogTitle, dialogWhich, el('p', 'hint', 'Só adiciono o que falta. Nada é apagado. Extensões você instala depois, com um clique em cada.'), dialogActions);
dialog.append(box);
cancel.onclick = () => dialog.close();

function showBackups(list: HTMLElement, backups: BackupRef[]) {
  if (!backups.length) {
    list.replaceChildren(el('p', 'hint', 'Nenhum backup no seu Drive ainda. O primeiro aparece aqui depois do próximo backup.'));
    return;
  }
  const group = el('fieldset', 'options');
  group.append(el('legend', 'sr-only', 'Escolha o backup'));
  backups.forEach((backup, index) => {
    const id = `backup-${index}`;
    const row = el('label', 'option');
    row.htmlFor = id;
    const radio = el('input', 'radio radio-sm radio-primary');
    radio.type = 'radio';
    radio.name = 'backup';
    radio.id = id;
    radio.value = backup.id;
    radio.checked = index === 0;
    const text = el('span', 'option-text');
    text.append(el('b', '', when(new Date(backup.createdAt))), el('small', '', backup.name));
    row.append(radio, text);
    if (index === 0) row.append(el('span', 'badge badge-sm badge-secondary', 'Mais recente'));
    group.append(row);
  });
  const go = button('Restaurar este backup', 'btn-primary w-full');
  restoreControls.push(go);
  go.onclick = () => {
    const chosen = group.querySelector<HTMLInputElement>('input:checked');
    if (!chosen) return;
    dialogWhich.textContent = chosen.closest('label')?.querySelector('.option-text')?.textContent ?? '';
    confirm.onclick = () => { dialog.close(); void restore(() => send('restore-drive', { id: chosen.value })); };
    dialog.showModal();
    cancel.focus();
  };
  list.replaceChildren(group, go);
}

// ---------- Início ----------
async function init() {
  body.replaceChildren(el('p', 'hint center', 'Carregando…'));
  saved.textContent = '';
  try {
    ({ settings, status } = await send('get-state'));
    mascot.bot.update({ state: 'idle', mood: 'neutral' });
    body.replaceChildren();
    buildDestination();
    buildFrequency();
    buildRestore();
    body.append(dialog);
    paintDestination();
    paintFrequency();
  } catch (error) {
    mascot.bot.update({ state: 'blocked' });
    const retry = button('Tentar de novo', 'btn-primary');
    retry.onclick = () => void init();
    body.replaceChildren(el('p', 'field-error center', `Não consegui abrir as configurações: ${errorMessage(error)}`), retry);
  }
}
mascot.node.classList.add('tap');
mascot.node.onclick = () => jump(mascot.node, 20);

// Mudanças feitas no popup ou no onboarding aparecem aqui sem recarregar.
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !settings) return;
  if (changes.settings?.newValue) { settings = changes.settings.newValue as Settings; paintDestination(); paintFrequency(); }
  if (changes.status?.newValue) { status = { ...status, ...(changes.status.newValue as Status) }; paintDestination(); }
});
void init();
