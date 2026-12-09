# UI — 5 telas

Protótipo navegável (referência visual): https://claude.ai/artifact/594qNz1bptWfFzMmFG1AhX

## Princípios

- Mobile first, largura de referência 390 px; layout fluido até 480 px e centralizado acima disso.
- Tema escuro único no MVP. Alvos de toque ≥ 44 px. Ações principais na metade inferior.
- Teclado numérico nos campos de número (`inputmode="numeric"` para reps, `inputmode="decimal"` para kg).
- Sem diálogos de confirmação para ações reversíveis: toast com "Desfazer" (5 s). Exceção: apagar um exercício inteiro ou esvaziar um dia no Histórico pede confirmação.
- Wake Lock ligado na tela Treino enquanto houver card aberto ou item expandido (quando o navegador suportar).

## Tokens

| Token | Valor | Uso |
| --- | --- | --- |
| `--bg` | `#0E1013` | Fundo |
| `--surface` | `#171A1F` | Cards |
| `--surface-2` | `#23272E` | Item ativo, pílula da aba |
| `--tabbar` | `#14171B` | Barra inferior |
| `--border` | `#262A31` | Bordas de card |
| `--border-input` | `#2C313A` | Campos |
| `--text` | `#F2F3F5` | Texto |
| `--muted` | `#9AA1AC` | Texto secundário (contraste ≥ 4.5:1 sobre `--surface`) |
| `--accent` | `#C8F25A` | Ação principal, aba ativa, RP |
| `--on-accent` | `#0E1013` | Texto sobre `--accent` |
| Fonte | Inter 400/500/600/700 | |
| Raio | 12 px campos, 14–18 px cards | |

Mapear para Vant via `ConfigProvider` (`theme="dark"` + `theme-vars`), ex.: `--van-primary-color: var(--accent)`, `--van-tabbar-background: var(--tabbar)`.

## Navegação

- `App.vue`: `<router-view>` + `van-tabbar` fixo (rotas `/historico`, `/rp`, `/`, `/exportar`, `/perfil`), ordem **Histórico · RP · Treino · Exportar · Perfil**. **Treino é o item central**, elevado (círculo `--accent` de 56 px acima da barra, ícone `--on-accent`). Nada do shell renderiza antes de o guard decidir (splash com o ícone sobre `--bg`). Feedback transitório via `useFlash` (verde sucesso, vermelho `--danger` erro, topo, safe-area). Aba ativa: ícone e rótulo em `--accent` e pílula `--surface-2`.
- `/login` sem tabbar. Guarda de rota: sem sessão → `/login`; com sessão em `/login` → `/`.
- Topo de cada tela: título (H1) e subtítulo; sem menu lateral.

## 1. Login (`/login`)

- Centro: ícone do app (quadrado `--accent` 72 px), nome do app, frase "Registre seus treinos em poucos toques, mesmo sem internet."
- Base: botão do Google renderizado pelo GIS (`google.accounts.id.renderButton`, tema `filled_black`, `size: large`, `width` 100%). Embaixo: link para Política de privacidade.
- Estados: carregando o GIS (skeleton do botão), erro `403 email_not_allowed` ("Sua conta ainda não tem acesso."), erro genérico com tentar de novo.

## 2. Treino (`/`)

