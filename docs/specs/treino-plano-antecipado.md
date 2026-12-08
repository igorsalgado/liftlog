# Contrato de action: plano antecipado do treino

Versão 1.0 · 2026-12-08 · Autor: Product Owner · Destino: dev-frontend (e dev-backend só para revisar que não há mudança de API)
Tela: Treino (`/`) · Tarefas propostas: B-26 a B-34 (seção 6) · ADR necessária: ADR-12 (seção 5)

> **Status: aprovado em 2026-12-08** com as respostas padrão de Q1 a Q7 (D1 a D9 valem como estão). Q4: mantém o pré-preenchimento proposto. Q7: fica como evolução futura, fora desta entrega.

## 0. Pedido do usuário e leitura validada contra o código

Pedido literal: "Opção de adicionar outro título já no início com dropdown dos blocos de rep e peso — na ideia pensando no cenário do usuário querer colocar todos os títulos antes de começar o treino e depois só ir adicionando os dados de cada série."

**Leitura confirmada, com duas correções.**

- "Título" = um exercício do treino do dia (a linha que hoje mostra categoria + nome). Confirmado.
- "Dropdown dos blocos de rep e peso" = item recolhível (accordion) que, aberto, mostra as séries (bloco reps + kg de cada série). Confirmado. Premissa: não é um `<select>`; é um item expansível.
- Correção 1: hoje não existe "exercício sem séries". Um exercício só aparece no dia se tiver séries gravadas. O "slot" do dia é derivado de `sets` (`listDay` -> `buildDay` descarta quem não tem séries ativas).
- Correção 2: hoje não dá para "ir adicionando uma série de cada vez". O card é um formulário de todas as séries de uma vez: o OK grava as linhas preenchidas e fecha o card; linhas vazias são descartadas. Para somar a série 4 depois, é preciso tocar em editar e reabrir o card inteiro. O cenário do usuário (anotar série a série entre as séries) exige um registro incremental, e isso é metade do trabalho desta entrega.

### Como a tela Treino funciona hoje (código lido)

- `web/src/views/TreinoView.vue` mantém `day` (de `listDay(workoutId)`), no máximo um `card` aberto (novo ou edição), `title` calculado ao vivo (inclui o card aberto assim que tem nome), chip de sync e `UndoToast` (5 s, só sucesso + Desfazer).
- Sem exercícios salvos, abre sozinho um card novo. Com exercícios e sem card, mostra o botão tracejado "+ Exercício". Wake Lock só enquanto há card aberto.
- `ExerciseCard.vue`: nome com autocomplete (recentes primeiro, 6 sugestões), select de categoria, stepper 1 a 10 séries, uma linha reps/kg por série, regra de cópia da série 1, placeholders vindos de `lastSets(exerciseId, today)`, OK com 54 px. Valida "Informe o exercício." e "Preencha reps e kg de pelo menos uma série." inline.
- `saveExercise` (`repositories.ts`): numa transação grava `exercises` (se mudou), `workouts` (se não existe) e o conjunto de séries do slot `[workoutId+exerciseOrder]`, apagando logicamente as que sumiram, e enfileira tudo na outbox. `removeExerciseFromDay` apaga o slot. `exerciseOrder` do novo exercício = maior ordem salva + 1.
- `SavedExerciseRow.vue`: linha com check, categoria, nome, `12×20 · 10×30` e lápis (abre o card em modo edição).
- Título (`workoutTitle`), RP (`records()`), histórico e export são todos calculados a partir de `sets`. Isso é o que torna segura a decisão da seção 3.
- Não existe componente de flash sucesso/erro: há `UndoToast` (só sucesso com Desfazer) e `showToast` do Vant em `PageHeader.vue`. A tab bar atual é a `van-tabbar` comum (4 itens iguais); a tab bar nova com Treino central e elevado ainda não está no código.

## 1. Problema, cenário e objetivo

**Problema.** Quem treina com um plano em mente (ou com a ficha do personal) precisa, hoje, criar cada exercício no momento em que o faz: digitar nome, escolher categoria e preencher um card inteiro. Entre uma série e outra, com a mão suada e o celular na bancada, o custo de "abrir card novo + digitar" é alto, e não dá para registrar a série 1 agora e a série 2 daqui a 2 minutos sem reabrir o formulário de edição.

**Cenário.** Antes de começar (no vestiário ou no caminho), o usuário digita ou toca nos exercícios do dia: Supino reto, Crucifixo, Desenvolvimento, Rosca direta. Depois, na academia, abre um exercício, vê as séries, registra cada série com 1 toque (valores já preenchidos) e passa para o próximo.

**Objetivo.** Separar "decidir o que vou fazer" de "registrar o que fiz", mantendo o registro rápido, offline e sem mexer em API, banco do servidor ou formato de export.

**Hipótese.** Se o plano vira itens recolhíveis e o registro passa a ser série a série com pré-preenchimento, o custo por série cai para 1 toque e o usuário deixa de abandonar o registro durante o treino.

**Métricas de sucesso (verificáveis em teste e em uso real; o produto não tem telemetria, então não há métrica de adoção automática).**

