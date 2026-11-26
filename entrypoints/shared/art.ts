import './art.css';
import type { AvatarDefinition, EyeMark } from 'open-bot-avatar';
import { MOOD_MS } from 'open-bot-avatar';
import { mountAvatar } from 'open-bot-avatar/dom';
import { fluffy } from 'open-bot-avatar/materials/fluffy';

// Avatares open-bot-avatar: uma silhueta em viewBox 100×100 + olhos (validados em art.test.ts).
export const avatars = {
  // Mascote. O segundo trecho, anti-horário, é o furo da alça.
  lock: { version: 1, id: 'saveid-cadeado', name: 'Cadeado',
    body: { path: 'M30 44 V36 A20 20 0 0 1 70 36 V44 H72 A8 8 0 0 1 80 52 V78 A8 8 0 0 1 72 86 H28 A8 8 0 0 1 20 78 V52 A8 8 0 0 1 28 44 Z M39 44 H61 V36 A11 11 0 0 0 39 36 Z' },
    eyes: { x: 50, y: 63, spacing: 14, scale: 1 } },
  cloud: { version: 1, id: 'saveid-nuvem', name: 'Nuvem',
    body: { path: 'M30 78 A18 18 0 0 1 30 42 A22 22 0 0 1 72 40 A19 19 0 0 1 70 78 Z' },
    eyes: { x: 52, y: 58, spacing: 13, scale: 1 } },
  computer: { version: 1, id: 'saveid-computador', name: 'Computador',
    body: { path: 'M24 18 H76 A10 10 0 0 1 86 28 V58 A10 10 0 0 1 76 68 H56 V76 H64 A4 4 0 0 1 64 84 H36 A4 4 0 0 1 36 76 H44 V68 H24 A10 10 0 0 1 14 58 V28 A10 10 0 0 1 24 18 Z' },
    eyes: { x: 50, y: 43, spacing: 14, scale: 1 } },
  heart: { version: 1, id: 'saveid-coracao', name: 'Coração',
    body: { path: 'M50 88 L14 52 A19 19 0 0 1 50 26 A19 19 0 0 1 86 52 Z' },
    eyes: { x: 50, y: 52, spacing: 13, scale: 1 } },
} satisfies Record<string, AvatarDefinition>;

/** Avatar vivo de pelúcia (WebGL2; sem ele, liso); respeita "reduzir movimento" do sistema. */
export function avatar(kind: keyof typeof avatars, size = 120) {
  const node = document.createElement('span');
  node.className = 'bot'; // não "avatar": o daisyUI recorta .avatar>div
  node.style.width = node.style.height = `${size}px`;
  const ink = tokenHex('--color-base-100'), color = tokenHex('--color-primary');
  const bot = mountAvatar(node, { definition: avatars[kind], color, eyeColor: ink, material: fluffy, followPointer: true, label: '',
    // A pelúcia pinta os olhos na própria textura; da cor do corpo, não escapam por baixo das lentes.
    ...(kind === 'lock' && { eyeColor: color, paintEye: (ctx, mark, box) => sunglasses(ctx, mark, box, ink, liftNow(), peeking) }) });
  // Óculos sobem quando está feliz ou espiando, no tempo da troca de humor da biblioteca (MOOD_MS),
  // que não expõe o progresso.
  let lift = { from: 0, to: 0, at: 0 }, happy = false, peeking = false;
  const liftNow = () => {
    const t = reducedMotion() ? 1 : Math.min(1, (performance.now() - lift.at) / MOOD_MS);
    return lift.from + (lift.to - lift.from) * (1 - (1 - t) ** 3);
  };
  const raise = () => {
    const to = happy || peeking ? 1 : 0;
    if (to !== lift.to) lift = { from: liftNow(), to, at: performance.now() };
  };
  const update = bot.update;
  bot.update = next => {
    if (next.mood !== undefined) happy = next.mood === 'happy';
    raise();
    update(next);
  };
  /** Óculos erguidos com os olhos normais à mostra (ex.: acompanhar um carregamento). */
  const peek = (on: boolean) => { peeking = on; raise(); update({}); };
  return { node, bot, peek };
}