- **Cabeçalho:** "Hoje · {dia} {DD} {mês abrev.}" (muted) e H1 com o nome do treino calculado.
- **Máquina de estados da tela:** `idle | card | planner | organize`, exclusivos entre si. Contrato completo: `docs/specs/treino-plano-antecipado.md`.
- **Itens recolhíveis (ADR-12):** cada exercício do dia (planejado ou com séries) é um item acessível (`<button aria-expanded aria-controls>`, alvo ≥ 44 px, foco visível, animação desligada com `prefers-reduced-motion`). Um item expandido por vez; nada expandido ao recarregar (exceto dia com 1 item). Recolhido: categoria, nome e `12×20 · 10×30` ou "Sem séries ainda" (círculo vazio no lugar do check). Expandido: séries registradas (leitura) + linha da próxima série (reps `inputmode="numeric"`, kg `inputmode="decimal"`) + botão **Registrar série N** (54 px, `--accent`). Pré-preenchimento: série 1 do último treino anterior ("Do treino de 03/12"); série N+1 da série N de hoje ("Da série anterior"). Máximo de 10 séries. Item com séries tem lápis para o card de edição. Rascunho da próxima série preservado enquanto a tela estiver aberta.
- **Planejar treino:** botão secundário ("Planejar treino" no estado vazio, "Planejar mais" no rodapé) abre a barra de adição rápida: campo Exercício com até 6 recentes ainda fora do dia, select de categoria (permanece), **Adicionar** (ou Enter) e **Pronto**. Toque numa sugestão adiciona na hora. Erros em flash: nome vazio, duplicado no dia, limite de 20. O título inclui as categorias dos planejados.
- **Repetir o último treino** (`docs/specs/repetir-ultimo-treino.md`):
  - *Estado vazio, com treino anterior:* abaixo do card novo, botão secundário **"Repetir treino de 05/12"** com subtítulo "Treino de peito, ombro e braço · 7 exercícios" (largura total). Logo abaixo, botão de **largura total "Outros treinos"** (só com 2 ou mais treinos distintos por nome), ao lado de "Planejar treino". Sem treino anterior, nenhum dos dois aparece.
  - *Planner aberto:* botão separado **"Trazer do último treino"** **abaixo da barra** do planner (`aria-label` com a origem). Com o planner fechado, o rodapé segue só com "+ Exercício" e "Planejar mais".
  - *Seletor "Outros treinos":* lista inline de até 5 treinos (nome, data, nº de exercícios), foco no primeiro item, `Esc` ou "Fechar" sai. Tocar num item traz aquele treino.
  - *Resultado:* os exercícios entram no plano na ordem da origem e com a categoria atual; o primeiro item expande; flash "7 exercícios adicionados ao plano." com Desfazer (5 s). Variações: "5 exercícios adicionados. 2 já estavam no treino.", "Entraram 3 exercícios. Limite de 20 no treino de hoje; 4 ficaram de fora." e, tudo repetido, flash info "Todos os exercícios desse treino já estão no treino de hoje.". As origens são recarregadas a cada carga da tela.
- **Organizar:** em lista com ao menos um planejado vazio, "Organizar" entra no modo em que itens não expandem e cada planejado vazio mostra ▲ ▼ ✕ (44 px, `aria-label`, ex.: "Mover Supino reto para cima"); itens com séries mostram "Já tem séries" e não se movem. ✕ remove com Desfazer (5 s). "Concluir" sai; sai sozinho sem planejados vazios.
- **Flash:** `FlashMessage` (sucesso `role="status"`, erro `role="alert"`, ação Desfazer) acima da tab bar; substitui o toast de Desfazer. Variantes: `success`, `error`, `info` e **`record`**.
  - **Variante `record` ("Novo RP!")** (`docs/specs/aviso-novo-rp.md`): `role="status"`, borda `--accent`, ícone de troféu, Desfazer por 5 s, substitui o "Série N registrada." / "Exercício salvo". Linha 1: **"Novo RP! · {Categoria} +x,x% no período (90 dias)"**; linha 2 (detalhe): "{exercício} {kg} kg (antes {kg} kg)". Sem comparação na categoria, só **"Novo RP! · {Categoria}"** (sem %). O sinal do % é sempre explícito ("+" ou "−"). Empate, primeira vez e 0 kg não usam esta variante. Com 2 linhas, o alvo do Desfazer segue ≥ 44 px e o flash não cobre o botão Treino elevado; nunca só cor (texto e ícone), sem animação extra com `prefers-reduced-motion`. No OK do card com vários recordes, um flash só, com a melhor série no detalhe.
