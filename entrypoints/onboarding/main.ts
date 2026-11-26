import '~/assets/app.css';
import './style.css';
import { send } from '~/src/lib/messages';
import { RETENTION_MIN, RETENTION_MAX, type Frequency, type BackupRef, type RestoreResult, type Settings } from '~/src/lib/types';
import { el, button, message, errorMessage, showRestoreResult } from '../shared/ui';
import { avatar, avatars, burst, jump, reducedMotion } from '../shared/art';

const app = document.querySelector<HTMLElement>('#app')!;
let destination: 'drive' | 'local' | undefined;
let frequency: Frequency = 'daily';
let retention = 10;
let generation = 0;
let finishing = false;
let finished = false;
let teardown: (() => void)[] = [];

function action(text: string, callback: () => void, style = 'btn-primary'): HTMLButtonElement {
  const control = button(text, style);
  control.onclick = callback;
  return control;
}
function actions(...controls: HTMLElement[]): HTMLDivElement {
  const row = el('div', 'actions');
  row.append(...controls);
  return row;
}
function screen(title: string, step = 0, mood = '', size = 120) {
  generation++;
  // Avatares vivos seguem animando e ouvindo o ponteiro até serem destruídos.
  teardown.forEach(stop => stop());
  teardown = [];
  const page = el('section', `page ${mood}`);
  if (step) {
    const progress = el('div', 'dots');
    progress.setAttribute('aria-label', `Passo ${step} de 4`);
    for (let i = 1; i <= 4; i++) {
      const dash = el('i', i <= step ? 'on' : '');
      dash.setAttribute('aria-hidden', 'true');
      progress.append(dash);
    }
    progress.append(el('span', '', `Passo ${step} de 4`));
    page.append(progress);
  }
  const content = el('div', 'content');
  const { node: bot, bot: mascot } = avatar('lock', size);
  teardown.push(() => mascot.destroy());
  const token = generation;
  // Montado parado e trocado depois: montar já em "done" pula a comemoração.
  const look = ({ working: { state: 'working' }, celebrate: { state: 'done', mood: 'happy' }, sad: { state: 'blocked' } } as const)[mood as 'working'];
  if (look) setTimeout(() => { if (token === generation) mascot.update(look); }, 250);
  const heading = el('h1', '', title);
  heading.tabIndex = -1;
  content.append(bot, heading);
  page.append(content);
  app.replaceChildren(page);
  heading.focus();
  return { content, bot, mascot, heading, token };
}
function feedback(text = '') {
  const node = message();
  node.className = 'feedback text-error';
  node.textContent = text;
  return node;
}
function configured() {
  finished = true;
  const { content } = screen('Você já configurou o SaveID.');
  content.append(action('Abrir configurações', openOptions));
}
function openOptions() {
  void browser.runtime.openOptionsPage().catch(error => {
    app.querySelector('.content')?.append(feedback(errorMessage(error)));
  });
}
async function init() {
  const { content, token } = screen('Carregando…');
  content.append(el('span', 'loading loading-spinner'));
  try {
    const state = await send('get-state');
    if (token !== generation) return;
    if (state.settings.onboardingDone) configured();
    else welcome();
  } catch (error) {
    if (token !== generation) return;
    const { content } = screen('Não consegui abrir a configuração.');
    content.append(feedback(errorMessage(error)), action('Tentar de novo', () => void init()));
  }
}
function welcome() {
  const { content, bot, mascot, token } = screen('Oi! Eu sou o SaveID.', 1, '', 180);
  // Chega feliz (óculos sobem) e pula a cada clique; o clique é só um agrado, nada depende dele.
  setTimeout(() => { if (token === generation) mascot.update({ mood: 'happy' }); }, 500);
  bot.classList.add('tap');
  bot.onclick = () => jump(bot);
  content.append(el('p', 'sub', 'Eu guardo seus favoritos e a lista das suas extensões onde você escolher — e trago tudo de volta quando você trocar de navegador ou de computador.'), action('Começar', chooseDestination));
}
function chooseDestination() {
  const { content, bot, mascot, heading, token } = screen('Onde guardar seus backups?', 2, '', 64);
  const head = el('div', 'head');
  const title = el('div');
  title.append(heading, el('p', 'sub', 'Você pode mudar isso depois nas configurações.'));
  head.append(bot, title);
  content.append(head);
  heading.focus();
  const choices = el('div', 'choices');
  const say = message();
  say.className = 'say';
  const proceed = action('Continuar', () => void connect());
  proceed.disabled = true;
  const cards: HTMLButtonElement[] = [];
  const bots: ReturnType<typeof avatar>['bot'][] = [];
  let cloudIcon: HTMLElement | undefined;
  let morph = 0;
  // Nuvem encolhe, vira coração, bate duas vezes e volta a ser nuvem. Outro clique cancela (morph muda).
  async function heart(icon: HTMLElement, bot: ReturnType<typeof avatar>['bot'], run: number) {
    const swap = async (definition: typeof avatars.cloud) => {
      await icon.animate([{ scale: '1' }, { scale: '0', rotate: '-20deg' }], { duration: 160, easing: 'ease-in' }).finished;
      if (run !== morph || token !== generation) throw new Error('cancelado');
      bot.update({ definition });
      await icon.animate([{ scale: '0', rotate: '20deg' }, { scale: '1.15' }, { scale: '1' }], { duration: 300, easing: 'ease-out' }).finished;
    };
    try {
      await swap(avatars.heart);
      await icon.animate([{ scale: '1' }, { scale: '1.12' }, { scale: '1' }, { scale: '1.12' }, { scale: '1' }], { duration: 900, easing: 'ease-in-out' }).finished;
      if (run !== morph || token !== generation) return;
      await swap(avatars.cloud);
    } catch { /* cancelado por outro clique ou troca de tela */ }
  }
  const recovery = el('div', 'actions');
  const cardStatus = feedback();
  cardStatus.classList.add('card-status');
  let pending = false;
  for (const [kind, name, hint] of [
    ['drive', 'Google Drive', 'Abre em qualquer computador'],
    ['local', 'Este computador', 'Fica na pasta Downloads'],
  ] as const) {
    const card = el('button', 'choice');
    card.type = 'button';
    card.setAttribute('aria-pressed', 'false');
    const stage = el('span', 'stage');
    const { node: icon, bot: iconBot } = avatar(kind === 'drive' ? 'cloud' : 'computer', 130);
    if (kind === 'drive') cloudIcon = icon;
    bots.push(iconBot);
    teardown.push(() => iconBot.destroy());
    stage.append(icon);
    card.append(stage, el('b', '', name), el('small', '', hint));
    card.onclick = () => {
      if (pending) return;
      destination = kind;
      cards.forEach(c => c.setAttribute('aria-pressed', String(c === card)));
      // Para a nuvem no meio do coração e devolve a forma de nuvem.
      morph++;
      cloudIcon?.getAnimations().forEach(a => a.cancel());
      bots.forEach((b, i) => b.update({ state: 'idle', mood: 'neutral', ...(i === 0 && { definition: avatars.cloud }) }));
      iconBot.update({ state: kind === 'drive' ? 'idle' : 'done', mood: 'happy' });
      proceed.disabled = false;
      cardStatus.replaceChildren();
      recovery.replaceChildren();
      mascot.update({ lookAt: { x: kind === 'drive' ? -0.8 : 0.8, y: 0.6 }, mood: 'happy' });
      say.textContent = kind === 'drive' ? 'Boa! Na nuvem você acessa de qualquer lugar.' : 'Boa! Fica guardado aqui no seu computador.';
      if (!reducedMotion()) {
        if (kind === 'drive') void heart(icon, iconBot, ++morph);
        else icon.animate([{ scale: '1 1' }, { scale: '1.2 .8' }, { scale: '.92 1.12' }, { scale: '1.04 .97' }, { scale: '1 1' }], { duration: 650, easing: 'ease-out' });
        burst(icon, 14);
      }
    };
    cards.push(card);
    choices.append(card);
  }
  content.append(choices, say, recovery, proceed);
  async function connect() {
    if (pending || !destination) return;
    pending = true;
    proceed.disabled = true;
    cards.forEach(c => { c.disabled = true; });
    const current = destination;
    const host = cards[current === 'drive' ? 0 : 1]!;
    // Keep retry controls outside the card button to avoid nested interactive elements.
    recovery.replaceChildren();
    host.append(cardStatus);
    cardStatus.className = 'card-status feedback';
    cardStatus.replaceChildren(el('span', 'loading loading-spinner loading-sm'), document.createTextNode(current === 'drive' ? ' Termine o login na janela do Google…' : ' Salvando sua escolha…'));
    try {
      await send('save-settings', { settings: { destination: current } });
      if (token !== generation) return;
      if (current === 'drive') await send('drive-connect');
      if (token !== generation) return;
      await restoreChoice();
    } catch (error) {
      if (token !== generation) return;
      cardStatus.className = 'card-status feedback text-error';
      cardStatus.textContent = errorMessage(error);
      const retry = action('Tentar de novo', () => { recovery.replaceChildren(); void connect(); });
      const local = action('Usar este computador', () => {
        recovery.replaceChildren();
        cards[1]!.click();
        void connect();
      }, 'btn-outline');
      recovery.append(retry, local);
    } finally {
      pending = false;
      proceed.disabled = false;
      cards.forEach(c => { c.disabled = false; });
    }
  }
}
function working(title: string, step: number) {
  const view = screen(title, step, 'working', 160);
  const status = message();
  status.textContent = title;
  view.content.append(status);
  const timer = window.setTimeout(() => { if (view.token === generation) status.textContent = 'Ainda trabalhando…'; }, 2000);
  return { ...view, stop: () => clearTimeout(timer) };
}
async function restoreChoice() {
  if (destination === 'local') { fileChoice(); return; }
  const view = working('Buscando seus backups…', 3);
  try {
    const { backups } = await send('drive-list');
    if (view.token !== generation) return;
    if (!backups.length) preferences();
    else driveChoice(backups.slice(0, 50), backups.length);
  } catch (error) {
    if (view.token !== generation) return;
    const { content } = screen('Não consegui buscar seus backups.', 3);
    content.append(feedback(errorMessage(error)), actions(action('Tentar de novo', () => void restoreChoice()), action('Pular', preferences, 'btn-outline')));
  } finally { view.stop(); }
}
function restoreHint() { return el('p', 'sub', 'Só adiciono o que falta. Nada é apagado.'); }
function driveChoice(backups: BackupRef[], count: number) {
  const { content } = screen('Já tem backup?', 3);
  content.append(el('p', '', `Encontrei ${count} ${count === 1 ? 'backup' : 'backups'} no seu Drive. Quer trazer o mais recente de volta?`), restoreHint());
  const select = el('select', 'select w-full');
  select.id = 'drive-backup';
  for (const backup of backups) {
    const option = el('option', '', `${new Date(backup.createdAt).toLocaleString('pt-BR')} — ${backup.name}`);
    option.value = backup.id;
    select.append(option);
  }
  const field = el('div', 'field');
  field.hidden = true;
  const label = el('label', '', 'Qual backup você quer trazer?');
  label.htmlFor = select.id;
  field.append(label, select);
  const restore = action('Restaurar o mais recente', () => void restoreBackup(() => send('restore-drive', { id: select.value }), () => driveChoice(backups, count)));
  const other = action('Escolher outro', () => { field.hidden = false; restore.textContent = 'Restaurar selecionado'; other.hidden = true; select.focus(); }, 'btn-link');
  content.append(actions(restore, action('Pular', preferences, 'btn-outline')), other, field);
}
function fileChoice(error = '') {
  const { content } = screen('Tem um arquivo de backup do SaveID?', 3);
  const field = el('div', 'field');
  const file = el('input', 'file-input w-full');
  file.id = 'restore-file';
  file.type = 'file';
  file.accept = '.json,application/json';
  file.setAttribute('aria-describedby', 'file-error');
  const label = el('label', '', 'Escolha seu arquivo de backup');
  label.htmlFor = file.id;
  const errorNode = feedback(error);
  errorNode.id = 'file-error';
  file.setAttribute('aria-invalid', String(Boolean(error)));
  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    const token = generation;
    file.disabled = true;
    try {
      const text = await chosen.text();
      if (token !== generation) return;
      let backup: unknown;
      try { backup = JSON.parse(text); }
      catch { throw new Error('Não consegui ler este arquivo. Escolha um backup .json do SaveID.'); }
      void restoreBackup(() => send('restore-file', { backup }), fileChoice);
    } catch (error) {
      if (token !== generation) return;
      errorNode.textContent = errorMessage(error);
      file.setAttribute('aria-invalid', 'true');
      file.disabled = false;
      file.focus();
    } finally { file.disabled = false; file.value = ''; }
  };
  field.append(label, file, errorNode);
  content.append(restoreHint(), field, action('Pular, é a primeira vez', preferences, 'btn-outline'));
}
async function restoreBackup(run: () => Promise<RestoreResult>, retry: (error?: string) => void) {
  const view = working('Trazendo seus favoritos de volta…', 3);
  try {
    const result = await run();
    if (view.token !== generation) return;
    const { content } = screen('Seus favoritos estão de volta.', 3);
    const panel = el('section', 'result');
    panel.setAttribute('aria-live', 'polite');
    showRestoreResult(panel, result);
    content.append(panel, action('Continuar', preferences));
  } catch (error) {
    if (view.token !== generation) return;
    retry(errorMessage(error));
    // Drive errors retain the selection and offer the same restore action again.
    if (destination === 'drive') app.querySelector('.content')?.append(feedback(errorMessage(error)));
  } finally { view.stop(); }
}
function preferences() {
  const { content } = screen('Com que frequência?', 4);
  const choices = el('div', 'frequency');
  for (const [value, label] of [['hourly', 'A cada hora'], ['daily', 'Todo dia'], ['weekly', 'Toda semana']] as const) {
    const card = el('button', 'choice');
    card.type = 'button';
    card.setAttribute('aria-pressed', String(frequency === value));
    card.append(el('b', '', label));
    if (value === 'daily') card.append(el('span', 'badge badge-secondary badge-sm', 'Mais comum'));
    card.onclick = () => {
      frequency = value;
      for (const other of choices.children) other.setAttribute('aria-pressed', String(other === card));
    };
    choices.append(card);
  }
  const advanced = el('div', 'advanced field');
  advanced.hidden = true;
  advanced.id = 'advanced';
  const input = el('input', 'input w-full');
  input.id = 'retention';
  input.type = 'number';
  input.min = String(RETENTION_MIN);
  input.max = String(RETENTION_MAX);
  input.step = '1';
  input.value = String(retention);
  input.setAttribute('aria-describedby', 'retention-hint retention-error');
  const label = el('label', '', 'Quantos backups guardar');
  label.htmlFor = input.id;
  const hint = el('p', 'text-sm', 'Os mais antigos são apagados.');
  hint.id = 'retention-hint';
  const validation = feedback();
  validation.id = 'retention-error';
  function validate() {
    const value = Number(input.value);
    const valid = input.value.trim() !== '' && Number.isInteger(value) && value >= RETENTION_MIN && value <= RETENTION_MAX;
    input.setAttribute('aria-invalid', String(!valid));
    validation.textContent = valid ? '' : `Informe um número inteiro de ${RETENTION_MIN} a ${RETENTION_MAX}.`;
    if (valid) retention = value;
    return valid;
  }
  input.oninput = validate;
  advanced.append(label, input, hint, validation);
  const more = action('Mais opções', () => {
    advanced.hidden = !advanced.hidden;
    more.setAttribute('aria-expanded', String(!advanced.hidden));
    if (!advanced.hidden) input.focus();
  }, 'btn-link');
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-controls', advanced.id);
  const submit = action('Fazer o primeiro backup', () => {
    if (!validate()) { advanced.hidden = false; more.setAttribute('aria-expanded', 'true'); input.focus(); return; }
    void firstBackup();
  });
  content.append(choices, more, advanced, submit);
}
async function firstBackup() {
  const view = working('Fazendo seu primeiro backup…', 4);
  finishing = true;
  let saved = false;
  try {
    await send('save-settings', { settings: { frequency, retention } });
    saved = true;
    if (view.token !== generation) return;
    await send('finish-onboarding');
    finished = true;
    await send('backup-now');
    if (view.token === generation) celebrate();
  } catch (error) {
    if (view.token !== generation) return;
    const { content } = screen('O backup não foi salvo.', 4, 'sad', 160);
    content.append(feedback(errorMessage(error)));
    content.append(el('p', '', saved ? 'Suas escolhas já ficaram salvas.' : 'Não consegui salvar suas escolhas. Tente de novo para concluir.'));
    content.append(actions(action('Tentar de novo', () => void firstBackup()), action('Fazer depois', () => window.close(), 'btn-outline')));
  } finally { finishing = false; view.stop(); }
}
function celebrate() {
  const { content, bot } = screen('Primeiro backup feito!', 0, 'celebrate', 190);
  const place = destination === 'drive' ? 'Está na pasta SaveID do seu Google Drive.' : 'Está na pasta Downloads/SaveID.';
  const schedule = { hourly: 'a cada hora', daily: 'todo dia', weekly: 'toda semana' }[frequency];
  content.append(el('p', '', `${place} Daqui pra frente eu faço isso sozinho, ${schedule}.`), actions(action('Abrir configurações', openOptions), action('Fechar', () => window.close(), 'btn-outline')));
  requestAnimationFrame(() => burst(bot, 48));
}
// A second open onboarding tab follows the shared completion state.
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.settings?.newValue as Settings | undefined)?.onboardingDone && !finishing && !finished) configured();
});
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
  if (event.matches) document.getAnimations().forEach(animation => animation.cancel());
});
void init();
