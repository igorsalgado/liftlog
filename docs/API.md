# API — `/api/v1`

Formato JSON, snake_case. Datas `YYYY-MM-DD`; timestamps UTC ISO 8601 com milissegundos (`2026-12-07T21:15:03.120Z`). O OpenAPI gerado (`/api/v1/docs`) só fica ligado fora de produção.

## Convenções

- **Sessão:** cookie `session` (JWT HS256, `Max-Age` = `SESSION_DAYS`, padrão 30 dias, `HttpOnly`, `Secure` fora de `development`, `SameSite=Lax`, `Path=/api`). `JWT_SECRET` real é obrigatório em `preview` e `production` (o app não sobe sem ele); em `development`, vazio gera um segredo efêmero com aviso no log.
- **Escrita:** rotas `POST`, `PUT`, `PATCH`, `DELETE` exigem o header `X-Requested-With: treino` (inclusive `/auth/*`). Sem ele, ou com outro valor → `403 csrf_header_missing`. A checagem roda antes da validação do corpo.
- **Erros:** `{"detail": "mensagem em pt-BR", "code": "snake_case"}`.

| Status | `code` exemplos |
| --- | --- |
| 400 | `validation_error`, `invalid_period` |
| 401 | `not_authenticated`, `session_expired`, `invalid_google_token` |
| 403 | `email_not_allowed`, `csrf_header_missing` |
| 404 | `not_found` (inclusive recurso de outro usuário e rota inexistente) |
| 405 | `method_not_allowed` |
| 409 | `conflict` |
| 429 | `rate_limited` (60 req/min por usuário nas rotas de escrita) |
| 503 | `google_not_configured` (`GOOGLE_CLIENT_ID` vazio: recusa o login em vez de pular a checagem de audiência) |

- **Validação Pydantic:** `422` do FastAPI é convertido para `400 validation_error` com `errors: [{"field": "credential", "code": "<tipo do pydantic>"}]`. O valor enviado nunca é ecoado.

## Schemas base

```jsonc
// Category
"braco" | "ombro" | "costas" | "pernas" | "peito"

// ExerciseRow
{ "id": "uuid", "name": "Supino reto", "category": "peito",
  "updated_at": "ts", "deleted_at": null }

// WorkoutRow
{ "id": "uuid", "date": "2026-12-07", "updated_at": "ts", "deleted_at": null }

// SetRow
{ "id": "uuid", "workout_id": "uuid", "exercise_id": "uuid",
  "exercise_order": 0, "set_number": 1, "reps": 12, "weight_kg": 20.0,
  "updated_at": "ts", "deleted_at": null }
```

## Rotas

### `POST /auth/google`

Entrada: `{ "credential": "<ID token do Google>" }`
Saída `200`: `Set-Cookie: session=…` e

```json
{ "user": { "id": "uuid", "email": "a@b.com", "name": "Igor", "picture_url": "https://…" } }
```

Erros: `401 invalid_google_token`, `403 email_not_allowed`.

### `POST /auth/dev-login` (só com `DEV_LOGIN_ENABLED=true`)

Entrada: `{ "email": "dev@example.com" }`. Cria sessão sem Google: e-mail normalizado (trim e minúsculas), `google_sub = "dev:<email>"`, `name` = parte local do e-mail; `ALLOWED_EMAILS` vale igual ao Google. A rota **não é registrada** quando a flag é falsa (`404`). Permitida em `preview` (CONTRACT §8.7); proibida em produção (o app falha ao subir se `ENV=production` e a flag for verdadeira).

### `POST /auth/logout` → `204`, apaga o cookie. Funciona sem sessão; exige o header de CSRF como qualquer `POST`.

### `GET /me` → `{ "id", "email", "name", "picture_url" }`

### `DELETE /me` → `204`. Apaga o usuário e tudo dele (cascata) e o cookie.

### `GET /me/export` → `200 application/json`

```json
{ "user": {…}, "exercises": [ExerciseRow], "workouts": [WorkoutRow], "sets": [SetRow] }
```

### `POST /sync`

Entrada:

```json
{
  "cursor": "2026-12-07T21:00:00.000Z",
  "changes": {
    "exercises": [ExerciseRow],
    "workouts": [WorkoutRow],
    "sets": [SetRow]
  }
}
```

`cursor` é `null` no primeiro sync. Máximo de 500 linhas somadas por requisição (o cliente fatia).

Saída `200`:

```json
{
  "cursor": "2026-12-07T21:15:03.120Z",
  "changes": { "exercises": [...], "workouts": [...], "sets": [...] },
  "rejected": [ { "entity": "sets", "id": "uuid", "code": "foreign_owner" } ],
  "has_more": false
}
```

Regras completas em `docs/SYNC.md`.

### `GET /exercises?q=sup`

```json
[ { "id": "uuid", "name": "Supino reto", "category": "peito",
    "last_sets": [ { "set_number": 1, "reps": 6, "weight_kg": 30.0 } ],
    "last_date": "2026-12-07" } ]
```

`q` filtra por `name_norm` contendo `normalize(q)`. Ordenado por uso mais recente.

### `GET /workouts?from=2026-12-01&to=2026-12-07`

```json
[ { "id": "uuid", "date": "2026-12-07", "title": "Treino de peito, ombro e braço",
    "exercise_count": 7, "set_count": 20,
    "exercises": [ { "exercise_id": "uuid", "name": "Supino inclinado", "category": "peito",
                     "sets": [ { "set_number": 1, "reps": 12, "weight_kg": 20.0 } ] } ] } ]
```

Mais recente primeiro. Sem `from`/`to`: últimos 30 dias. Janela máxima: 366 dias (`400 invalid_period`).

### `GET /records`

```json
[ { "category": "braco",
    "items": [ { "exercise_id": "uuid", "name": "Tríceps francês polia",
                 "weight_kg": 41.0, "reps": 12, "date": "2026-12-07" } ] },
  { "category": "costas", "items": [] } ]
```

Sempre as 5 categorias, na ordem fixa. Itens por carga decrescente.

### `GET /export?days=1&today=2026-12-07`

`days` ∈ {1, 3, 7}. `today` é a data local do cliente (obrigatória, pois o servidor não sabe o fuso). Saída `200 text/markdown; charset=utf-8` com `Content-Disposition: attachment; filename="treino-2026-12-07.md"`. Formato exato em `docs/EXPORT.md`.

### `GET /health` → `{ "status": "ok", "db": "ok", "version": "<git sha>" }` (sem auth). `db: "error"` e `503` se o `SELECT 1` falhar.