| # | Métrica | Meta |
| --- | --- | --- |
| M1 | Toques para registrar uma série seguinte, com o item já aberto e valores pré-preenchidos | 1 (Registrar série) |
| M2 | Toques para registrar a 1ª série de um exercício planejado que já foi feito antes | 2 (expandir + Registrar série) |
| M3 | Toques para planejar um exercício que o usuário já fez antes | 1 (tocar na sugestão); exercício novo: digitar + 1 toque (Adicionar) |
| M4 | Planejar 5 exercícios conhecidos | ≤ 6 toques (5 sugestões + Pronto) |
| M5 | Não regressão: fluxo atual de B-17 ("3 séries repetindo o último treino em ≤ 4 toques") | continua passando sem mudança |
| M6 | Qualitativa (dono, 2 semanas de uso): um treino inteiro registrado sem precisar abrir o card de edição para somar séries | sim |

## 2. User stories e critérios de aceite

Convenções: "item" = linha de exercício do dia (planejado, com séries, ou os dois). "Planejado vazio" = exercício no plano sem nenhuma série ativa.

### US-1 Adicionar vários exercícios antes de começar

Como usuário que sabe o treino do dia, quero montar a lista de exercícios de uma vez, para só registrar séries depois.

- Dado que estou na tela Treino, quando toco em "Planejar treino", então aparece a barra de adição rápida (campo Exercício com autocomplete, select de categoria, botão Adicionar) com foco no nome, e o card completo e o botão "+ Exercício" ficam ocultos.
- Dado a barra aberta e o campo vazio e focado, então vejo até 6 exercícios recentes que ainda não estão no dia; quando toco em um, então ele entra no plano na hora, com a categoria dele, o campo continua vazio e focado e a barra continua aberta (M3).
- Dado que digito um nome novo (ex.: "Remada curvada") e escolho a categoria, quando toco em Adicionar ou no Enter do teclado, então o item entra no plano e o campo limpa e mantém o foco. A categoria escolhida permanece para o próximo.
- Dado que o nome (comparado com `normalize`) já está no plano ou já tem séries hoje, quando tento adicionar, então nada entra e aparece o flash de erro "Supino reto já está no treino de hoje.".
- Dado nome vazio ou só espaços, quando toco em Adicionar, então flash de erro "Informe o nome do exercício." e nada entra.
- Dado 20 exercícios no dia (planejados + com séries), quando tento adicionar mais um, então flash de erro "Limite de 20 exercícios no treino de hoje.".
- Quando toco em "Pronto", então a barra fecha, o primeiro item do plano expande e o foco vai para o campo reps da próxima série dele (sem abrir o teclado se for impossível sem gesto; basta rolar até ele).
- Cada exercício adicionado aparece como item recolhível na ordem de adição, com categoria em caixa alta, nome, texto "Sem séries ainda" e círculo vazio no lugar do check.
- O cabeçalho da tela mostra o nome do treino calculado incluindo as categorias dos itens planejados (ver decisão D3).

### US-2 Reordenar e remover um exercício ainda vazio

Como usuário, quero ajustar o plano antes de começar sem perder tempo.

- Dado ao menos um planejado vazio, quando toco em "Organizar" (cabeçalho da lista), então a lista entra em modo organizar: itens não expandem, e cada planejado vazio mostra botões ▲ (mover para cima), ▼ (mover para baixo) e ✕ (remover), todos com 44 px e `aria-label` ("Mover Supino reto para cima"). Itens com séries aparecem sem botões e com o texto "Já tem séries".
- Quando toco em ▲ em um planejado vazio, então ele troca de posição com o planejado vazio imediatamente acima dele (itens com séries nunca mudam de lugar, então ele pode "pular" por cima deles). ▲ no primeiro planejado e ▼ no último ficam desabilitados.
- O título do treino no cabeçalho reflete a nova ordem (a ordem das categorias vem de `exerciseOrder`).
- Quando toco em ✕, então o item some, e aparece o flash de sucesso "Supino reto removido do plano." com Desfazer por 5 s; Desfazer devolve o item na mesma posição.
- Dado um item com séries registradas, então não há ✕ no modo organizar; remover exige o fluxo atual (lápis, "Remover exercício"), que continua com Desfazer.
- Quando toco em "Concluir", então volto ao modo normal. Se não restar nenhum planejado vazio, o modo sai sozinho.

### US-3 Expandir e recolher

- Dado a lista de itens, quando toco no cabeçalho de um item, então ele expande mostrando as séries e a linha da próxima série; o chevron gira e `aria-expanded="true"`.
- Apenas um item fica expandido por vez: expandir outro recolhe o atual (decisão D5). Tocar de novo no cabeçalho aberto recolhe.
- Valores digitados e ainda não registrados na linha da próxima série sobrevivem a recolher e reabrir na mesma sessão da tela (ficam em memória da view); somem ao registrar, trocar de dia ou sair da tela.
- Ao recarregar a tela nenhum item vem expandido (decisão D5). Exceção: se o dia tem exatamente 1 item, ele vem expandido.
- Cabeçalho recolhido mostra: categoria, nome e, se há séries, `12×20 · 10×30`; se não há, "Sem séries ainda". Alvo de toque ≥ 44 px; foco visível; `<button>` com `aria-controls` para a região do corpo; animação desligada com `prefers-reduced-motion`.
- O Wake Lock fica ligado enquanto houver item expandido ou card aberto.

### US-4 Registrar uma série dentro do item

Como usuário na academia, quero anotar a série que acabei de fazer com um toque.

- Dado um item expandido com N séries registradas (N < 10), então o corpo mostra as N séries (número, reps, kg, só leitura) e uma linha editável para a série N+1 com campos reps (`inputmode="numeric"`) e kg (`inputmode="decimal"`) e o botão "Registrar série N+1" (largura total, 54 px, `--accent`).
- Pré-preenchimento (valores reais nos campos, editáveis, selecionados no foco), na ordem:
  1. série 1 do exercício: a série 1 do último treino anterior a hoje que tem o exercício (`lastSets(exerciseId, today)`); legenda muted "Do treino de 03/12".
  2. série N+1 com N ≥ 1: reps e kg da série N registrada hoje; legenda "Da série anterior".
  3. sem histórico: campos vazios, sem legenda.
