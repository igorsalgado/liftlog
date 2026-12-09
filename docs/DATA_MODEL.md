# Modelo de dados

## Princípios

- Uma série é uma linha. Nome do treino, RP e progressão por categoria são calculados, nunca gravados.
- Tudo que sincroniza tem `updated_at` (relógio do cliente, decide conflito), `server_updated_at` (relógio do servidor, cursor do pull) e `deleted_at` (exclusão lógica).
- IDs gerados no cliente para funcionar offline sem colisão entre aparelhos.

## IDs

| Entidade | Tipo | Como gerar | Por quê |
| --- | --- | --- | --- |
| `users.id` | UUIDv4 | Servidor, no primeiro login | — |
| `exercises.id` | UUIDv5 | `uuid5(NS_EXERCISE, f"{user_id}:{normalize(name)}")` | Dois aparelhos criando "Supino reto" offline geram o mesmo ID |
| `workouts.id` | UUIDv5 | `uuid5(NS_WORKOUT, f"{user_id}:{date}")` | Um treino por dia, mesmo ID em qualquer aparelho |
| `sets.id` | UUIDv4 | Cliente, ao salvar | Cada série é única |

Namespaces fixos (copiar em `backend/app/core/ids.py` e `web/src/domain/ids.ts`):

```
NS_EXERCISE = 6f1c2a7e-3b0d-4e7a-9c55-0e1d2b3c4a01
NS_WORKOUT  = 6f1c2a7e-3b0d-4e7a-9c55-0e1d2b3c4a02
```

`normalize(name)`: minúsculas, remove acentos (NFKD + descarta marcas), colapsa espaços, `strip()`.
Exemplos: `"  Supino   Reto "` → `"supino reto"`; `"Elevação frontal"` → `"elevacao frontal"`.

Front: usar `uuid` (`v5`, `v4`). Back: `uuid.uuid5`, `uuid.uuid4`. Teste em `shared/fixtures/ids.json` garante o mesmo resultado nos dois.

## Tabelas (SQLAlchemy)

### `users`

| Coluna | Tipo | Regras |
| --- | --- | --- |
| `id` | String(36) PK | UUIDv4 |
| `google_sub` | String(255) | único, não nulo |
| `email` | String(320) | não nulo |
| `name` | String(255) | nulo permitido |
| `picture_url` | String(1024) | nulo permitido |
| `created_at` | DateTime(timezone=True) | default now |
| `last_login_at` | DateTime(timezone=True) | atualizado no login |

### `exercises`

| Coluna | Tipo | Regras |
| --- | --- | --- |
| `id` | String(36) PK | UUIDv5 (ver acima) |
| `user_id` | FK `users.id` ON DELETE CASCADE | índice |
| `name` | String(80) | como o usuário digitou (trim) |
| `name_norm` | String(80) | `normalize(name)`; único com `user_id` |
| `category` | String(10) | `braco`, `ombro`, `costas`, `pernas`, `peito` (CHECK) |
| `created_at`, `updated_at`, `server_updated_at` | DateTime(tz) | |
| `deleted_at` | DateTime(tz) | nulo |

### `workouts`

| Coluna | Tipo | Regras |
| --- | --- | --- |
| `id` | String(36) PK | UUIDv5 (ver acima) |
| `user_id` | FK `users.id` ON DELETE CASCADE | |
| `date` | Date | data local do treino; único com `user_id` |
| `created_at`, `updated_at`, `server_updated_at` | DateTime(tz) | |
| `deleted_at` | DateTime(tz) | nulo |

### `sets` (classe `WorkoutSet`)

| Coluna | Tipo | Regras |
| --- | --- | --- |
| `id` | String(36) PK | UUIDv4 |
| `user_id` | FK `users.id` ON DELETE CASCADE | redundante de propósito: filtro barato e isolamento |
| `workout_id` | FK `workouts.id` ON DELETE CASCADE | |
| `exercise_id` | FK `exercises.id` | |
| `exercise_order` | Integer | posição do exercício no treino (0, 1, 2…) |
| `set_number` | Integer | 1, 2, 3… dentro do exercício |
| `reps` | Integer | CHECK 1..999 |
| `weight_kg` | `WeightKg` (inteiro em centésimos de kg) | `Decimal` de 2 casas no ORM; CHECK físico 0..99999 (= 0..999,99 kg) |
| `created_at`, `updated_at`, `server_updated_at` | DateTime(tz) | |
| `deleted_at` | DateTime(tz) | nulo |

