# API — `/api/v1`

Formato JSON, snake_case. Datas `YYYY-MM-DD`; timestamps UTC ISO 8601 com milissegundos (`2026-12-07T21:15:03.120Z`). O OpenAPI gerado (`/api/v1/docs`) só fica ligado fora de produção.

## Convenções

- **Conta esperada:** rotas autenticadas aceitam `X-Expected-User: <id>`. Se a conta da sessão for diferente, retornam `401 not_authenticated` antes de acessar dados. O header apenas confirma a conta que o cliente espera e pode ser omitido por clientes antigos.
- **Sessão:** cookie `session` (JWT HS256, `Max-Age` = `SESSION_DAYS`, padrão 30 dias, `HttpOnly`, `Secure` fora de `development`, `SameSite=Lax`, `Path=/api`). `JWT_SECRET` real é obrigatório em `preview` e `production` (o app não sobe sem ele); em `development`, vazio gera um segredo efêmero com aviso no log.
- **Escrita:** rotas `POST`, `PUT`, `PATCH`, `DELETE` exigem o header `X-Requested-With: treino` (inclusive `/auth/*`). Sem ele, ou com outro valor → `403 csrf_header_missing`. A checagem roda antes da validação do corpo.
- **Limite de escrita:** 60 requisições por minuto **por usuário** (`RATE_LIMIT_PER_MINUTE`), em janela deslizante, nas rotas de escrita que exigem sessão: `POST /sync` e `DELETE /me`. Passou do limite → `429 rate_limited` com o header `Retry-After: <segundos>` (inteiro, no mínimo 1); requisições recusadas não contam, então esperar esse tempo basta. A contagem é por usuário (vários aparelhos dividem a cota) e roda depois do CSRF e antes de qualquer consulta ao banco. Leituras (`GET`) e `/auth/*` não são limitadas: o login exige um ID token válido do Google, e limitar por IP atrás do proxy da Vercel não é confiável. **Limitação:** o contador vive na memória de cada instância (ADR-11), então o teto real é por instância; é proteção contra cliente em laço, não contra ataque.
- **Headers de segurança** em toda resposta da API (inclusive erros): `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (omitido apenas em `/api/v1/docs`, que só existe fora de produção), `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` e, fora de `development`, `Strict-Transport-Security: max-age=31536000`. A CSP do SPA (que libera o `accounts.google.com` para o GIS) é servida pela Vercel junto do front: está em `vercel.json` (`docs/DEPLOY.md`).
- **Logs sem PII:** só IDs de usuário e códigos de erro; nunca e-mail, nome, token, cookie ou corpo de requisição. `JWT_SECRET` e `TURSO_AUTH_TOKEN` são `SecretStr` e aparecem mascarados em qualquer `repr`.
- **Erros:** `{"detail": "mensagem em pt-BR", "code": "snake_case"}`.

| Status | `code` exemplos |
| --- | --- |
| 400 | `validation_error`, `invalid_period` |
| 401 | `not_authenticated`, `session_expired`, `invalid_google_token` |
| 403 | `email_not_allowed`, `csrf_header_missing` |
| 404 | `not_found` (inclusive recurso de outro usuário e rota inexistente) |
| 405 | `method_not_allowed` |
| 400 | `batch_too_large` (`POST /sync` com mais de 500 linhas) |
| 409 | `conflict` |
| 429 | `rate_limited` (60 req/min por usuário nas rotas de escrita; header `Retry-After`) |
| 500 | `internal_error` (falha inesperada; nada é gravado) |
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

Com `X-Expected-User`, uma sessão válida de outra conta recebe `401 not_authenticated` e o cookie fica ativo. Sessões ausentes ou inválidas continuam recebendo `204`.

### `GET /me` → `{ "id", "email", "name", "picture_url" }`

### `DELETE /me` → `204`

Apaga o usuário e tudo dele numa única exclusão: a cascata do banco (`ON DELETE CASCADE`, `PRAGMA foreign_keys=ON`) remove exercícios, treinos e séries. Limpa o cookie `session` com os mesmos atributos do logout. Exige sessão e o header de CSRF, e conta no limite de escrita. Não há desfazer. Depois disso, o cookie antigo recebe `401 not_authenticated` (o usuário não existe mais) e um novo login com a mesma conta Google cria um usuário novo e vazio. O corpo e a query string são ignorados: o alvo é sempre o usuário da sessão. Falha inesperada → `500 internal_error`, com rollback.

### `GET /me/export` → `200 application/json`

Exportação completa dos dados do usuário (LGPD, portabilidade). Exige sessão.

```json
{
  "user": { "id": "uuid", "email": "a@b.com", "name": "Igor", "picture_url": "https://…",
            "created_at": "ts" },
  "exercises": [ExerciseRow],
  "workouts": [WorkoutRow],
  "sets": [SetRow]
}
```

- **Inclui tudo que o usuário possui, também as linhas apagadas** (`deleted_at` preenchido): é uma exportação completa, e o formato é o mesmo de `/sync` (sem `user_id` nem `server_updated_at`; timestamps UTC com milissegundos; `weight_kg` número JSON). Quem quiser só o ativo filtra `deleted_at == null`.
- Ordem estável: exercícios por criação, treinos por data, séries por treino, ordem do exercício e número da série.
- Resposta com `Content-Disposition: attachment; filename="treino-dados.json"` e `Cache-Control: no-store`. Montada inteira na memória (sem paginação): suficiente para o volume de um usuário.
- Não conta no limite de escrita (é `GET`).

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

`cursor` é `null` no primeiro sync e, depois, o valor opaco devolvido pelo servidor (UTC com microssegundos). Máximo de 500 linhas somadas por requisição (o cliente fatia); acima disso → `400 batch_too_large` e nada é aplicado. Cursor mal formado → `400 validation_error` (`field: "cursor"`).

**Cada linha é validada sozinha.** Uma linha inválida vai para `rejected` e as válidas do mesmo lote são aplicadas. Regras por linha:

- timestamps com fuso, entre os anos 1970 e 2999;
- IDs em UUID minúsculo com hífens;
- inteiros estritos (nada de `"10"`, `10.0` ou `true`);
- `exercise_order` de 0 a 9999, `set_number` de 1 a 99, `reps` de 1 a 999;
- `weight_kg` de 0 a 999,99, com no máximo 2 casas;
- `name` com 1 a 80 caracteres após trim, e forma normalizada não vazia, de no máximo 80.

Campos extras, como `user_id`, são ignorados: a linha vai sempre para o usuário da sessão.

Saída `200`:

```json
{
  "cursor": "2026-12-07T21:15:03.120Z",
  "changes": { "exercises": [...], "workouts": [...], "sets": [...] },
  "rejected": [ { "entity": "sets", "id": "uuid", "code": "foreign_owner" } ],
  "has_more": false
}
```

- `rejected[].entity` ∈ `exercises | workouts | sets`; `id` é `null` quando a linha não tem id legível; `code` ∈ `validation_error | invalid_id | foreign_owner`.
- Linhas devolvidas não trazem `user_id` nem `server_updated_at`; timestamps em UTC com milissegundos e `Z`; `weight_kg` é número JSON; linhas apagadas (`deleted_at`) também vêm no pull.
- Falha inesperada no banco → `500 internal_error`, com rollback total.

Regras completas em `docs/SYNC.md`.

### `GET /exercises?q=sup&today=2026-12-08`

```json
[ { "id": "uuid", "name": "Supino reto", "category": "peito",
    "last_sets": [ { "set_number": 1, "reps": 6, "weight_kg": 30.0 } ],
    "last_date": "2026-12-07" } ]
