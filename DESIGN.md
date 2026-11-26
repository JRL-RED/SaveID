# DESIGN.md · SaveID

> If this file and the code disagree, the code wins until the person decides. Note the conflict under Open questions.

## Product
Extensão para Chrome e Firefox (desktop) que faz backup dos favoritos e da lista de extensões, no computador (Downloads/SaveID) ou numa pasta do Google Drive da própria pessoa, a cada hora, dia ou semana.
Telas: onboarding (aba inteira, primeira instalação), configurações (aba inteira) e popup (360 px, o cadeado é o botão de backup).
Tarefa principal: na primeira instalação, escolher onde o backup fica e, num dispositivo novo, restaurar tudo.

## Audience and voice
Pessoas comuns, não técnicas. Tom acolhedor e simples, frases curtas, sem jargão (nada de JSON, OAuth, retenção).
Português do Brasil; datas 25/11/2026, horas 14h00.

## Mood
Words: minimalista, moderno/tecnológico, divertido. Só o essencial na tela.
Never like: mensagem de "tranquilidade" ou "seus dados estão seguros" — a extensão não promete segurança, o backup fica onde a pessoa escolher. Tela cheia de opções.

## Brand
Tema daisyUI `saveid` em `assets/app.css` (definido pela pessoa): escuro; base oklch(13% 0.028 261.692); primária lavanda oklch(78% 0.115 274.713); secundária verde oklch(87% 0.15 154.449); bordas quase retas (radius-box 0, field/selector 0.25rem), borda 1.5px.
Componentes: daisyUI 5. Fonte: a do sistema (assumed).
Mascote: cadeado de pelúcia com óculos escuros (open-bot-avatar, material fluffy; liso sem WebGL2), em entrypoints/shared/art.ts. Também é o ícone da extensão (sem óculos por enquanto).

## References
- Mascotes de ferramentas como OpenBot / GrockBot — take: um mascote próprio com personalidade e ícones no mesmo estilo (traço arredondado, formas simples); avoid: (a definir).

## Constraints
Desktop: abas de 1280 px+ e popup de 360 px. Só tema escuro (assumed — o tema dado é escuro).
Ícones: ilustrações próprias no estilo do mascote. O Google Drive é representado por uma nuvem genérica no estilo do mascote com o texto "Google Drive" — o logo do Google não é usado nem animado (regras de marca do Google).
Movimento: animações vivas — o mascote pode ter idle contínuo; nuvem e computador animam ao serem escolhidos. Com "reduzir movimento" do sistema, as animações param (prefers-reduced-motion).