### Índices

- `sets (user_id, exercise_id, weight_kg)` — RP
- `workouts (user_id, date)` — histórico (já coberto pelo único)
- `(user_id, server_updated_at)` em `exercises`, `workouts`, `sets` — pull do sync

> **Representação física no libSQL (ADR-10).** O libSQL é SQLite: não guarda fuso nem decimal exato.
>
> - **Datas e horas** (`DateTime(tz)` nas tabelas acima) usam o tipo `UTCDateTime`: texto UTC de largura fixa `YYYY-MM-DDTHH:MM:SS.ffffffZ` (`String(27)`). A ordem do texto é a ordem cronológica, o que o cursor do sync (`server_updated_at > cursor`) exige. Só aceita datetime com fuso e devolve aware em UTC.
> - **`weight_kg`** usa o tipo `WeightKg`: inteiro em centésimos de kg (50,25 kg → `5025`), exposto como `Decimal` de 2 casas (`ROUND_HALF_UP`; `float` é recusado). Mantém exatos o `ORDER BY weight_kg DESC` do RP e o índice. Em SQL cru, lembre que o valor está em centésimos.
> - **Foreign keys:** `PRAGMA foreign_keys=ON` em toda conexão (listener em `db.py` e no `env.py` do Alembic). O `libsql-server` já vem com FK ligada; a cascata foi testada nos dois. Ligar o PRAGMA só nas conexões de escrita foi avaliado e descartado (ADR-13).
> - **Erros de constraint:** o driver `libsql-experimental` levanta `ValueError` (ex.: `CHECK constraint failed: ck_sets_reps_range`), não `sqlalchemy.exc.IntegrityError`. Valide antes de gravar (sync) e não confie em `except IntegrityError`.
> - **Migrations** usam só tipos genéricos (`String(27)`, `Integer`), sem importar código do app, para o histórico não depender dele.

## Consultas calculadas

**Nome do treino (por dia):** séries não apagadas do treino → join exercício → ordenar por `exercise_order`, `set_number` → categorias distintas na ordem → formatar (ver `CONTRACT.md` §3).

**RP por exercício:** entre séries não apagadas do usuário, por `exercise_id`, escolher `ORDER BY weight_kg DESC, reps DESC, created_at ASC LIMIT 1` (ou `ROW_NUMBER()` com a mesma ordem). Devolver carga, reps e a data do treino.

**Sugestão de valores:** para cada exercício, as séries do treino mais recente (data < hoje) que contém esse exercício, ordenadas por `set_number`.

**Progressão por categoria (ADR-17):** calculada no cliente (`web/src/domain/performance.ts`) a partir das séries ativas e das datas dos treinos, por período (30 dias, 90 dias, Tudo). **Nada é gravado**: sem tabela, coluna, migration ou rota. Fórmula e fixture compartilhada (`shared/fixtures/category_progress.json`) em `docs/specs/desempenho-categorias.md`.

**Novo RP no ato do registro:** também só no cliente (`web/src/domain/recordEvents.ts`), derivado de `sets`; não é persistido. Ver `docs/specs/aviso-novo-rp.md`.

## Edição retroativa (ADR-16)

Editar ou apagar séries de dias passados altera **apenas linhas `sets`** (`reps`, `weight_kg`, `set_number`, `updated_at`, `deleted_at`). Regras do modelo:

- `updated_at` de qualquer escrita local é `max(agora, anterior + 1 ms)`.
- Apagar uma série é lógico (`deleted_at`); as seguintes do exercício são renumeradas (`set_number − 1`), mantendo 1..n.
- A linha `workouts` **não** é apagada quando o dia fica sem séries ativas; o dia some por não ter séries ativas. Nenhuma coluna ou constraint nova.
- Nome, categoria, ordem e data não são editáveis (ADR-05).

