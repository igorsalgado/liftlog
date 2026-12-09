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

## Ponta a ponta (Playwright)

`make e2e` sobe uma stack própria e descartável (perfil `e2e` do Compose: `db-e2e` em tmpfs, `api-e2e` com `DEV_LOGIN_ENABLED`, `web-e2e` com o Vite) e roda o Playwright no serviço `e2e`, que usa a imagem oficial `mcr.microsoft.com/playwright` (`web/Dockerfile.e2e`). Nada toca o banco do `make dev` nem depende do `.env`. Ao fim a stack é derrubada com os volumes, e o código de saída é o do Playwright.

- **Versão:** o `@playwright/test` do `web/package.json` e a tag da imagem (`ARG PLAYWRIGHT_VERSION` em `web/Dockerfile.e2e`) têm de ser a mesma versão; o build da imagem falha se divergirem. Para atualizar, troque os dois (`docker compose run --rm web npm i -D --save-exact @playwright/test@<versão>`).
- **Perfil do dispositivo:** Chromium, viewport 390×844, toque, `pt-BR`, fuso `America/Sao_Paulo` (`web/e2e/device.ts`). Sem service worker (o Vite de desenvolvimento não tem), então o modo avião é `context.setOffline(true)` e os testes carregam todas as telas antes de ficar offline (`warmUp`).
- **Isolamento:** cada teste entra por `/login?dev` com um e-mail único, então os testes não dependem uns dos outros. Rodam com 1 worker de propósito: com vários usuários sincronizando ao mesmo tempo o libSQL server estourou `TRANSACTION_TIMEOUT` e a api passou a responder 503 até ser reiniciada; com 1 worker, 36 execuções seguidas passaram.
- **Dados antigos:** os treinos passados são gravados pelo próprio repositório do app (`saveExercise`, via `import()` do módulo servido pelo Vite) e seguem pela outbox, como um registro real. Os testes preferem localizar por papel e rótulo (`getByRole`, `getByLabel`).
- **Relatórios:** `web/playwright-report` e `web/test-results` (traces e capturas das falhas); estão no `.gitignore`. O CI os anexa quando o job falha.
- **Rodar só um arquivo, com a stack já no ar:**

```bash
docker compose --profile e2e up -d --wait web-e2e
docker compose --profile e2e run --rm -T e2e npx playwright test performance
docker compose --profile e2e down --volumes --remove-orphans
```

| Arquivo (`web/e2e/`) | Tarefa | O que cobre |
| --- | --- | --- |
| `offline-sync.spec.ts` | B-22 e ADR-18 | Registro offline e sync, histórico e export iguais ao servidor, segundo aparelho e teste de troca de conta com pendências locais |
| `plan-offline.spec.ts` | B-34 | Plano offline (planejar, reordenar, remover) não muda export, histórico, RP, treino gravado nem o servidor; não gera pendência |
| `repeat-workout.spec.ts` | B-45 | Repetir último treino offline, Desfazer, "Outros treinos", duplicados |
| `new-record.spec.ts` | B-45 | "Novo RP!" com o % da categoria nos dois caminhos (série e OK do card), sem aviso em empate, primeira vez ou 0 kg |
| `edit-history.spec.ts` | B-45 | Editar e apagar série no Histórico offline, Desfazer, confirmação, sync e segundo aparelho |
| `performance.spec.ts` | B-45 | Ranking do Desempenho (exemplo do dono), chips de período, tabela, e o ranking mudando depois de registrar e de editar |
| `loading-performance.spec.ts` | Carregamento offline | Treino local com 0 e 20.000 séries anteriores enquanto `/me` e o sync aguardam, registro em modo avião e atualização do Histórico aberto durante o primeiro pull |

Os testes de carregamento anexam tempos em `loading-timings.json` ao relatório do Playwright. Use o mesmo navegador e ambiente para comparar execuções. Os testes verificam a ordem dos eventos e o resultado para a pessoa usuária. Os tempos de uma execução no Chromium emulado variam com o host e servem como diagnóstico.