- **Exercícios salvos:** uma linha por exercício: check verde, categoria em caixa alta `--accent` 11 px, nome 15 px 600, linha das séries `12×20 · 10×30 · 10×30` (muted), botão editar (44 px).
- **Card do exercício atual:**
  - Linha 1: campo **Exercício** (autocomplete com os exercícios do usuário, recentes primeiro) + **select de categoria** à direita (nativo, estilizado; opções na ordem fixa).
  - Linha 2: "Séries" + stepper `−` `N` `+` (1 a 10, padrão 3).
  - Blocos: um por série: número, campo reps (sufixo "reps"), campo kg (sufixo "kg"). Placeholder com o valor do último treino.
  - Regra de cópia: editar a série 1 copia para as séries ainda não editadas.
  - Botão **OK** (largura total, 54 px, `--accent`): salva, fecha o card em linha resumo e mantém a categoria para o próximo.
  - Escolher um exercício existente no autocomplete preenche a categoria dele.
- **"+ Exercício":** botão tracejado que abre um card novo, foco no nome. Some enquanto há card aberto.
- **Status de sync:** chip discreto no topo direito: "Salvo" / "3 pendentes" / "Offline".
- Vazio: só o card aberto, título "Treino de hoje", e abaixo os botões do estado vazio ("Repetir treino de …" e "Outros treinos" quando há treino anterior; "Planejar treino" com "Prefere montar a lista antes de começar?"). Rodapé com itens: **+ Exercício** (card completo) e **Planejar mais**. Carregando: skeleton de 2 linhas.

## 3. Histórico (`/historico`)

- Chips: 7 dias (padrão) · 30 dias · Tudo (`PeriodChips`, configurável por `options`; o Desempenho usa 30 · 90 · Tudo).
- Lista de cards por dia (mais recente primeiro): título = nome do treino; subtítulo "Seg, 07 dez · 7 exercícios · 20 séries"; chevron.
- A lista começa com até 24 dias. **Carregar mais treinos** abre a próxima página quando há dias anteriores no período.
- Expandido: um item por exercício com nome, linha de séries e **lápis** (44 px, `aria-label="Editar séries de Supino reto"`).
- Um aparelho novo mostra "Sincronizando seus treinos…" enquanto o primeiro pull está em andamento e o período está vazio. Depois, o estado sem resultados mostra "Nenhum treino nesse período."
- Dados: Dexie (funciona offline).
- **Editor de séries (ADR-16, `docs/specs/editar-historico.md`):** o lápis troca a linha de séries do exercício por um `<fieldset>` com `<legend>` do exercício. Uma linha por série: número, reps (`inputmode="numeric"`), kg (`inputmode="decimal"`) e ✕ (`aria-label="Remover série 2"`). Abaixo: "Apagar exercício deste dia", **Cancelar** e **Salvar** (desabilitado sem alteração).
  - **Um exercício em edição por vez, por card de dia**; abrir outro com alterações pendentes pergunta antes de descartar.
  - A série que detém o RP do exercício (histórico inteiro; em empate, a mais antiga do slot) mostra troféu e o texto **"RP atual"**.
  - Série com ✕ fica riscada com "Desfazer" local; nada é gravado até Salvar. Erro inline por campo ("Informe as repetições (1 a 999)." / "Informe a carga em kg (0 a 999,99).") com foco no campo.
  - Depois de salvar: flash "Séries de Supino reto atualizadas." ou "Série removida.", com Desfazer (5 s) que restaura só as linhas reescritas.
  - **Confirmação** (`Dialog` do Vant, `role="dialog"`, foco inicial em "Cancelar"): ao remover todas as séries do exercício, "Apagar Supino reto de 07/12? As 3 séries serão removidas."; se o dia ficar vazio, acrescenta "O treino de 07/12 deixará de aparecer no Histórico." Botões "Cancelar" e "Apagar" (perigo). Flash seguinte: "Supino reto removido de 07/12." ou "Treino de 07/12 removido do histórico.", com Desfazer.
  - Estados: leitura, editando, erro de campo, confirmando, salvando (botões desabilitados) e falha ("Não foi possível salvar. Tente de novo."; o editor continua aberto). Ao fechar, o foco volta ao lápis. Ao focar um campo, `scrollIntoView` para o teclado não cobrir o Salvar.

