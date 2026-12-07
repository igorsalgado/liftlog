# Modelo de dados

## Princípios

- Uma série é uma linha. Nome do treino e RP são calculados, nunca gravados.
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

### `sets`

| Coluna | Tipo | Regras |
| --- | --- | --- |
| `id` | String(36) PK | UUIDv4 |
| `user_id` | FK `users.id` ON DELETE CASCADE | redundante de propósito: filtro barato e isolamento |
| `workout_id` | FK `workouts.id` ON DELETE CASCADE | |
| `exercise_id` | FK `exercises.id` | |
| `exercise_order` | Integer | posição do exercício no treino (0, 1, 2…) |
| `set_number` | Integer | 1, 2, 3… dentro do exercício |
| `reps` | Integer | CHECK 1..999 |
| `weight_kg` | Numeric(6,2) | CHECK 0..999.99 |
| `created_at`, `updated_at`, `server_updated_at` | DateTime(tz) | |
| `deleted_at` | DateTime(tz) | nulo |

### Índices

- `sets (user_id, exercise_id, weight_kg)` — RP
- `workouts (user_id, date)` — histórico (já coberto pelo único)
- `(user_id, server_updated_at)` em `exercises`, `workouts`, `sets` — pull do sync

> Observação: o libSQL é SQLite; `Numeric` é guardado como REAL/TEXT. Converter para `Decimal` na camada de schema e arredondar a 2 casas.

## Consultas calculadas

**Nome do treino (por dia):** séries não apagadas do treino → join exercício → ordenar por `exercise_order`, `set_number` → categorias distintas na ordem → formatar (ver `CONTRACT.md` §3).

**RP por exercício:** entre séries não apagadas do usuário, por `exercise_id`, escolher `ORDER BY weight_kg DESC, reps DESC, created_at ASC LIMIT 1` (ou `ROW_NUMBER()` com a mesma ordem). Devolver carga, reps e a data do treino.

**Sugestão de valores:** para cada exercício, as séries do treino mais recente (data < hoje) que contém esse exercício, ordenadas por `set_number`.

## Dexie (front)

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

Campos no front em camelCase; a API usa snake_case. A conversão fica em `web/src/api/mappers.ts`.