// Óculos escuros: desenhados no plano do rosto, então giram e inclinam com o cadeado. Ficam presos ao rosto
// (não seguem o olhar); o olho só diz o lado (gancho paintEye: patches/open-bot-avatar+0.5.1.patch).
// Com `lift` > 0 os óculos sobem e inclinam, e o olho da biblioteca (feliz) aparece embaixo.
function sunglasses(ctx: CanvasRenderingContext2D, mark: EyeMark, eye: { x: number; y: number; w: number; h: number }, ink: string, lift: number, peeking: boolean) {
  const face = avatars.lock.eyes, side = eye.x + eye.w / 2 < face.x ? -1 : 1;
  ctx.fillStyle = ctx.strokeStyle = ink;
  // Sob os óculos erguidos aparece o olho feliz (arco); espiando, qualquer olho. Fora disso o meio da troca
  // de humor fica escondido (parecia uma gota).
  if (lift > 0.5 && (peeking || mark.shape === 'arc')) {
    ctx.globalAlpha = Math.min(1, (lift - 0.5) * 2);
    if (mark.shape === 'pill') {
      ctx.beginPath();
      ctx.roundRect(mark.x, mark.y, mark.width, mark.height, mark.radius);
      ctx.fill();
    } else if (mark.shape === 'arc') {
      ctx.lineWidth = mark.strokeWidth;
      ctx.lineCap = 'round';
      ctx.stroke(new Path2D(mark.d));
    } else ctx.fill(new Path2D(mark.d));
    ctx.globalAlpha = 1;
  }
  const w = 16, h = 12, cx = side * 8.5, top = -h / 2;
  ctx.save();
  ctx.translate(face.x, face.y - 15 * lift); // erguido até a testa, passando um pouco do topo do corpo
  ctx.rotate(-0.14 * lift);
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, top, w, h, [2.5, 2.5, 6, 6]);
  ctx.fill();
  ctx.fillRect(Math.min(cx, 0), top, Math.abs(cx), 2); // meia ponte até o meio
  ctx.strokeStyle = 'rgba(255,255,255,.4)';
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - w / 2 + 3, top + 6);
  ctx.lineTo(cx - w / 2 + 6.5, top + 2.5);
  ctx.stroke();
  ctx.restore();
}