## Decisions log
- 2026-11-25 — Tema `saveid` como único tema — definido pela pessoa; renomeado de `light` porque é escuro.
- 2026-11-25 — Nuvem genérica no lugar do logo do Drive — as regras de marca do Google proíbem alterar ou animar o logo.
- 2026-11-25 — Sem mensagens de segurança/tranquilidade — o backup fica no Drive ou no computador da pessoa; a extensão não garante segurança.
- 2026-11-25 — Onboarding = um passo por tela (boas-vindas → onde guardar → já tem backup? → frequência → primeiro backup) — a ativação é o primeiro backup feito; caminho mais curto até ele, padrões pré-escolhidos.
- 2026-11-25 — Direção de animação B "Ícones protagonistas" — escolhida pela pessoa entre 3; nuvem e computador animados são o foco, mascote pequeno que olha para a escolha, cartão não escolhido apaga.
- 2026-11-25 — "Ambos" (Drive + computador) só nas configurações — mantém a primeira escolha binária e simples.
- 2026-11-25 — Restauração no onboarding sem modal de confirmação — o botão e o texto "Só adiciono o que falta. Nada é apagado." bastam; o modal continua nas configurações.
- 2026-11-25 — Ícone da extensão = cabeça do mascote (public/icon 16/32/48/128).
- 2026-11-26 — Nuvem e computador da escolha de destino viram avatares open-bot-avatar (silhueta lisa + olhos, lavanda do tema) — a pessoa quer esse nível de minimalismo; definições em entrypoints/shared/art.ts.
- 2026-11-26 — Animação ao escolher: nuvem = estado `working` (aro girando, "enviando"); computador = `done` (comemora com fitas) — cada um com a sua; o não escolhido volta a `idle`. Setas ↑ antigas removidas.
- 2026-11-26 — Robô removido; mascote = cadeado open-bot-avatar — pedido da pessoa. Humores das telas viram estados da biblioteca: trabalhando = `working`, comemoração = `done` + feliz, erro = `blocked`; na escolha de destino ele olha (lookAt) para o cartão.
- 2026-11-26 — Pelúcia (material fluffy) em todos os avatares — pedido da pessoa; um visual só.
- 2026-11-26 — Óculos escuros desenhados no plano do rosto via gancho `paintEye` (patch em patches/open-bot-avatar+0.5.1.patch, versão fixada) — a biblioteca não tem acessórios; os olhos ficam escondidos atrás das lentes. Boca testada e descartada pela pessoa.
- 2026-11-26 — Óculos maiores; quando o cadeado fica feliz (comemoração e ao escolher o destino) os óculos sobem para a testa, inclinados, e aparecem os olhos felizes — pedido da pessoa. Subida no tempo da troca de humor da biblioteca (420 ms).
- 2026-11-26 — Boas-vindas: o cadeado chega feliz (óculos sobem 0,5 s depois de abrir) e pula a cada clique — pedido da pessoa; o clique é só um agrado, sem função, por isso não vira botão de teclado.
- 2026-11-26 — Popup = opção C ("o cadeado é o botão") com a parte de baixo da A — escolha da pessoa entre 3. Balão de fala no topo, cadeado grande clicável, último/próximo backup, contagem de favoritos e extensões, destino com os avatares, botão principal (mesma ação, para teclado) e Configurações.
- 2026-11-26 — Anel só aparece durante o backup: barra lisa (sem pelúcia) que corre até 85% e fecha quando o backup termina (mín. 1,5 s); o cadeado ergue os óculos e segue a ponta com os olhos; no fim o anel vira fogos e ele pula duas vezes — pedido da pessoa.
- 2026-11-26 — Cada backup bem-sucedido guarda quantos favoritos e extensões salvou (Status.lastCounts) — prova de valor no popup (revenue-centric-design: a promessa é do tamanho da prova).
- 2026-11-26 — Aviso "atrasado" quando passa o dobro da frequência sem backup; Drive desconectado troca a ação principal por "Conectar de novo".
- 2026-11-26 — Balão de fala (.bubble) e efeitos ficam em entrypoints/shared/art.css. Classes de página não podem usar nomes de componentes do daisyUI (.hero, .loading, …): eles trazem estilo próprio e quebraram o popup.
- 2026-11-26 — Configurações salvam sozinhas a cada mudança ("Salvo" no topo, cadeado feliz) — escolha da pessoa; sem botão Salvar esquecido. A quantidade de backups espera 0,6 s sem digitação e só salva valores válidos.
- 2026-11-26 — Configurações: topo fixo com o cadeado (reage a salvar e restaurar com o mesmo anel e fogos do popup), destino em 3 cartões com os avatares (Drive, Este computador, Os dois), frequência em 3 cartões, quantidade em "Mais opções", restaurar do Drive (lista com datas) ou de arquivo. Escolher Drive sem conexão abre o login antes de salvar; se desistir, volta ao destino anterior.
- 2026-11-26 — Resumo da restauração (onboarding e configurações) em números grandes: "favoritos voltaram", "já estavam aqui", "o navegador recusou" (só se > 0), e extensões com um botão Instalar cada.
- 2026-11-26 — Backup no computador sem o aviso de download no Chrome (downloads.setUiOptions, permissão downloads.ui) — pedido da pessoa. O Firefox não permite esconder: lá o painel de downloads continua aparecendo. O arquivo segue na lista de downloads do navegador, que a limpeza dos backups antigos usa.
- 2026-11-26 — Configurações: escolher Drive/Os dois sem conexão não abre o Google; o cartão primeiro mostra "Verificando…" (confere a conexão; conectado salva direto), depois a descrição some e o botão "Conectar ao Google Drive" sobe no lugar, sem aviso amarelo. Conectado, o cartão mostra "✓ Conectado · Desconectar" no mesmo lugar (sem linha separada embaixo); o destino só é salvo depois que conecta (sair sem conectar mantém o anterior). Ao conectar, tela cheia com a nuvem grande à esquerda pedindo a conta; a janela do Google é movida para a metade direita da janela do navegador — pedido da pessoa. Cancelar fecha a janela do Google.
- 2026-11-26 — Nuvem ao ser escolhida vira coração (encolhe, troca de forma, bate duas vezes) e volta a ser nuvem feliz, em ~2 s — pedido da pessoa; substitui o aro `working`. Com "reduzir movimento" só os olhos ficam felizes.

## Open questions
- O cadeado sugere "segurança", e o Mood diz para não prometer segurança. A pessoa escolheu o cadeado; manter a regra só para textos?
- Ícone da extensão (public/icon) é o cadeado sem óculos — colocar os óculos também?
- Desempenho da pelúcia (WebGL, até 3 avatares na tela de destino) não medido num computador real.
- O que evitar nos mascotes (infantil demais? cores demais?).
- Só tema escuro? (assumed)
- Nome do mascote.
