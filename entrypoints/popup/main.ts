import '~/assets/app.css';
import './style.css';
import { send } from '~/src/lib/messages';
import { FREQUENCY_MINUTES, type Settings, type Status } from '~/src/lib/types';
import { el, button, errorMessage, when } from '../shared/ui';
import { avatar, orbit, reducedMotion } from '../shared/art';

// Classes sem nomes do daisyUI/Tailwind (hero, loading, ring…), que trazem estilos próprios.
// O cadeado é o botão: tocar nele (ou no botão) faz o backup, com o anel de orbit() em volta.
const app = document.querySelector<HTMLElement>('#app')!;
const bubble = el('p', 'bubble');
bubble.setAttribute('aria-live', 'polite');
const stage = el('div', 'stage');
const mascot = avatar('lock', 130);
mascot.node.classList.add('tap');
stage.append(mascot.node);

const info = el('p', 'info');
const problem = el('div', 'problem');
problem.setAttribute('role', 'alert');
const pills = el('div', 'pills');
const [bookmarks, extensions] = ['favoritos', 'extensões'].map(label => {
  const pill = el('div', 'pill');
  const value = el('b', 'num', '—');
  pill.append(value, el('small', '', label));
  pills.append(pill);
  return value;
}) as [HTMLElement, HTMLElement];
const destination = el('div', 'dest');
const primary = button('Fazer backup agora', 'btn-primary w-full');
const settingsButton = button('Configurações', 'btn-ghost w-full');
app.replaceChildren(el('div', 'top'), info, problem, pills, destination, primary, settingsButton);
app.firstElementChild!.append(bubble, stage);

let state: { settings: Settings; status: Status; next?: number } | undefined;
let busy = false;
let action: () => void = () => {};
mascot.node.onclick = () => action();
primary.onclick = () => action();

const say = (text: string) => { bubble.textContent = text; };
function countTo(node: HTMLElement, to: number) {
  const from = Number(node.dataset.v ?? to);
  node.dataset.v = String(to);
  if (reducedMotion() || from === to) { node.textContent = to.toLocaleString('pt-BR'); return; }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / 900);
    node.textContent = Math.round(from + (to - from) * (1 - (1 - t) ** 3)).toLocaleString('pt-BR');
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function openTab(path: '/onboarding.html' | 'options') {
  const opening = path === 'options' ? browser.runtime.openOptionsPage() : browser.tabs.create({ url: browser.runtime.getURL(path) });
  opening.then(() => window.close(), error => showProblem(errorMessage(error)));
}
settingsButton.onclick = () => openTab('options');
function showProblem(text: string) {
  problem.textContent = text;
  problem.hidden = !text;
}
const destinations = { drive: ['cloud'], local: ['computer'], both: ['cloud', 'computer'] } as const;
const destinationText = { drive: 'No seu Google Drive', local: 'Neste computador, em Downloads/SaveID', both: 'No Google Drive e neste computador' };
let shownDestination = '';
let destinationBots: ReturnType<typeof avatar>['bot'][] = [];