- Dado reps e kg válidos, quando toco em Registrar série, então a série é gravada (seção 3, A5), a linha de séries ganha a nova, a linha editável passa a ser N+2 já pré-preenchida com os valores recém-registrados, o item continua expandido, a rolagem mantém a nova linha visível e aparece o flash de sucesso "Série 2 registrada." com Desfazer por 5 s (M1, M2).
- Dado reps inválido (vazio, 0, não inteiro, > 999), então flash de erro "Informe as repetições (1 a 999)." e o foco vai para reps; nada é gravado.
- Dado kg inválido (vazio, negativo, mais de 2 casas, > 999,99), então flash de erro "Informe a carga em kg (0 a 999,99)." e o foco vai para kg. `0` é válido (peso corporal). Aceita vírgula ou ponto.
- Dado 10 séries registradas, então a linha editável é substituída por "Máximo de 10 séries neste exercício." (mesmo teto do stepper atual).
- Dado o item planejado vazio, quando registro a primeira série, então ele passa a ser um item "com séries": círculo vira check verde, o texto do cabeçalho vira a linha de séries, o nome do treino do histórico/export passa a incluir sua categoria (por vir de `sets`).
- Desfazer da primeira série devolve o item ao estado "planejado vazio", na mesma posição (seção 3, A6).
- Um item com séries tem o lápis do cabeçalho que abre o card de edição atual (corrigir valores, mudar número de séries, remover). Enquanto o card de edição estiver aberto, os itens ficam recolhidos e inativos.

### US-5 Estado vazio

- Dado dia sem itens (nem planejados nem com séries), então a tela mostra o cabeçalho "Treino de hoje", o card novo aberto exatamente como hoje (M5, sem regressão) e, abaixo dele, o botão secundário "Planejar treino" com o texto de apoio "Prefere montar a lista antes de começar?".
- Quando toco em "Planejar treino" no estado vazio, então o card novo fecha e a barra de adição rápida abre (US-1). Se a barra for fechada com "Pronto" sem adicionar nada, volta ao estado vazio.
- Dado só planejados vazios (nenhuma série ainda), então a tela mostra a lista de itens, a barra de adição fechada e o rodapé com "+ Exercício" e "Planejar mais" (lado a lado).
- Dado itens e sem card nem barra abertos, então o rodapé mostra "+ Exercício" (card completo atual, registrar agora) e "Planejar mais" (barra de adição rápida).

### US-6 Exercício planejado sem séries no fim do treino (decisão D1)

- Planejados vazios não entram em Histórico, RP, export `.md` (1, 3 e 7 dias), nem no nome do treino persistido/exportado, nem em contagens ("N exercícios", "Categorias", "treinos"). Eles só existem na tela Treino do próprio dia.
- Um dia com apenas planejados vazios não cria treino (`workouts`) nem linhas no servidor: o treino é criado implicitamente na primeira série registrada (CONTRACT §3).
- Ao abrir a tela em outra data, os planejados vazios de dias anteriores são descartados (A9) e não aparecem em lugar nenhum.
- Justificativa: o export é feito para análise no Claude e o RP/histórico dependem de séries; um exercício sem série é ambíguo (não fez? esqueceu de anotar? trocou?) e levá-lo ao export distorceria a análise. Além disso, como o plano é local (D2), incluí-lo no export quebraria a paridade byte a byte com `GET /export` e com `shared/fixtures/`. Ver pergunta Q2 para o caso "quero ver o que não fiz".

### US-7 Offline e sync

- Em modo avião, planejar, reordenar, remover, expandir e registrar séries funcionam com o mesmo comportamento (tudo é Dexie; nada espera rede).
- Dado que registro uma série offline, então o chip de sync mostra "N pendentes" (a série, mais exercício e treino se foram criados agora), e ao voltar a rede o `sync()` envia tudo como hoje; reenviar é idempotente.
- Planejar, reordenar e remover planejado não geram pendência na outbox e não mudam o contador do chip (o plano não sincroniza, D2).
- Fechar e reabrir o app (inclusive offline) preserva plano, ordem e séries registradas.
- Logout e "apagar conta" limpam o plano junto com as demais tabelas (já feito por `db.tables.map(t => t.clear())` em `stores/auth.ts`; manter um teste).
- Outro aparelho não vê o plano; vê as séries registradas depois do sync (limitação aceita, ADR-12).

## 3. Actions e contratos de dados

### 3.1 Representação: dá para usar o modelo atual?

Não para "planejado sem séries". O modelo atual só tem exercício em `exercises` (catálogo, sem vínculo com o dia) e a presença no dia vem de `sets`. Alternativas avaliadas:

| Opção | Descrição | Veredito |
| --- | --- | --- |
| A | Tabela local `plan` no Dexie (versão 2), fora da outbox e do servidor | **Escolhida** |
| B | Série "placeholder" com `reps = 0` | Rejeitada: viola `CHECK reps 1..999` no servidor (sync rejeitaria), polui RP, export e contagens |
| C | Nova entidade sincronizada (`workout_exercises`) com migration, rota/sync, mappers, isolamento e fixtures | Rejeitada para esta entrega (tamanho G, risco alto no sync); fica como evolução se o usuário quiser o plano em vários aparelhos (Q1) |
| D | Só criar a linha em `exercises` ao planejar | Rejeitada: não guarda ordem nem dia, e poluiria o autocomplete com erros de digitação |