Detalhes do protocolo em `docs/SYNC.md`.

## Dexie (front)

Cada conta usa um banco `treino:account:<userId>`, com suas próprias séries, plano, outbox e metadados de sync (ADR-18). A versão 3 do banco `treino` separa o perfil salvo para iniciar offline dos dados legados pendentes de migração. Os IDs determinísticos de treinos e exercícios identificam as linhas da conta. As séries acompanham seus dois pais e somente entradas correspondentes da outbox são importadas. Se houver indícios de dados misturados, as linhas sem proprietário verificável e o plano legado ficam em quarentena local. O primeiro pull do novo banco começa sem cursor e reconcilia o histórico com o servidor.

```ts
// web/src/db/dexie.ts
db.version(1).stores({
  exercises: 'id, nameNorm, category, updatedAt, deletedAt',
  workouts:  'id, date, updatedAt, deletedAt',
  sets:      'id, workoutId, exerciseId, [workoutId+exerciseOrder], updatedAt, deletedAt',
  outbox:    '++seq, entity, entityId',     // mudanças pendentes de envio
  meta:      'key'                            // cursor do sync, userId, etc.
})
```

### Dexie v2: tabela `plan` (ADR-12)

`SCHEMA_V1` fica intacto; `SCHEMA_V2` o repete e acrescenta a tabela local `plan`. Não há `upgrade()` de dados: as demais tabelas não mudam.

```ts
db.version(2).stores({
  ...SCHEMA_V1,
  plan: 'id, date, [date+exerciseOrder]'   // plano do dia, só no aparelho
})
```

`PlanRecord` (`web/src/db/types.ts`; não é `Syncable`, sem `deletedAt`):

| Campo | Tipo | Regra |
| --- | --- | --- |
| `id` | string | `${date}:${nameNorm}`; chave natural, impede duplicata no dia |
| `date` | `LocalDate` | data local do treino |
| `name` | string | como digitado, trim e espaços colapsados, até 80 caracteres |
| `nameNorm` | string | `normalize(name)` |
| `category` | `Category` | uma das 5 categorias |
| `exerciseOrder` | number | posição no dia, na mesma sequência dos slots de `sets` |
| `createdAt` | `Timestamp` | UTC ISO com ms |

Ciclo de vida e regras:

- **Criação:** `planExercise` (recusa nome vazio, duplicado no dia e mais de 20 exercícios no dia) e `repeatWorkout` (traz os exercícios de um treino anterior com a mesma regra de limite e duplicado, `docs/specs/repetir-ultimo-treino.md`). Nenhum toca `exercises`, `workouts` nem `sets`.
- **IDs:** o plano não guarda `exerciseId` nem `workoutId`. Os UUIDv5 são calculados só na primeira série registrada (`registerSet`), com `userId` e data/nome, como em `saveExercise`. Série continua UUIDv4.
- **Ordem:** `nextOrder = max(ordem de sets ativos do dia, ordem de plan do dia) + 1`; ao registrar a 1ª série, `sets.exerciseOrder` recebe a ordem do plano.
- **Saída do plano:** a 1ª série registrada remove a linha de `plan` na mesma transação; `undoRegisterSet` da 1ª série a devolve. `removePlanned` apaga a linha (Desfazer a recoloca).
- **Descarte:** `purgeStalePlan` apaga `date < hoje` ao abrir a tela Treino.
- **Logout e apagar conta:** `plan` é limpa junto com as demais tabelas.
- **Nunca na outbox:** nenhuma operação do plano enfileira mudança; o servidor não conhece a tabela.
- **Upgrade:** Dexie sobe de v1 para v2 sozinho; `db.on('versionchange')` fecha o banco e recarrega para não travar com aba antiga aberta.

Contrato completo: `docs/specs/treino-plano-antecipado.md`.

Campos no front em camelCase; a API usa snake_case. A conversão fica em `web/src/api/mappers.ts`.
