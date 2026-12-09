# Feature: Editar ou apagar uma série pelo Histórico

> **Status: entregue; testes de contrato e E2E em andamento (B-40, B-45)** · Telas: Histórico (`/historico`) · Tarefas: B-38, B-39, B-40 (mais B-35 e B-45 transversais) · ADR: **ADR-16**

## 1. Contexto

- O Histórico (`HistoricoView.vue`, `DayCard.vue`) era somente leitura. `CONTRACT.md` listava a edição de treinos antigos como fora do MVP.
- `web/src/db/repositories.ts` já tem `saveExercise`, `removeExerciseFromDay` e `deleteSets(ids)` (exclusão lógica, enfileira na outbox). `buildDay` ignora treino sem séries ativas; `history()` omite dia sem séries.
- Sync (`docs/SYNC.md`): LWW por `updated_at`; o servidor só aplica `updated_at` **estritamente maior**; `/workouts`, `/records` e `/export` omitem série apagada e treino sem séries ativas.
- RP, nome do treino, histórico, export e a progressão por categoria são **calculados** a partir de `sets`.
- `parseReps` (1 a 999) e `parseWeight` (0 a 999,99) já existem em `components/treino/format.ts`.
- **Nenhuma mudança de API, schema ou migration.**

## 2. Problema e métrica

**Problema.** Um erro de digitação (40 em vez de 4,0) fica para sempre e distorce RP, progressão e export.

| # | Métrica | Meta |
| --- | --- | --- |
| M4.1 | Toques para corrigir um valor (expandir dia, lápis, alterar, Salvar) | ≤ 3 toques + digitação |
| M4.2 | Toques para apagar uma série | ≤ 4 (expandir, lápis, ✕, Salvar) |
| M4.3 | Dados iguais em dois aparelhos após sync (edição, exclusão, desfazer) | 100% (E2E) |
| M4.4 | RP, progressão, título, Histórico e export refletem a edição sem passo extra | sim (calculados) |
| M4.5 | Nenhuma edição que remove exercício inteiro ou esvazia o dia sem confirmação | 100% |

## 3. Decisões

- **D-E1 Escopo:** reps e carga de uma série existente; apagar uma série; apagar o exercício do dia. **Não** edita nome, categoria, ordem nem data (ADR-05); **não** adiciona série esquecida a dia passado; não há botão "Apagar treino" (o dia esvazia ao apagar seus exercícios, com confirmação).
- **D-E2 Editor no card do dia** (inline no `DayCard` expandido, por exercício), com Salvar e Cancelar: uma edição em lote é uma transação, uma entrada de Desfazer e uma rodada de outbox. **Um exercício em edição por vez, por card de dia**; abrir outro com alterações pendentes pergunta antes de descartar.
- **D-E3 `updatedAt` estritamente crescente:** toda escrita usa `max(agora, anterior + 1 ms)`; sem isso, o Desfazer no mesmo milissegundo seria ignorado pelo servidor.
- **D-E4 Renumeração:** ao apagar uma série do meio, as seguintes ganham `setNumber − 1` (com `updatedAt` novo e outbox), mantendo "1, 2, 3…".
- **D-E5 A linha `workouts` nunca é apagada** ao zerar as séries do dia: o dia some porque `buildDay` ignora treino sem séries ativas e o servidor o omite. Apagar `workouts` criaria uma corrida LWW em que uma série registrada em outro aparelho nesse dia ficaria escondida.
- **D-E6 Confirmação só para o maior:** diálogo quando a edição remove **todas** as séries de um exercício ou esvazia o dia. Série isolada usa flash com Desfazer (5 s). O diálogo é o `Dialog` do Vant (`role="dialog"`).
- **D-E7** Sem limite de tempo para editar e sem marcar séries editadas.
- **Troféu "RP atual":** o editor marca a série que detém o RP do exercício, calculado sobre **todo o histórico** do exercício (não só o dia aberto). Em empate de carga e reps, o troféu fica com a **série mais antiga do slot**.
- **Desfazer:** restaura **apenas as linhas regravadas** pela ação (valores, `setNumber` e `deletedAt` anteriores), com `updatedAt` novo.

## 4. Impacto nas camadas

| Camada | Efeito | Tratamento |
| --- | --- | --- |
| Sync | Linha `sets` com `updatedAt` novo (e `deletedAt` se apagada), enfileirada | LWW existente. Edição concorrente vs exclusão: vence o maior `updatedAt` (uma edição posterior "ressuscita"; risco aceito) |
| RP e progressão | Recalculados; podem mudar em dias posteriores | Nada a gravar; sem aviso "Novo RP!" por edição |
| Nome do treino | Muda só se o exercício inteiro some e era a única ocorrência da categoria | Calculado |
| Histórico | Recarrega; dia sem séries ativas desaparece | D-E5 |
| Export `.md` | Novos valores; "RP" e "Resumo do período" podem mudar em dias posteriores | Calculado; teste de comparação (B-40) |
| Plano (ADR-12) | Nenhum | Regra normal |
| Servidor | `/workouts`, `/records`, `/export` omitem série apagada e treino sem séries | Só testes novos (B-40) |

## 5. Histórias e critérios de aceite

**US-4.1 Abrir o editor.** Cada exercício de um dia expandido tem um lápis (44 px, `aria-label="Editar séries de Supino reto"`). Ele troca o texto das séries pelo editor: uma linha por série com número, reps (`inputmode="numeric"`), kg (`inputmode="decimal"`) e ✕ (`aria-label="Remover série 2"`), mais Salvar e Cancelar. A série do RP atual mostra troféu e o texto "RP atual".