**Consequência de A: nenhuma mudança em API, migration, schemas, `test_isolation.py` nem backend.** Mudanças só no front e nos docs.

### 3.2 Contrato de dados (Dexie versão 2)

Nova tabela, sem upgrade de dados (as tabelas existentes não mudam; `SCHEMA_V1` fica intacto e entra `SCHEMA_V2`):

```
plan: 'id, date, [date+exerciseOrder]'
```

`PlanRecord` (em `web/src/db/types.ts`; não é `Syncable`, não tem `deletedAt`):

| Campo | Tipo | Regra |
| --- | --- | --- |
| `id` | string | `${date}:${nameNorm}`; chave natural, impede duplicata no dia |
| `date` | `LocalDate` | data local do treino |
| `name` | string | como digitado, trim e espaços colapsados, até 80 caracteres |
| `nameNorm` | string | `normalize(name)` |
| `category` | `Category` | uma das 5 categorias |
| `exerciseOrder` | number | posição no dia, mesma sequência dos slots de `sets` |
| `createdAt` | `Timestamp` | UTC ISO com ms |

Regras e respeito às invariantes:

- **IDs determinísticos (AGENTS regra 3).** O plano não guarda `exerciseId` nem `workoutId`. No registro da 1ª série eles são calculados na hora: `exerciseId(userId, name)` (UUIDv5) e `workoutId(userId, date)` (UUIDv5), exatamente como `onSave` faz. Isso evita IDs presos ao `userId` fallback `'local'` caso o plano seja criado antes do id real ser salvo. Série continua UUIDv4 via `newSetId()`. O servidor nunca troca ID e nada novo chega nele além do que já chega hoje.
- **Sequência de `exerciseOrder`.** `nextOrder()` passa a ser `max(ordens de sets ativos, ordens de plan do dia) + 1`. A linha do plano reserva o slot; ao registrar a 1ª série, `sets.exerciseOrder` recebe a mesma ordem. Lacunas são aceitáveis (o servidor aceita 0 a 9999 e tudo é ordenado, nunca indexado).
- **Nome do treino (CONTRACT §3).** `workoutTitle` e `workout_title.py` não mudam. Na tela Treino o título é calculado sobre `[itens com séries ∪ planejados ∪ card aberto]` ordenados por `exerciseOrder` (mesma ideia do preview do card aberto, que já existe). Persistido, histórico e export continuam vindo só de `sets`.
- **RP.** `records()` lê só `sets`. Sem mudança. Primeira série registrada de um exercício novo conta como RP como hoje.
- **Colisão item planejado x item com séries.** O nome normalizado é a chave: se `nameNorm` já existe no dia (em `plan` ou em algum slot de `sets`), a adição é recusada (A1). Isso restringe o fluxo novo; o card completo atual continua podendo repetir um exercício em dois slots (comportamento existente, não alterado).
- **Compatibilidade de abas/versões.** Dexie sobe de v1 para v2 sozinho. Tratar `db.on('versionchange')` fechando o banco e recarregando, para não travar o upgrade quando uma aba antiga ainda estiver aberta (o app tem prompt de atualização do PWA).

### 3.3 Actions

Notação: Gatilho · Entrada · Dexie · Outbox · UI · Erros. Mensagens em pt-BR via o novo `FlashMessage` (seção 3.4). "Persistência falhou" = qualquer exceção do Dexie; mensagem única "Não foi possível salvar. Tente de novo." (erro), valores digitados são mantidos.

**A1 `planExercise`** (novo, `repositories.ts`)
- Gatilho: toque numa sugestão, botão Adicionar ou Enter na barra de adição.
- Entrada: `{ name, category, date }`.
- Validação (nesta ordem): nome vazio; duplicado no dia (`plan` por `id` e `sets` ativos do dia por `nameNorm` via exercício); total do dia ≥ 20.
- Dexie: `plan.add({ id: `${date}:${nameNorm}`, date, name, nameNorm, category, exerciseOrder: nextOrder, createdAt })` em transação que relê a ordem. Não toca `exercises`, `workouts`, `sets`.
- Outbox: nenhum efeito.
- UI: item novo no fim da lista, recolhido; campo limpo e focado; flash sucesso "Supino reto adicionado." por 2,5 s (substitui o anterior); região `aria-live="polite"` anuncia "N exercícios no treino".
- Erros: "Informe o nome do exercício." · "{Nome} já está no treino de hoje." · "Limite de 20 exercícios no treino de hoje." · persistência falhou.

**A2 `movePlanned`** (novo)
- Gatilho: ▲ ou ▼ no modo organizar.
- Entrada: `{ date, nameNorm, direction: 'up' | 'down' }`.
- Dexie: em transação, acha o planejado vazio vizinho na direção (só linhas de `plan`; ignora slots de `sets`) e troca os `exerciseOrder` das duas linhas. Se não há vizinho, não faz nada.
- Outbox: nenhum.
- UI: lista reordena na hora, foco permanece no botão movido; anúncio `aria-live` "Supino reto na posição 2".
- Erros: "Não foi possível reordenar. Tente de novo."