function render() {
  if (!state || busy) return;
  const { settings, status, next } = state;
  primary.disabled = false;
  pills.hidden = destination.hidden = info.hidden = !settings.onboardingDone;
  showProblem('');
  if (!settings.onboardingDone) {
    say('Vamos guardar seus favoritos?');
    mascot.bot.update({ state: 'idle', mood: 'neutral' });
    primary.textContent = 'Configurar';
    action = () => openTab('/onboarding.html');
    return;
  }
  const last = status.lastBackupAt ? new Date(status.lastBackupAt) : undefined;
  // Atrasado: passou o dobro da frequência sem backup (o navegador pode ter ficado fechado).
  const late = !!last && Date.now() - last.getTime() > 2 * FREQUENCY_MINUTES[settings.frequency] * 60000;
  info.replaceChildren(
    ...(last ? [document.createTextNode('Último backup '), el('strong', late ? 'text-warning' : '', when(last)), ...(late ? [el('span', 'text-warning', ' · atrasado')] : [])] : [document.createTextNode('Nenhum backup ainda')]),
    ...(next ? [el('br'), document.createTextNode(`Próximo ${when(new Date(next))}`)] : []),
  );
  pills.hidden = !status.lastCounts;
  if (status.lastCounts) { countTo(bookmarks, status.lastCounts.bookmarks); countTo(extensions, status.lastCounts.extensions); }
  if (shownDestination !== settings.destination) {
    shownDestination = settings.destination;
    destinationBots.forEach(bot => bot.destroy());
    const made = destinations[settings.destination].map(kind => avatar(kind, 26));
    destinationBots = made.map(m => m.bot);
    destination.replaceChildren(...made.map(m => m.node), el('span', '', destinationText[settings.destination]));
  }
  action = () => void backup();
  const error = status.lastError;
  if (error) {
    mascot.bot.update({ state: 'blocked', mood: 'neutral' });
    say('Ops! O último backup falhou.');
    // Drive desconectado: tentar de novo falharia igual, então a ação principal é reconectar.
    const disconnected = error.destination === 'drive' && !status.driveConnected;
    showProblem(disconnected ? 'O Google Drive desconectou. Conecte de novo para voltar a guardar.' : `Não salvei: ${error.message}`);
    primary.textContent = disconnected ? 'Conectar de novo' : 'Tentar de novo';
    if (disconnected) action = () => void connectDrive();
    return;
  }
  mascot.bot.update({ state: 'idle' });
  say(!last ? 'Toque em mim para o primeiro backup' : late ? 'Faz tempo que não guardo nada!' : 'Toque em mim para guardar agora');
  primary.textContent = last ? 'Fazer backup agora' : 'Fazer o primeiro backup';
}

async function connectDrive() {
  primary.disabled = true;
  try {
    const { status } = await send('drive-connect');
    if (state) state.status = status;
    render();
  } catch (error) {
    primary.disabled = false;
    showProblem(errorMessage(error));
  }
}

async function backup() {
  if (busy || !state) return;
  busy = true;
  primary.disabled = true;
  primary.setAttribute('aria-busy', 'true');
  primary.textContent = 'Fazendo backup…';
  say('Guardando…');
  showProblem('');
  const slow = setTimeout(() => { primary.textContent = 'Ainda trabalhando…'; say('Ainda guardando…'); }, 2000);
  try {
    const { status } = await orbit(stage, mascot, send('backup-now'));
    state.status = status;
    clearTimeout(slow);
    say('Prontinho, guardei!');
    primary.textContent = 'Backup feito agora';
    if (status.lastCounts) { pills.hidden = false; countTo(bookmarks, status.lastCounts.bookmarks); countTo(extensions, status.lastCounts.extensions); }
    await new Promise(resolve => setTimeout(resolve, 3200));
    mascot.bot.update({ mood: 'neutral' });
  } catch (error) {
    clearTimeout(slow);
    try { state.status = (await send('get-state')).status; } catch { /* mantém o estado anterior */ }
    if (!state.status.lastError) showProblem(errorMessage(error));
  } finally {
    primary.removeAttribute('aria-busy');
    busy = false;
    await refreshNext();
    render();
  }
}

async function refreshNext() {
  if (!state) return;
  try { state.next = (await browser.alarms.get('saveid-backup'))?.scheduledTime; } catch { state.next = undefined; }
}

async function init() {
  primary.disabled = true;
  primary.textContent = 'Fazer backup agora';
  say('Um instante…');
  pills.hidden = destination.hidden = false;
  info.textContent = 'Carregando…';
  showProblem('');
  try {
    const { settings, status } = await send('get-state');
    state = { settings, status };
    await refreshNext();
    render();
  } catch (error) {
    mascot.bot.update({ state: 'blocked' });
    say('Não consegui ler o estado do SaveID.');
    info.textContent = errorMessage(error);
    pills.hidden = destination.hidden = true;
    primary.disabled = false;
    primary.textContent = 'Tentar de novo';
    action = () => void init();
  }
}

// O backup automático pode terminar com o popup aberto.
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !state || busy) return;
  if (changes.status?.newValue) state.status = changes.status.newValue as Status;
  if (changes.settings?.newValue) state.settings = changes.settings.newValue as Settings;
  if (changes.status || changes.settings) void refreshNext().then(render);
});
void init();
