# Feature: Aviso "Novo RP!" na hora

> **Status: entregue** · Telas: Treino (`/`) · Tarefas: B-36, B-37 (mais B-35 e B-45 transversais) · ADR: nenhuma (regra de domínio de cliente, resumida em `CONTRACT.md` §3)

## 1. Contexto

- `registerSet` (`web/src/db/plan.ts`) grava uma série numa transação. O card (`saveExercise`, botão OK) grava várias séries e reaproveita os ids ao editar.
- `web/src/domain/records.ts`: `personalRecords` (maior carga; empate, mais reps; empate, a mais antiga) e `recordsBrokenOn`.
- Flash: `useFlash` / `FlashMessage.vue` (uma mensagem por vez; Desfazer por 5 s), acima da tab bar.
- Nenhuma mudança de API, schema ou migration.

## 2. Problema e métrica

**Problema.** O recorde só aparece depois, na tela RP e no export; o momento em que o usuário bate a carga passa sem reconhecimento.

| # | Métrica | Meta |
| --- | --- | --- |
| M2.1 | Concordância da detecção com a regra de RP do domínio nas fixtures compartilhadas | 100% (teste de equivalência) |
| M2.2 | Falso positivo em empate, primeira vez ou 0 kg | 0 |
| M2.3 | Toques extras | 0 (o aviso substitui o flash de sucesso e mantém o Desfazer) |
| M2.4 | O % da categoria no flash = o % da tela Desempenho (mesma função) | 100% (teste) |

## 3. Regra: o que é um "novo RP"

Para uma série `s` de um exercício, sobre as séries **ativas** do exercício (série, treino e exercício não apagados) **anteriores** a `s`, na ordem `(date, exerciseOrder, setNumber, id)`:

| Situação | Resultado | Aviso |
| --- | --- | --- |
| Não existe série ativa do exercício em dia anterior ao de `s` (a primeira sessão é só linha de base) | `first` | Nenhum |
| A carga de `s` é **estritamente maior** que a maior carga das séries anteriores (dias anteriores e séries anteriores do mesmo dia), e essa maior carga é > 0 | `new` | "Novo RP!" |
| Qualquer outro caso, inclusive **empate de carga** (mesmo com mais reps) e 0 kg | `none` | Nenhum |

- **Primeira vez:** sem aviso (o registro continua contando como RP no domínio, no export e na tela RP).
- **Empate:** sem aviso; só carga estritamente maior.
- **Várias séries no dia:** cada série que supera o recorde já visto, inclusive hoje, avisa. Com recorde anterior de 40: 42,5 avisa, outro 42,5 não, 45 avisa.
- **0 kg:** nunca avisa; não há RP por repetições.
- **Equivalência com o domínio:** para cada exercício e dia, "o dia é RP segundo `recordsBrokenOn`" equivale a "é o primeiro dia do exercício ou o dia tem alguma série `new`". O teste aplica a detecção às fixtures `workouts_multi.json` e `workouts_2026-12-07.json` e compara.

## 4. O que o aviso mostra

- **Texto do flash:** "Novo RP! · {Categoria} {+x,x}% no período (90 dias)", ex.: "Novo RP! · Pernas +0,8% no período (90 dias)".
- **Linha de detalhe:** "{exercício} {kg} kg (antes {kg} kg)", ex.: "Supino reto 66 kg (antes 60 kg)".
- **Sem comparação** na categoria (nenhum exercício com 2 sessões no período): só "Novo RP! · {Categoria}", sem % e sem erro.
- O `%` é a **progressão da categoria** (`desempenho-categorias.md`), calculada **já com a série recém-gravada**, no período de 90 dias, independente do período escolhido na tela RP. É o valor da categoria depois do registro, não a diferença causada por esta série. Sinal sempre explícito ("+" ou "−").
- Empate, primeira vez e 0 kg **nunca** disparam o aviso.

## 5. Histórias e critérios de aceite

**US-2.1 Registrar série.** Com recorde anterior de 60 kg em dia anterior, registrar 66 kg mostra o flash "Novo RP! · Peito +2,1% no período (90 dias)", detalhe "Supino reto 66 kg (antes 60 kg)", ícone de troféu e Desfazer por 5 s, **no lugar** de "Série N registrada.".