## 4. RP (`/rp`)

- H1 "Recordes pessoais", subtítulo "Maior carga de cada exercício".
- **Seção Desempenho (ADR-17, `docs/specs/desempenho-categorias.md`)**, **acima** dos cartões de categoria:
  - H2 "Desempenho", subtítulo "Progressão de força por categoria" e o link/botão **"Como é calculado"** (`aria-expanded`), que abre o texto explicativo curto.
  - Chips de período: **30 dias · 90 dias (padrão) · Tudo** (a escolha não persiste entre visitas; trocar o período reconsulta os dados).
  - Lista `<ol aria-label="Progressão por categoria">` na ordem do ranking. Cada linha: posição em texto ("1º"), categoria, barra, progressão com sinal e vírgula ("Pernas +4,9%") e "N exercícios". A barra é CSS puro, `aria-hidden`: comprimento proporcional à maior progressão positiva (mínimo de 4% da largura para positivas); progressão ≤ 0 mostra a trilha vazia e o texto (seta para baixo no negativo, nunca só cor). Categoria sem dado: trilha vazia, "Sem dados no período", no fim.
  - **"Ver em tabela"** (`aria-expanded`): `<table>` com `<caption>` e `<th scope>`: Categoria, Progressão, Exercícios considerados (e sem comparação), Maior contribuição.
  - Estados: carregando (skeleton de 5 barras); sem dado no período ("Sem dados em 90 dias. Treine um exercício em dois dias diferentes para ver a progressão." com **Ver tudo** se houver dados em Tudo); sem nenhuma série ("Registre treinos para ver seu desempenho.").
  - Atualiza sozinha (`liveQuery`) ao registrar, editar ou sincronizar. Contraste do texto ≥ 4,5:1 e das barras ≥ 3:1; chips ≥ 44 px; sem animação com `prefers-reduced-motion`.
- Um card por categoria na ordem fixa: título da categoria em caixa alta `--accent` + contagem ("3 exercícios").
- Linhas: nome (15 px 600) e data (12 px muted) à esquerda; carga grande (18 px 700) + "kg" e "× N reps" à direita. Ordem: carga decrescente.
- Categoria sem dados: "Nenhum registro ainda".

## 5. Exportar (`/exportar`)

- Controle segmentado: Hoje · 3 dias · 7 dias.
- Linha: período ("07/12/2026 · 1 treino") e nome do arquivo com ícone.
- Prévia: `<pre>` monoespaçado 11 px, rolável, com o `.md` exato (`docs/EXPORT.md`).
- Botões: **Compartilhar** (principal; `navigator.share({ files: [new File([md], nome, { type: 'text/markdown' })] })`; se `canShare` falhar, compartilha como `text`), **Copiar** (vira "Copiado" por 2 s), **Baixar .md**.
- Gerado localmente a partir do Dexie.

## Acessibilidade

- Botões de ícone com `aria-label`. Campos com `<label>`. Ordem de foco natural.
- Contraste mínimo 4.5:1 para texto. Estados de foco visíveis (`outline: 2px solid var(--accent)`).
- Respeitar `prefers-reduced-motion`.

## 6. Perfil (`/perfil`)

- Cartão com avatar (foto do Google ou iniciais), nome e e-mail; cartão de sincronização (pendentes / última sincronização).
- **Instalar app**: só aparece quando o app não está instalado (fora de `display-mode: standalone`). Com `beforeinstallprompt` (capturado em `main.ts` por `usePwaInstall`) mostra o botão "Instalar app"; no iOS Safari mostra "Toque em Compartilhar e depois em Adicionar à Tela de Início."
- Botões **Sair** e **Apagar conta** (vermelho, com confirmação). Rodapé: links para `/privacidade` e `/termos`.
- O ícone do app é o halter (`web/public/icon.svg`; PNGs maskable com margem de segurança).