// As fitas da comemoração só derivam do corpo com cor em hex; o tema é oklch, então converto.
function tokenHex(token: string): string {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  ctx.fillRect(0, 0, 1, 1);
  return '#' + [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('');
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

type Avatar = ReturnType<typeof avatar>;

/**
 * Anel de progresso em volta do cadeado enquanto `task` roda (o `host` contém o avatar e tem posição relativa):
 * o cadeado ergue os óculos e segue a ponta; no sucesso o anel vira fogos e ele pula, feliz (quem chama
 * devolve o humor depois). Sem progresso real, a barra corre até 85% e fecha quando a tarefa termina
 * (mínimo 1,5 s, para a animação se ler). Rejeita com o erro da tarefa.
 */
export async function orbit<T>(host: HTMLElement, mascot: Avatar, task: Promise<T>): Promise<T> {
  let svg = host.querySelector<SVGSVGElement>(':scope > svg.orbit');
  if (!svg) {
    const ns = 'http://www.w3.org/2000/svg';
    svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('orbit');
    for (const cls of ['rail', 'arc']) {
      const circle = document.createElementNS(ns, 'circle');
      for (const [k, v] of [['class', cls], ['cx', '50'], ['cy', '50'], ['r', '46'], ['pathLength', '1']] as const) circle.setAttribute(k, v);
      svg.append(circle);
    }
    host.prepend(svg);
  }
  const arc = svg.querySelector<SVGCircleElement>('.arc')!;
  arc.style.strokeDashoffset = '1';
  host.classList.remove('popped');
  host.classList.add('saving');
  mascot.peek(true);
  mascot.bot.update({ state: 'idle', mood: 'neutral' });
  const start = performance.now();
  let done = false, stopped = false, shown = 0;
  const progress = new Promise<void>(resolve => {
    const tick = (now: number) => {
      if (stopped) return resolve();
      const t = now - start;
      const target = done && t >= 1500 ? 1 : 0.85 * (1 - (1 - Math.min(1, t / 1400)) ** 3);
      shown = reducedMotion() ? target : shown + (target - shown) * 0.18;
      arc.style.strokeDashoffset = String(1 - shown);
      const angle = -Math.PI / 2 + shown * Math.PI * 2;
      mascot.bot.update({ lookAt: { x: Math.cos(angle), y: Math.sin(angle) } });
      if (shown > 0.995) resolve(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  try {
    const result = await task;
    done = true;
    await progress;
    mascot.peek(false);
    mascot.bot.update({ lookAt: null, mood: 'happy' });
    host.classList.add('popped');
    fireworks(svg);
    jump(mascot.node, 30);
    setTimeout(() => jump(mascot.node, 18), 700);
    setTimeout(() => host.classList.remove('saving', 'popped'), 450);
    return result;
  } catch (error) {
    stopped = true;
    mascot.peek(false);
    mascot.bot.update({ lookAt: null });
    host.classList.remove('saving');
    throw error;
  }
}

/** Pulo com agachada e quique; nada se o sistema pede menos movimento. */
export function jump(node: HTMLElement, height = 38): void {
  if (reducedMotion()) return;
  node.animate([
    { translate: '0 0', scale: '1 1' },
    { translate: '0 0', scale: '1.12 .86', offset: .15 },
    { translate: `0 -${height}px`, scale: '.94 1.08', offset: .45 },
    { translate: '0 0', scale: '1.1 .9', offset: .8 },
    { translate: '0 0', scale: '1 1' },
  ], { duration: 650, easing: 'ease-out' });
}

/** Fogos de artifício saindo de um círculo (centro e raio em px da página): faíscas pela borda, depois estouros. */
export function fireworks(target: Element): void {
  if (reducedMotion()) return;
  const r = target.getBoundingClientRect();
  const cx = r.left + r.width / 2 + scrollX, cy = r.top + r.height / 2 + scrollY, radius = r.width / 2;
  const spark = (x: number, y: number, angle: number, distance: number, delay: number, cls: string) => {
    const node = document.createElement('i');
    node.className = `spark ${cls}`;
    node.setAttribute('aria-hidden', 'true');
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    document.body.append(node);
    const dx = Math.cos(angle) * distance, dy = Math.sin(angle) * distance;
    const animation = node.animate([
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx * .8}px), calc(-50% + ${dy * .8}px)) scale(1)`, opacity: 1, offset: .6 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 18}px)) scale(.2)`, opacity: 0 },
    ], { duration: 1100, delay, easing: 'cubic-bezier(.15,.7,.3,1)', fill: 'backwards' });
    animation.onfinish = animation.oncancel = () => node.remove();
  };
  // O anel vira faíscas: cada ponto da borda voa para fora.
  for (let i = 0; i < 32; i++) {
    const a = Math.PI * 2 * i / 32;
    spark(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, a, 40 + Math.random() * 40, 0, i % 2 ? 'firework' : 'firework alt');
  }
  // Três estouros em volta, em seguida.
  for (let k = 0; k < 3; k++) {
    const a = -Math.PI / 2 + (k - 1) * 1.1, x = cx + Math.cos(a) * radius * 1.15, y = cy + Math.sin(a) * radius * 1.15;
    for (let i = 0; i < 14; i++) spark(x, y, Math.PI * 2 * i / 14, 30 + Math.random() * 30, 250 + k * 220, k % 2 ? 'firework alt' : 'firework');
  }
}

export function burst(target: Element, count = 14): void {
  if (reducedMotion()) return;
  const r = target.getBoundingClientRect();
  for (let i = 0; i < count; i++) {
    const spark = document.createElement('i');
    spark.className = count > 20 ? 'spark confetti' : 'spark';
    spark.setAttribute('aria-hidden', 'true');
    spark.style.left = `${r.left + r.width / 2 + scrollX}px`;
    spark.style.top = `${r.top + r.height / 2 + scrollY}px`;
    document.body.append(spark);
    const a = Math.PI * 2 * i / count, d = (count > 20 ? 130 : 60) + Math.random() * 60;
    const animation = spark.animate([
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
      { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d}px)) rotate(180deg) scale(.2)`, opacity: 0 },
    ], { duration: count > 20 ? 1200 : 700, easing: 'cubic-bezier(.2,.8,.3,1)' });
    animation.onfinish = animation.oncancel = () => spark.remove();
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => { if (motion.matches) animation.cancel(); };
    motion.addEventListener('change', stop);
    animation.finished.catch(() => {}).finally(() => motion.removeEventListener('change', stop));
  }
}