**A3 `removePlanned`** (novo)
- Gatilho: ✕ no modo organizar.
- Entrada: `{ date, nameNorm }`.
- Dexie: `plan.delete(id)`; guarda o `PlanRecord` completo para o Desfazer.
- Outbox: nenhum.
- UI: item some; flash sucesso "Supino reto removido do plano." com Desfazer (5 s). Desfazer = `plan.put(registroOriginal)` (mesma ordem, mesma posição); se nesse meio tempo o nome ganhou séries, ignora o desfazer.
- Erros: "Não foi possível remover. Tente de novo."

**A4 `toggleExpanded`** (só estado de UI)
- Gatilho: toque no cabeçalho do item.
- Efeito: `expandedKey` (único) na view; rascunhos da linha da próxima série em `Map<exerciseKey, {reps, kg}>` na view. Nada em Dexie, nada na outbox. Sem erro possível.

**A5 `registerSet`** (novo; generaliza o miolo de `saveExercise` para 1 série)
- Gatilho: botão "Registrar série N" (também Enter no campo kg).
- Entrada: `{ date, item: { exerciseOrder, name, category }, reps: string, kg: string }`.
- Validação: `parseReps` (1 a 999) e `parseWeight` (0 a 999,99, 2 casas; ver B-29, hoje o regex aceita até 9999), total de séries do slot < 10.
- Dexie, uma transação em `exercises, workouts, sets, outbox, plan`:
  1. `exerciseId = exerciseId(userId, name)`; upsert em `exercises` (se não existe, está apagado ou mudou nome/categoria) e enfileira `exercises`.
  2. `workoutId = workoutId(userId, date)`; upsert em `workouts` se não existe ou está apagado e enfileira `workouts` (é aqui que o treino nasce, CONTRACT §3).
  3. `setNumber = (maior setNumber ativo do slot [workoutId+exerciseOrder]) + 1`; `sets.put({ id: newSetId(), workoutId, exerciseId, exerciseOrder, setNumber, reps, weightKg, updatedAt: now, deletedAt: null })`; enfileira `sets`.
  4. Se for a 1ª série do slot e existe linha em `plan` com a mesma chave, `plan.delete(id)` (o slot passa a ser definido por `sets`).
- Outbox: `sets` sempre; `exercises` e `workouts` só quando criados/alterados; tudo na mesma transação (SYNC.md, "Escrita local").
- Depois da transação: `sync()` se `navigator.onLine`.
- UI: ver US-4. Flash sucesso "Série N registrada." com Desfazer (5 s).
- Erros: "Informe as repetições (1 a 999)." · "Informe a carga em kg (0 a 999,99)." · "Limite de 10 séries neste exercício." · persistência falhou.

**A6 `undoRegisterSet`** (novo)
- Gatilho: Desfazer no flash de A5.
- Entrada: `{ setId, restorePlan?: PlanRecord }` (`restorePlan` presente quando a série desfeita era a 1ª do slot e vinha do plano).
- Dexie: em transação, `deleteSets([setId])` (apaga logicamente, enfileira) e, se `restorePlan`, `plan.put(restorePlan)`. O treino e o exercício já criados ficam (inofensivo: `buildDay` ignora treino sem séries ativas, e é o mesmo efeito que `removeExerciseFromDay` tem hoje).
- UI: série some; se voltou ao estado vazio, o item volta a "Sem séries ainda" e permanece onde estava e expandido; recalcula a legenda da próxima série.
- Erros: "Não foi possível desfazer. Tente de novo."

**A7 `openPlanner` / `closePlanner`** (UI): alterna o modo da tela entre `idle | card | planner | organize` (exclusivos). Abrir o card ou o planner fecha o outro e recolhe os itens. Sem Dexie.

**A8 Editar/remover item com séries:** inalterado (lápis -> `ExerciseCard` em modo edição -> `saveExercise`/`removeExerciseFromDay`). Única mudança: o lápis aparece também em itens que viraram "com séries" por A5, e o Desfazer do card passa a usar o novo flash.

**A9 `purgeStalePlan`** (novo, na abertura da tela)
- Gatilho: `onMounted`, antes de carregar.
- Efeito: `plan.where('date').below(today).delete()`. Sem outbox, sem UI, falha silenciosa (try/catch, log).

**Leitura:** `listPlan(date)` devolve `PlanRecord[]` ordenado por `exerciseOrder`; a view mescla com `DayView.exercises` por `exerciseOrder` numa lista única `DayItem = { exerciseOrder, name, category, sets[], planned: boolean }`. Usar `liveQuery` para a lista (o plano muda por A1 a A6), como já é feito com `pendingCount`.

### 3.4 Componente de flash (novo)

`web/src/components/FlashMessage.vue` + composable `useFlash()` (nome sugerido; fica a critério do dev se mantiver o contrato):

- Variantes `success` e `error`; ação opcional (`Desfazer`).
- Uma mensagem por vez (a nova substitui a anterior). Sucesso: 5 s com ação, 2,5 s sem ação. Erro: 6 s ou até fechar, com botão "Fechar" (44 px).
- Acessibilidade: sucesso com `role="status"` (`aria-live="polite"`); erro com `role="alert"`. Contraste ≥ 4.5:1. Respeita `prefers-reduced-motion`.
- Posição: acima da tab bar, `bottom: calc(var(--tabbar-height) + var(--tabbar-lift, 0px) + env(safe-area-inset-bottom) + 12px)`.
- Substitui `UndoToast.vue` (migrar o uso atual; não deixar dois componentes). Os erros inline do `ExerciseCard` ("Informe o exercício.", "Preencha reps e kg de pelo menos uma série.") permanecem inline; só as actions novas usam o flash de erro.

### 3.5 Impacto em export, RP e fixtures

