# Feature: Repetir o último treino como plano

> **Status: entregue** · Telas: Treino (`/`) · Tarefas: B-41, B-42 (mais B-35 e B-45 transversais) · ADR: nenhuma (usa a ADR-12)
> Formato de referência: `docs/specs/treino-plano-antecipado.md`.

## 1. Contexto

- O plano antecipado (ADR-12) vive na tabela Dexie `plan` (`web/src/db/plan.ts`): `planExercise`, `listPlan`, `movePlanned`, `removePlanned`, `registerSet`, limite de 20 exercícios por dia (`MAX_DAY_EXERCISES`) e chave de duplicado `${date}:${nameNorm}`. O plano **não** passa pela outbox nem pelo servidor.
- `TreinoView.vue` tem a máquina de estados `idle | card | planner | organize`, o estado vazio e o rodapé. `PlannerBar.vue` é a barra de adição rápida.
- `listDay` e `history()` só consideram séries ativas de treinos e exercícios ativos.
- Nenhuma mudança de API, schema ou migration.

## 2. Problema e métrica

**Problema.** Quem repete a mesma rotina refaz, antes de cada treino, a mesma lista de 5 a 8 toques para montar o plano.

**Hipótese.** Trazer a lista do treino anterior com 1 toque reduz o preparo a segundos e aumenta o uso do plano antecipado.

| # | Métrica | Meta |
| --- | --- | --- |
| M1.1 | Toques para preencher o plano com a lista do último treino | 1 (no estado vazio) |
| M1.2 | Toques do app aberto até a 1ª série registrada de um exercício repetido | 3 (Repetir, expandir, Registrar série) |
| M1.3 | Limite de 20 e regra de duplicados do ADR-12 preservados | 100% (teste) |

## 3. Decisão: qual treino é "o último"

**O treino mais recente com séries ativas e data anterior a hoje** (não o da "mesma categoria"), mais um seletor **"Outros treinos"** com os 5 últimos treinos distintos por nome do treino.

- No momento do plano o dia está vazio: não há categoria para comparar, e "mesma categoria" exigiria toques extras.
- O rótulo do botão mostra o que será copiado (data, nome e nº de exercícios), então copiar o treino errado é visível antes do toque.
- Quem treina em divisão A/B/C acerta pelo seletor (deduplicado por nome).
- Origem excluída: o treino de hoje e dias sem séries ativas (mesma regra de `history()`).
- Decididos: não copiar séries nem cargas (o plano guarda nome, categoria e ordem; as cargas vêm do pré-preenchimento); seletor com 5 treinos, sem repetir nome.

## 4. Histórias e critérios de aceite

**US-1.1 Repetir com um toque (estado vazio).**
- Dado dia sem itens e ao menos um treino anterior, a tela mostra, além do card novo, o botão "Repetir treino de 05/12" com o subtítulo "Treino de peito, ombro e braço · 7 exercícios". "Planejar treino" continua disponível.
- **"Outros treinos"** aparece em **largura total, logo abaixo** do botão principal quando há outro treino anterior para consultar. A verificação de nomes distintos acontece ao abrir o seletor.
- Ao tocar: os exercícios da origem entram em `plan` para hoje, na ordem relativa da origem (`exerciseOrder`), com nome e **categoria atual do exercício**; o card novo fecha; o primeiro item expande; o flash "7 exercícios adicionados ao plano." oferece Desfazer por 5 s; o título reflete as categorias.
- Sem treino anterior, o botão não aparece.

**US-1.2 Limite e duplicados.**
- Exercícios da origem já presentes no dia (planejados ou com séries; chave `nameNorm`) são **pulados**: "5 exercícios adicionados. 2 já estavam no treino.".
- Se a soma passar de 20, entram os primeiros que couberem: "Entraram 3 exercícios. Limite de 20 no treino de hoje; 4 ficaram de fora.".
- Se todos já estão no dia, nada entra e o flash (info) diz "Todos os exercícios desse treino já estão no treino de hoje.".
- Exercício em dois slots da origem entra uma vez, na posição da primeira ocorrência. Toque duplo não duplica.

**US-1.3 Repetir com o dia já com itens.**
- Com o planner aberto, um botão separado **"Trazer do último treino"** aparece **abaixo da barra** do planner (`aria-label` com a origem). Itens existentes não mudam de posição; os novos entram no fim.
- Com o planner fechado, o rodapé continua só com "+ Exercício" e "Planejar mais".

**US-1.4 Outros treinos.** O botão carrega uma lista inline (até 5) com nome, data e nº de exercícios do treino mais recente de cada nome. Se só houver um título, o seletor informa que o último treino é a única opção. Tocar num item executa a mesma ação com aquela origem. Foco no primeiro item; `Esc` ou "Fechar" sai.

**US-1.5 Desfazer (5 s).** Somem do plano as linhas que esta ação criou e que continuam sem séries. Se algum já ganhou séries, permanece e o flash diz "N exercícios já tinham séries e ficaram.".

**US-1.6 Offline.** Tudo roda no Dexie, em modo avião, sem gerar pendência na outbox. Outro aparelho não vê o plano (ADR-12).

## 5. Contratos de dados

Sem schema, API ou migration. Arquivo novo `web/src/db/repeatWorkout.ts`.

- **`listRepeatSources(before, limit = 5)`** (leitura): percorre `workouts` pelo índice `date` em ordem decrescente a partir de `before`, ignora treino apagado ou sem séries ativas e para ao achar `limit` treinos distintos por nome do treino. Saída: `{ workoutId, date, title, exercises: { name, category, exerciseOrder }[] }[]`; `[0]` é o último treino.
- **`repeatWorkout({ userId, date, sourceWorkoutId })`** (uma transação em `plan`, leitura de `sets`): lê os exercícios ativos da origem por `exerciseOrder`, deduplica por `nameNorm`, pula duplicados, respeita o limite de 20 e grava `PlanRecord` com `exerciseOrder` incremental. Devolve `{ added, skippedDuplicate, skippedLimit }`. Mesma regra de `planExercise` (um teste roda os dois contra os mesmos casos).
- **`undoRepeat(added, userId)`**: remove as linhas que ainda existem e seguem sem séries; devolve quantas ficaram.
- **Estado de UI:** a `TreinoView` carrega o último treino quando o atalho fica disponível. O seletor consulta as origens em lotes por data ao abrir.

## 6. Estados

```
Estado vazio, com treino anterior
Hoje · ter 08 dez                         [ Salvo ]
Treino de hoje
┌ card novo ───────────────────────────────────┐
└──────────────────────────────────────────────┘
 [ Repetir treino de 05/12                    ]
   Treino de peito, ombro e braço · 7 exercícios
 [ Outros treinos                             ]   (largura total)
 [ Planejar treino ]

Planner aberto (dia com itens)
 [ barra de adição ............ Adicionar  Pronto ]
 [ Trazer do último treino                        ]
```

Erro de persistência: flash "Não foi possível trazer o treino. Tente de novo.", nada gravado.

## 7. Fora de escopo

Rotinas semanais, treinos-modelo, copiar séries ou cargas, repetir para outro dia que não hoje, sincronizar o plano.

## 8. Tarefas

- **B-41** `repeatWorkout` e consultas de origem (`db/repeatWorkout.ts`).
- **B-42** UI "Repetir último treino", seletor e flashes.
- Transversais: B-35 (docs) e B-45 (E2E offline, cenário a).