**US-4.2 Editar valores.** Valores válidos (regras de `parseReps` e `parseWeight`): ao Salvar, só as séries **alteradas** são regravadas. Inválido: erro inline ("Informe as repetições (1 a 999)." / "Informe a carga em kg (0 a 999,99)."), foco no campo, nada gravado. Sem alteração, Salvar fica desabilitado. Depois de salvar, flash "Séries de Supino reto atualizadas." com Desfazer por 5 s.

**US-4.3 Apagar uma série.** ✕ marca a linha como removida (riscada, com "Desfazer" local; nada gravado). Ao Salvar, a série é apagada logicamente, as seguintes são renumeradas e o flash "Série removida." oferece Desfazer por 5 s. Sem diálogo quando restam séries.

**US-4.4 Apagar o exercício do dia.** Se o Salvar não deixa série no exercício, ou ao tocar em "Apagar exercício deste dia", aparece "Apagar Supino reto de 07/12? As 3 séries serão removidas." com "Apagar" (perigo) e "Cancelar". Confirmado, flash "Supino reto removido de 07/12." com Desfazer. A linha `exercises` não é apagada.

**US-4.5 Dia que fica sem séries.** O diálogo acrescenta "O treino de 07/12 deixará de aparecer no Histórico."; confirmado, o cartão do dia some e o flash diz "Treino de 07/12 removido do histórico." com Desfazer. Se for hoje, a tela Treino mostra o estado vazio.

**US-4.6 Offline e sync.** Em modo avião, editar e apagar funcionam; o chip mostra "N pendentes" (uma linha por série alterada, incluindo as renumeradas); com rede, o sync envia e outro aparelho vê os novos valores. Edição antiga chegando depois de uma mais nova: o servidor mantém a nova.

**US-4.7 Coerência dos números.** Após qualquer edição, RP, progressão por categoria, subtítulo do dia, título e export (1, 3 e 7 dias) refletem o estado novo; um teste compara o export com o gerado do mesmo estado carregado direto.

## 6. Contratos de dados

Sem schema, API ou migration. Arquivo novo `web/src/db/editSets.ts` (não edita `repositories.ts`, `plan.ts` nem `TreinoView.vue`).

- **`updateExerciseSets({ workoutId, exerciseOrder, edits, removeIds })`** (uma transação em `sets` e `outbox`): para cada edição diferente do atual, `put` com `updatedAt = bump(prev, now)`; para cada removida, `deletedAt = updatedAt = bump(...)`; renumera as restantes para 1..n (só regrava as que mudaram); enfileira as regravadas. Devolve `{ snapshot /* antes */, emptied }`. Valores inválidos (`PlanError` `invalid_reps` / `invalid_weight`) recusam a operação inteira.
- **`removeExerciseSets(workoutId, exerciseOrder)`:** como `removeExerciseFromDay`, mas devolve o snapshot e usa `bump`.
- **`restoreSets(snapshot)`:** regrava só as linhas do snapshot (as que a ação reescreveu) com `updatedAt = bump(atual, now)`; enfileira; idempotente.
- **`bump(prevUpdatedAt, now)`:** `max(now, prev + 1 ms)` em ISO com milissegundos.

## 7. Estados da tela

```
Histórico, dia expandido
│ Supino reto                          [ ✎ ]  │
│ 12×20 · 10×20 · 10×22,5                     │

Editor aberto
│ Supino reto                                 │
│  1  [ 12 ] reps  [ 20   ] kg         [ ✕ ]  │
│  3  [ 10 ] reps  [ 22,5 ] kg  🏆 RP atual [ ✕ ]│
│  [ Apagar exercício deste dia ]              │
│  [ Cancelar ]               [ Salvar ]       │

Série marcada para remover (ainda não gravada)
│  2  ~~10 reps  20 kg~~     [ Desfazer ]      │
```

Estados: leitura, editando (sem alteração: Salvar desabilitado), erro de campo, confirmando, salvando, falha de persistência ("Não foi possível salvar. Tente de novo."; o editor continua aberto com os valores).

**Acessibilidade:** `<fieldset>` com `<legend>` do exercício; ✕ e lápis com `aria-label`; foco inicial em "Cancelar" no diálogo; foco volta ao lápis ao fechar; alvos ≥ 44 px; troféu sempre com o texto "RP atual".

## 8. Riscos

| Risco | Mitigação |
| --- | --- |
| Edição em um aparelho e exclusão em outro (LWW) | Risco LWW já aceito; teste de contrato documenta |
| `updatedAt` empatado no Desfazer | `bump` e teste com relógio fixo |
| Renumeração gera várias linhas na outbox | Aceito (até 10 linhas) |
| Editar dia antigo muda RP, progressão e o export de 7 dias | Troféu "RP atual" antes de salvar; tudo calculado e consistente |
| Teclado numérico cobre o Salvar | `scrollIntoView` ao focar |
| Apagar `workouts` no futuro por engano | D-E5 na ADR-16 e teste "esvaziar e depois registrar série no mesmo dia" |

**Fora de escopo:** renomear exercício, trocar categoria, mover exercício de dia, série retroativa, histórico de alterações, botão "Apagar treino", mesclar treinos.

## 9. Tarefas

- **B-38** repositório de edição (`db/editSets.ts`).
- **B-39** editor de séries no card do dia (`SetsEditor.vue`, `DayCard.vue`, `HistoricoView.vue`).
- **B-40** contrato de sync e export da edição: testes novos em `backend/tests/` (edição com `updated_at` maior aparece em `/workouts`, `/records`, `/export`; edição antiga é ignorada; série apagada some; treino sem séries é omitido; renumeração aplicada) e teste no front que compara o export de 1, 3 e 7 dias e o RP. Sem rota nova. **Em andamento.**
- Transversais: B-35 (docs, ADR-16) e B-45 (E2E offline, cenário b). **Em andamento.**