- `docs/EXPORT.md`: nenhuma mudança de formato. Acrescentar uma linha em "Entrada": "Exercícios planejados sem séries (plano local da tela Treino) não existem para o export."
- `shared/fixtures/`: sem fixture nova e sem alteração (o plano não existe no servidor, então não há paridade front/back a testar). Em vez disso, teste só no front (B-34): com linhas em `plan` para hoje, `export/markdown.ts`, `history()`, `records()` e o título persistido devolvem exatamente o mesmo resultado de antes (comparar com as fixtures existentes carregadas no Dexie + plano extra).
- `docs/CONTRACT.md` §3: acrescentar a regra "Plano do dia: exercícios adicionados antes de terem séries; vivem só no aparelho, não entram em nome persistido, histórico, RP nem export".
- `docs/DATA_MODEL.md`: seção Dexie v2 com a tabela `plan`. `docs/SYNC.md`: nota "A tabela `plan` não passa pela outbox". `docs/UI_SPEC.md`: atualizar a seção 2 (Treino) conforme a seção 4 deste documento. Backend: nada a fazer; sem rota nova, então sem teste novo em `test_isolation.py`.

## 4. Fluxo e estados da tela

### Máquina de estados

```
idle ──Planejar treino / Planejar mais──▶ planner ──Pronto──▶ idle (1º item expande)
idle ──+ Exercício / lápis──▶ card ──OK / Cancelar──▶ idle
idle ──Organizar──▶ organize ──Concluir──▶ idle
(planner, card e organize são exclusivos entre si; em idle, no máximo 1 item expandido)
```

### Premissa da tab bar nova (Treino central e elevado)

- A tab bar nova ainda não está no código. Premissa de design: o botão central Treino se projeta até ~20 px acima da barra e tem ~64 px de largura; nenhum conteúdo interativo da tela fica sob essa projeção.
- Contrato com a tarefa da tab bar: expor `--tabbar-height` (já existe) e `--tabbar-lift` (altura extra do botão elevado, 0 se não houver). A tela Treino usa `padding-bottom: calc(var(--tabbar-height) + var(--tabbar-lift, 0px) + env(safe-area-inset-bottom) + 24px)` (hoje é `96px` fixo) e o flash posiciona-se acima disso. Botões "Registrar série" e "Planejar" ficam no fluxo da página, nunca `position: fixed`, para não colidir com o botão elevado.
- Quando o teclado numérico estiver aberto, rolar a linha da próxima série para dentro da área visível (`scrollIntoView({ block: 'center' })` no foco; `visualViewport` se necessário).
- Tocar em Treino estando em `/` não faz nada de especial nesta entrega.

### Wireframes (390 px)

1) Estado vazio (card como hoje + atalho para planejar)

```
Hoje · ter 08 dez                      [ Salvo ]
Treino de hoje
┌─────────────────────────────────────────┐
│ Exercício [Ex.: Supino reto   ] [Peito v]│
│ Séries                       [-]  3  [+] │
│  1  [   reps]  [   kg]                   │
│  2  [   reps]  [   kg]                   │
│  3  [   reps]  [   kg]                   │
│ [               OK                     ] │
└─────────────────────────────────────────┘
 Prefere montar a lista antes de começar?
 [          Planejar treino            ]
```

2) Barra de adição rápida (planner), com 2 itens já no plano

```
Hoje · ter 08 dez                      [ Salvo ]
Treino de peito e ombro
┌ Adicionar exercícios ───────────────────┐
│ [Crucifixo                    ] [Peito v]│
│  ┌ Crucifixo máquina            PEITO ┐ │
│  └ Crucifixo inclinado          PEITO ┘ │
│ [ Adicionar ]            [   Pronto   ]  │
└─────────────────────────────────────────┘
 ○ PEITO   Supino reto            Sem séries ainda   v
 ○ OMBRO   Desenvolvimento        Sem séries ainda   v
```

3) Lista com item expandido (dia em andamento)

```
Hoje · ter 08 dez                      [ 2 pendentes ]
Treino de peito, ombro e braço          [Organizar]
 ● PEITO   Supino reto     12×20 · 10×20     ✎  ^
 ┌────────────────────────────────────────────┐
 │  1   12 reps    20 kg                      │
 │  2   10 reps    20 kg                      │
 │  3  [ 10 ] reps [ 20 ] kg                  │
 │      Da série anterior                     │
 │ [          Registrar série 3            ]  │
 └────────────────────────────────────────────┘
 ○ OMBRO   Desenvolvimento        Sem séries ainda   v
 ○ BRAÇO   Rosca direta           Sem séries ainda   v
 [ + Exercício ]      [ Planejar mais ]
                    ( Série 2 registrada.  Desfazer )
 ─────────────── tab bar ───────────────
  Histórico    RP     ( Treino )    Exportar    <- Treino central elevado
```

4) Modo organizar

```
Treino de peito, ombro e braço          [Concluir]
 ● PEITO   Supino reto      Já tem séries
 ○ OMBRO   Desenvolvimento          [▲] [▼] [✕]
 ○ BRAÇO   Rosca direta             [▲] [▼] [✕]
```

### Estados de cada item

| Estado | Ícone | Texto do cabeçalho | Corpo expandido |
| --- | --- | --- | --- |
| Planejado vazio, recolhido | círculo vazio | "Sem séries ainda" | — |
| Planejado vazio, expandido | círculo vazio | idem | só a linha da série 1 (pré-preenchida do último treino, se houver) + Registrar série 1 |
| Com séries, recolhido | check verde | `12×20 · 10×20` + lápis | — |
| Com séries, expandido | check verde | idem | séries registradas + linha da próxima + Registrar |
| 10 séries | check verde | idem | séries + "Máximo de 10 séries neste exercício." |
| Carregando | — | skeleton de 2 linhas (não mostrar "vazio" antes do Dexie responder) | — |