**US-2.2 OK do card.** Os novos RPs do exercício são calculados antes e depois da gravação; o aviso aparece se há ao menos uma série **nova** (cujo `id` e carga não eram `new` antes). Vários no mesmo salvamento geram **um** flash, com a melhor série na linha de detalhe. Reabrir e salvar o card sem mudar valores não avisa de novo.

**US-2.3** Empate e primeira vez mantêm o flash de sempre.

**US-2.4 Desfazer.** Apaga a série (lógica, outbox) ou desfaz o salvamento do card; RP e progressão voltam por serem calculados. Registrar de novo avisa de novo.

**US-2.5 Não avisam:** edições pelo Histórico, pull do sync e qualquer outro caminho. Só "Registrar série" e OK do card.

**US-2.6 Acessibilidade.** `role="status"`; o texto começa com "Novo RP!"; borda `--accent`, ícone de troféu e texto (nunca só cor); `prefers-reduced-motion` sem animação extra. Com 2 linhas, o alvo do Desfazer continua ≥ 44 px e o flash não cobre o botão Treino elevado.

**US-2.7 Offline.** Funciona em modo avião; só lê o Dexie; não gera outbox além das linhas da própria série ou do card.

## 6. Contratos de dados

Sem schema, API ou migration. Não existe pontuação por RP.

- **`web/src/domain/recordEvents.ts`** (TS puro): `classifyNewSet(history, candidate, today)` → `'first' | 'new' | 'none'` (com `previous?`); `newRecordSets(facts)` (ids das séries `new` na linha do tempo do exercício); `recordsAdded(before, after)`. `EventFact = { id, exerciseId, date, exerciseOrder, setNumber, weightKg }` (carga em centésimos).
- **`exerciseEventFacts(exerciseId)`:** usa o índice `sets.exerciseId` e junta a data dos treinos ativos.
- **`registerSet` e o card:** classificação (antes e depois) **dentro da mesma transação** da gravação. `registerSet` devolve `record: { exerciseId, exerciseName, category, previousKg, newKg } | null`; `saveExerciseWithRecords` (`db/saveWithRecords.ts`) envolve `saveExercise` e devolve o mesmo `record`.
- **Progressão para o texto:** depois do commit, `TreinoView` chama `categoryProgressFor(category, { days: 90 })` (leitura).
- **UI:** `useFlash.record(message, { detail, action })`; `FlashKind` ganha `'record'`.
- **Fixture compartilhada:** `shared/fixtures/record_events.json` (maior, empate, primeira sessão, 0 kg, vários no dia). Esta leva não cria espelho no back.

## 7. Estados

```
Registrar série 3 (supino, recorde anterior 60 kg), 66 kg
   ( 🏆 Novo RP! · Peito +2,1% no período (90 dias)    Desfazer )
     Supino reto 66 kg (antes 60 kg)
Sem comparação na categoria:  ( 🏆 Novo RP! · Peito   Desfazer )
Sem RP:                       ( Série 3 registrada.  Desfazer )
```

## 8. Riscos

| Risco | Mitigação |
| --- | --- |
| Erro de digitação (400 em vez de 40) vira recorde | Desfazer no flash; a edição pelo Histórico corrige e tudo recalcula |
| Dois aparelhos: o outro tem série mais pesada ainda não sincronizada | Aceito (regra local, mesma LWW do resto) |
| Regra do aviso derivar da regra do export | Teste de equivalência com as fixtures |
| Reabrir o card e salvar repete o aviso | Diff por `(setId, carga)` |

**Fora de escopo:** pontos por RP, vibração ou confete, histórico de avisos, RP de reps ou de volume, aviso ao editar pelo Histórico, push, timer de descanso.

## 9. Tarefas

- **B-36** domínio da classificação, consulta e fixture.
- **B-37** aviso nos dois caminhos, com o efeito na categoria (depende de B-36 e B-43 para o %).
- Transversais: B-35 (docs) e B-45 (E2E offline, cenário a).
