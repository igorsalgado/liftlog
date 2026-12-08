# Estratégia de testes

| Camada | Ferramenta | O que cobre |
| --- | --- | --- |
| Domínio back | pytest | `workout_title`, `records`, `export_md`, `ids` com `shared/fixtures/` |
| API | pytest + httpx `AsyncClient` | Rotas, auth, sync, isolamento, rate limit |
| Domínio front | Vitest | `domain/*`, `export/markdown.ts` com `shared/fixtures/` |
| Dados front | Vitest + `fake-indexeddb` | Repositórios Dexie |
| Sync front | Vitest + MSW | Outbox, lotes, idempotência, 401 |
| Ponta a ponta | Playwright (viewport 390×844) | Fluxo do usuário com `dev-login` |

## Banco nos testes

- Os testes rodam no container `api` do Docker Compose (ADR-09). Os de integração (`@pytest.mark.integration`) só rodam com `TEST_LIBSQL_URL` definida, apontando para o serviço `db` (`http://db:8080`).

- Cada sessão de pytest usa um banco libSQL descartável: arquivo temporário via `sqlite+libsql:///tmp/test-<uuid>.db` (mais rápido) ou o servidor do compose/CI (`libsql-server`) para testes de integração. Migrations aplicadas no início (`alembic upgrade head`), transação com rollback por teste.
- O CI (`.github/workflows/ci.yml`) roda os mesmos alvos `make` em container no runner Linux (ADR-09): job `backend` (`lint-api`, `test-api` com integração contra o serviço `db`, `migrate` em banco limpo) e job `frontend` (`lint-web`, `test-web`, `build`).
- O job `deploy.yml` roda a suíte de API também contra um banco Turso de staging antes das migrations de produção (protege contra diferenças do dialeto).

## Fixtures compartilhadas (`shared/fixtures/`)

| Arquivo | Uso |
| --- | --- |
| `ids.json` | UUIDv5 de exercícios e treinos + `normalize` |
| `workouts_2026-12-07.json` | Treino real; título e RP |
| `workouts_multi.json` | 3 dias; RP batido e não batido; carga decimal; `|` no nome |
| `export_*.md` | Saída esperada byte a byte (gerada por `docs/reference/export_reference.py`) |

Para regenerar depois de uma mudança aprovada no formato:

```bash
python docs/reference/export_reference.py shared/fixtures/workouts_multi.json 2026-12-07 7 > shared/fixtures/export_multi_days7.md
```

## Testes obrigatórios de isolamento

Para cada rota com dados: criar usuário A e B, popular A, chamar como B → nada de A aparece; tentar alterar ID de A como B → `404` ou `rejected: foreign_owner`.