## 5. Decisões de design/produto, fora de escopo, riscos, perguntas e ADR

### Decisões tomadas (premissas registradas; o usuário pode revertê-las)

- **D1** Planejado vazio não entra em export, RP, histórico nem título persistido (US-6).
- **D2** O plano vive só no aparelho (tabela `plan`, fora da outbox). Motivo: zero mudança de servidor/sync, entrega pequena e segura; plano do dia é efêmero.
- **D3** O título na tela Treino inclui as categorias dos planejados (preview, como já ocorre com o card aberto); fica coerente com a ordem escolhida e dá feedback imediato. Pode divergir do título exportado se algo planejado não for feito.
- **D4** O fluxo atual (card completo com OK) permanece como "registrar agora" para não regredir M5. O fluxo novo é adicional. O custo é ter dois caminhos de entrada; considerado aceitável até o usuário dizer se quer convergir (Q3).
- **D5** Accordion de um item por vez; nada expandido ao recarregar (exceto dia com 1 item); rascunho da próxima série preservado na sessão da tela.
- **D6** Pré-preenchimento: série 1 do último treino; série N+1 da série N de hoje (o caso dominante é repetir o que acabou de fazer, igual à regra de cópia atual). Valores reais, não placeholder, para permitir 1 toque.
- **D7** Reordenar só planejados vazios, por botões ▲▼ em modo "Organizar" (acessível, sem arrastar, sem dependência nova; AGENTS regra 7). Arrastar fica para depois.
- **D8** Sem duplicar nome no plano/dia (chave `nameNorm`); sem limite artificial de séries além dos 10 do stepper atual; máximo de 20 exercícios por dia (teto de sanidade, bem abaixo dos 9999 do servidor).
- **D9** Plano de dias anteriores é descartado na abertura da tela (A9); sem "carregar plano de ontem".

### Fora de escopo

- Sincronizar o plano entre aparelhos; treinos-modelo, "repetir último treino" e rotinas semanais; arrastar para reordenar; reordenar itens que já têm séries; renomear exercício (ADR-05); timer de descanso; editar série individual no corpo do item (continua pelo lápis/card); marcar exercício como "pulado"; mostrar "não realizado" no export; mudanças em API, banco do servidor, migration ou export.

### Riscos

| Risco | Impacto | Mitigação |
| --- | --- | --- |
| Plano perdido se o Safari limpar o armazenamento ou trocar de aparelho | Perde só a lista (séries já sincronizadas ficam) | `storage.persist()` já existe; aceito na ADR-12; Q1 pergunta se vale sincronizar |
| `parseWeight` hoje aceita até 4 dígitos inteiros (até 9999), mas o servidor só aceita até 999,99 (`CHECK 0..99999` em centésimos) | Pré-existente: uma série com 1000 kg é gravada local e rejeitada no sync (`validation_error`) | B-29 corrige para 3 dígitos inteiros, com teste; o fluxo novo depende disso para a mensagem de erro de kg |
| Dois caminhos de gravação (card e série a série) divergirem em numeração/ordem | Séries duplicadas ou `setNumber` repetido | A5 calcula `setNumber` dentro da transação; testes cobrem alternar os dois no mesmo exercício |
| Colisão de `exerciseOrder` entre aparelhos offline (já existe hoje) | Ordem ambígua no mesmo dia | Fora de escopo; o plano é local, então não agrava |
| Upgrade Dexie v1->v2 com aba antiga aberta | Upgrade bloqueado | Handler de `versionchange`; teste de upgrade com dados v1 |
| Tab bar nova ainda sem contrato de alturas | Conteúdo/flash escondido sob o botão elevado | Variável `--tabbar-lift` e B-33; verificar em 360, 390 e 430 px |
| Teclado cobre o botão Registrar série | Toque a mais por série (quebra M1) | Rolar a linha para a área visível; teste manual em Android e iOS |
| Dia com muitos itens (20) deixa a tela longa | Rolagem | Um item aberto por vez e cabeçalhos compactos (≥ 44 px, ~64 px de altura) |

### Perguntas em aberto para o usuário

- **Q1.** O plano pode ficar só no aparelho em que foi criado (não aparece em outro celular, e se o navegador limpar os dados ele se perde)? Padrão adotado: sim.
- **Q2.** Os exercícios planejados que não foram feitos devem aparecer no export (ex.: "planejado e não realizado") ou ser ignorados? Padrão adotado: ignorados.
- **Q3.** Quer manter os dois jeitos de adicionar ("+ Exercício" com o card completo e "Planejar treino")? Padrão adotado: manter os dois.
- **Q4.** Pré-preenchimento: série 1 igual à série 1 do último treino e as demais iguais à série anterior de hoje. Está bom, ou prefere sempre copiar o último treino série a série?
- **Q5.** No modo Organizar, só os exercícios ainda sem séries mudam de lugar. Serve, ou precisa mover qualquer um (e arrastar)?
- **Q6.** O título no topo deve incluir os exercícios planejados antes de terem séries (padrão) ou só os que já têm séries?
- **Q7.** Faria sentido a próxima evolução "montar o plano a partir do último treino" (1 toque para trazer a lista de ontem)? Não está nesta entrega.

### ADR necessária