```

- `q` (opcional, até 200 caracteres) filtra por `name_norm` contendo `normalize(q)` (caixa, acentos e espaços); `%` e `_` valem literalmente. `q` vazio ou em branco lista todos.
- `today` (opcional, `YYYY-MM-DD`, data local do cliente): `last_sets`/`last_date` vêm do treino mais recente com o exercício e data `< today`, ou seja, o "da última vez" que a tela de treino mostra. Sem `today`, do treino mais recente de qualquer data. Sem treino anterior: `last_sets: []` e `last_date: null`.
- Ordem: uso mais recente primeiro (qualquer data, inclusive hoje); empate e nunca usados por `name_norm`, nunca usados por último.

### `GET /workouts?from=2026-12-01&to=2026-12-07&today=2026-12-07`

```json
[ { "id": "uuid", "date": "2026-12-07", "title": "Treino de peito, ombro e braço",
    "exercise_count": 7, "set_count": 20,
    "exercises": [ { "exercise_id": "uuid", "name": "Supino inclinado", "category": "peito",
                     "sets": [ { "set_number": 1, "reps": 12, "weight_kg": 20.0 } ] } ] } ]
```

- Janela inclusiva. Sem `to`: `today` (ou a data UTC do servidor, se `today` faltar). Sem `from`: `to - 29 dias` (30 dias contando as pontas).
- `from > to` ou mais de 366 dias contando as pontas → `400 invalid_period` (366 passa, 367 não). Isso inclui `from` no futuro sem `to`.
- Datas malformadas → `400 validation_error` com o campo (`from`, `to` ou `today`), sem ecoar o valor. Formato estrito `YYYY-MM-DD`, ano entre 1970 e 2999.
- Mais recente primeiro; exercícios por `exercise_order`, séries por `set_number`.
- Séries apagadas, de exercícios apagados ou de treinos apagados não entram; treino sem nenhuma série ativa é omitido. A categoria é a atual do exercício.

### `GET /records`

```json
[ { "category": "braco",
    "items": [ { "exercise_id": "uuid", "name": "Tríceps francês polia",
                 "weight_kg": 41.0, "reps": 12, "date": "2026-12-07" } ] },
  { "category": "costas", "items": [] } ]
```

- Sempre as 5 categorias, na ordem fixa. Mesmas exclusões de `/workouts`.
- RP de cada exercício: maior carga; empate por mais repetições, depois a mais antiga (data do treino, `created_at`, `id`).
- Itens por carga decrescente, depois repetições decrescentes, depois `name_norm`.

As três rotas exigem sessão (`401 not_authenticated`), nunca recebem `user_id` e devolvem `weight_kg` como número JSON.

### `GET /export?days=1&today=2026-12-07`

`days` ∈ {1, 3, 7}. `today` é a data local do cliente (obrigatória, pois o servidor não sabe o fuso). Saída `200 text/markdown; charset=utf-8` com `Content-Disposition: attachment; filename="treino-2026-12-07.md"` (com `days` 3 ou 7 o nome segue `docs/EXPORT.md`: `treinos-2026-12-01_07.md`). `days` fora de {1, 3, 7} ou `today` ausente/inválido → `400 validation_error`. Formato exato em `docs/EXPORT.md`.

### `GET /health` → `{ "status": "ok", "db": "ok", "version": "<git sha>" }` (sem auth). `db: "error"` e `503` se o `SELECT 1` falhar.
