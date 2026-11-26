// npm run build: menu numerado para escolher o navegador; gera a pasta e o .zip em Output/.
// Sem terminal interativo (CI) ou com argumento (npm run build -- firefox), não pergunta nada.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';

const choices = [
  ['1', 'Chrome', ['chrome'], 'Base Chromium: Google Chrome, Edge, Brave, Opera, Vivaldi, Arc'],
  ['2', 'Firefox', ['firefox'], 'Base Firefox: Mozilla Firefox, LibreWolf, Waterfox, Floorp'],
  ['3', 'Os dois', ['chrome', 'firefox'], 'Gera as duas versões'],
];
const aliases = { chrome: '1', firefox: '2', ambos: '3', both: '3' };

async function ask() {
  const arg = process.argv[2]?.toLowerCase();
  if (arg) return aliases[arg] ?? arg;
  if (!process.stdin.isTTY) return '3';
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log('\nPara qual navegador?\n');
  for (const [key, label, , base] of choices) console.log(`  ${key}) ${label}\n     ${base}\n`);
  try {
    for (;;) {
      const answer = (await rl.question('\nEscolha 1, 2 ou 3: ')).trim();
      if (choices.some(([key]) => key === answer)) return answer;
      console.log('Opção inválida.');
    }
  } finally { rl.close(); }
}

const key = await ask();
const choice = choices.find(([k]) => k === key);
if (!choice) { console.error(`Opção desconhecida: ${process.argv[2]}. Use chrome, firefox ou ambos.`); process.exit(1); }
for (const browser of choice[2]) {
  // wxt zip também faz o build: Output/<navegador>-mv3/ (pasta) e Output/saveid-<versão>-<navegador>.zip
  const run = spawnSync('wxt', ['zip', '-b', browser], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
console.log(`\nPronto: ${choice[1]} em Output/`);