**ADR-12 — Plano do dia como tabela local, fora da sincronização.** Contexto: o modelo só conhece exercício no dia por meio de séries (`sets.reps` 1 a 999, CHECK no servidor), e o usuário quer listar exercícios antes de ter séries. Decisão: tabela Dexie `plan` (v2), chave `${date}:${nameNorm}`, fora da outbox e do servidor; IDs UUIDv5 calculados só no registro da 1ª série; título persistido, histórico, RP e export derivados exclusivamente de `sets`. Consequências: sem mudança de API/migration/isolamento; plano não atravessa aparelhos nem sobrevive à limpeza do armazenamento; se o produto exigir plano multi-aparelho, uma nova ADR deve introduzir entidade sincronizada (opção C da seção 3.1) e fixtures compartilhadas. Esta ADR não reverte nenhuma anterior (ADR-04 e ADR-05 mantidas).

## 6. Proposta de tarefas para o BACKLOG

Próximo ID livre: B-26 (o backlog termina em B-25). Formato do `BACKLOG.md`: um PR por tarefa. Tamanhos: P (até meio dia), M (1 a 2 dias), G (3 dias ou mais).

Ordem: B-29 -> B-26 -> (B-27 ‖ B-28) -> B-30 -> B-31 -> B-32 -> (B-33 ‖ B-34).

**B-29 Limite de carga em 999,99 kg** (P, bug pré-existente; pode ir já)
Ajustar `parseWeight` (`web/src/components/treino/format.ts`) de `\d{1,4}` para `\d{1,3}`; mensagem e teste de borda (999,99 ok; 1000 recusado).
✔ Vitest cobre 0, 2,5, 999,99 (ok) e 1000, 999,999, -1, vazio (recusados). Dependência: nenhuma.

**B-26 ADR-12 e atualização de docs** (P)
`docs/DECISIONS.md` (ADR-12), `CONTRACT.md` §3, `DATA_MODEL.md` (Dexie v2), `SYNC.md` (nota), `EXPORT.md` (linha de entrada), `UI_SPEC.md` §2 (itens recolhíveis, planner, organizar). Referenciar este documento.
✔ Docs coerentes com a seção 3 deste contrato; nenhuma mudança de API. Dependência: respostas padrão aceitas ou Q1 a Q3 respondidas.

**B-27 Dexie v2 e repositórios do plano** (M)
`SCHEMA_V2` com `plan`, `PlanRecord`, `planExercise`, `listPlan`, `movePlanned`, `removePlanned`, `registerSet`, `undoRegisterSet`, `purgeStalePlan`, `nextOrder` unificado; handler de `versionchange`; teste de limpeza no logout.
✔ Testes com `fake-indexeddb`: upgrade v1 com dados -> v2 preservando tudo; A1 a A3, A5, A6, A9 conforme seção 3.3 (duplicado, limite 20, `setNumber` sequencial, 1ª série remove do plano, desfazer da 1ª série devolve o plano, outbox só com `sets`/`exercises`/`workouts` quando devido, plano nunca na outbox). Depende de B-26.

**B-28 Componente FlashMessage** (P)
Seção 3.4; migrar `UndoToast`.
✔ Testes de variantes, `role`, auto-dismiss, ação Desfazer, substituição de mensagem; `UndoToast.vue` removido e `TreinoView.spec.ts` ainda passa. Independente de B-27.

**B-30 Planejar treino (estado vazio, barra de adição, lista unificada)** (M)
`TreinoView` com máquina de estados, `PlannerBar`, lista `DayItem` (planejados + com séries), título com planejados, rodapé com os dois botões, skeleton de carregamento. Cabeçalho de item recolhido (sem corpo ainda).
✔ US-1 e US-5 (e a parte de lista da US-6) em Vitest; M3 e M4; B-17 (M5) continua verde. Depende de B-27 e B-28.

**B-31 Item recolhível com registro série a série** (G)
`ExerciseItem` (accordion acessível), linha da próxima série com pré-preenchimento (D6), `registerSet` + flash + Desfazer, rascunho por item, 10 séries, Wake Lock estendido, lápis para o card de edição, `scrollIntoView` com teclado.
✔ US-3 e US-4; M1 e M2 medidos em teste (contagem de interações); alternar card e série a série no mesmo exercício mantém `setNumber` correto. Depende de B-30.

**B-32 Modo Organizar (reordenar e remover vazios)** (P)
▲ ▼ ✕, `aria-label`s, anúncios `aria-live`, Desfazer da remoção.
✔ US-2 em Vitest; título muda com a ordem. Depende de B-30.

**B-33 Integração com a tab bar nova** (P)
Consumir `--tabbar-lift`, padding inferior e posição do flash; checagem em 360, 390 e 430 px com safe-area. Depende da tarefa da tab bar nova (ID a ser definido pelo dono) e de B-31.
✔ Nenhum botão ou flash coberto pelo botão central elevado.

**B-34 Regressão de domínio e E2E offline** (M)
Testes: plano presente não altera export (1, 3, 7 dias), `history()`, `records()` nem título persistido (comparação com fixtures existentes); Playwright (junto do B-22): planejar 3 exercícios -> modo avião -> registrar séries -> fechar e reabrir -> online -> sync -> Histórico e Exportar sem os planejados vazios.
✔ US-6 e US-7 verificadas ponta a ponta; roda no CI. Depende de B-31.

**Definição de pronto de cada tarefa:** a do `AGENTS.md` (`make lint test` verde; sem `TODO` sem tarefa; sem dependência nova; textos em pt-BR, código em inglês).
