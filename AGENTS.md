# AGENTS.md — Instruções para agentes de código

> Nome provisório do produto: **Treino**. Troque em um único lugar (`web/src/config.ts` → `APP_NAME` e `backend/app/config.py` → `app_name`) quando o nome final for escolhido.

## O que é o sistema

PWA mobile-first, multiusuário, para registrar treinos de academia em poucos toques, consultar histórico e recordes pessoais (RP) e exportar o treino em Markdown para análise no Claude. Funciona offline. Login **somente** com Google.

A pasta `docs/` fica no workspace local. Consulte o README, o código e os testes em um clone novo. Quando tiver a documentação local, leia os documentos nesta ordem antes de escrever código:

1. `docs/CONTRACT.md` — escopo, regras de negócio, stack e decisões (fonte da verdade)
2. `docs/BACKLOG.md` — a ordem de execução, tarefa por tarefa
3. O documento específico da tarefa em andamento:
   - `docs/API.md` (rotas e schemas)
   - `docs/DATA_MODEL.md` (tabelas, IDs, Dexie)
   - `docs/SYNC.md` (protocolo offline)
   - `docs/EXPORT.md` (formato exato do `.md`)
   - `docs/UI_SPEC.md` (5 telas, tokens, componentes)
   - `docs/TESTING.md` e `docs/DEPLOY.md`
4. `docs/DECISIONS.md` — por que as coisas são como são. Não reverta uma decisão sem registrar uma nova ADR.

## Stack (não troque sem ADR)

| Camada | Escolha |
| --- | --- |
| Front | Vue 3 (Composition API, `<script setup lang="ts">`), Vite, TypeScript, Vue Router, Pinia |
| UI | Vant 4 |
| PWA | `vite-plugin-pwa` (Workbox), `registerType: 'prompt'` |
| Dados no celular | Dexie (IndexedDB) |
| Back | Python 3.12, FastAPI, Pydantic v2, pydantic-settings |
| ORM / migrations | SQLAlchemy 2.0 (estilo 2.0, tipado) + Alembic |
| Banco | Turso (libSQL) em todos os ambientes, via `sqlalchemy-libsql` |
| Auth | Google Identity Services (front) + `google-auth` (back) + JWT próprio em cookie |
| Infra | Vercel (front estático + função Python), GitHub Actions, Docker Compose só para dev |

## Comandos

Tudo roda em container (ADR-09): o `make` só embrulha `docker compose`. No host bastam `make` e Docker.

```bash
make setup        # docker compose build (imagens de api e web com as dependências)
make dev          # sobe db (libsql-server) + api (uvicorn --reload) + web (vite) em primeiro plano
make up / down    # o mesmo em segundo plano, esperando a api ficar saudável / derruba tudo
make test         # pytest (inclusive integração contra o db) + vitest
make lint         # ruff check, ruff format --check, eslint, vue-tsc
make fmt          # ruff format + ruff check --fix + eslint --fix
make migration m="mensagem"   # alembic revision --autogenerate
make migrate      # alembic upgrade head na DATABASE_URL do container
make build        # build do front
```

Rode `make lint test` antes de considerar qualquer tarefa pronta.

- Nunca rode `pip`, `pytest`, `npm` ou `alembic` direto no host; use os alvos acima ou `docker compose run --rm api|web <comando>`.
- Não escreva scripts nem caminhos específicos de Windows. No Git Bash, argumentos que começam com `/` viram caminho do Windows: evite-os nas receitas do Makefile (ou use `MSYS_NO_PATHCONV=1` num comando avulso).
- Depois de mudar `package.json` ou `requirements*.txt`, rode `make setup` (ou `make dev`, que reconstrói e renova o volume do `node_modules`).

## Regras invioláveis

1. **Isolamento entre usuários.** Toda query de domínio filtra por `user_id` vindo de `Depends(current_user)`. Nunca aceite `user_id` no corpo ou na query string. ID de outro usuário → `404`. Cada rota nova ganha um teste em `backend/tests/test_isolation.py`.
2. **Nada de SQLite em arquivo dentro da Vercel.** O filesystem é somente leitura. Use sempre `DATABASE_URL` (Turso).
3. **IDs gerados no cliente.** Exercícios e treinos usam UUIDv5 determinístico; séries usam UUIDv4. Regras em `docs/DATA_MODEL.md`. O servidor nunca troca um ID.
4. **Regras de domínio duplicadas são testadas com as mesmas fixtures.** Nome do treino, RP e export `.md` existem no front (offline) e no back. Os dois lados devem passar nos casos de `shared/fixtures/`.
5. **Service worker não guarda dados da API.** Só o app shell e fontes. Dados offline vivem no Dexie.
6. **Sem segredos no código.** Tudo via variáveis de ambiente (`.env.example` lista todas). `VITE_*` é público; nunca coloque segredo em `VITE_*`.
7. **Sem dependências novas sem motivo.** Se precisar, justifique no PR.
8. **Texto da interface em pt-BR.** Código, nomes de arquivos, variáveis e commits em inglês.

## Convenções

- **Python:** ruff (lint + format), type hints em tudo, funções de serviço puras quando possível (`services/` não conhece FastAPI). Routers finos.
- **SQLAlchemy:** `Mapped[...]`/`mapped_column`, sessões por request (`Depends(get_session)`), sem lazy loading implícito em rotas (use `selectinload`).
- **Alembic:** toda mudança de modelo gera migration. `render_as_batch=True`. Nunca edite migration já aplicada em produção.
- **Vue:** componentes em PascalCase, composables `useX`, lógica de domínio em `web/src/domain/` (TS puro, testável sem DOM). Componha as telas com componentes de responsabilidade clara. Reaproveite os componentes de interface quando dois fluxos usam os mesmos campos ou ações.
- **Datas:** o cliente envia a data local `YYYY-MM-DD` do treino. Timestamps em UTC ISO 8601 com milissegundos.
- **Commits:** Conventional Commits (`feat:`, `fix:`, `chore:`, `test:`, `docs:`).
- **Branches:** `feat/<tarefa-do-backlog>`; um PR por tarefa do backlog, citando o ID (ex.: `B-07`).

## Definição de pronto (por tarefa)

- [ ] Critérios de aceite da tarefa em `docs/BACKLOG.md` atendidos
- [ ] Testes novos cobrindo o comportamento (inclusive isolamento, se tocar dados)
- [ ] `make lint test` verde
- [ ] Migration criada se o modelo mudou
- [ ] Docs atualizados se o contrato mudou (API, modelo, formato de export)
- [ ] Nenhum `TODO` sem tarefa correspondente no backlog

## Passos que exigem humano

Marcados como **[HUMANO]** em `docs/BACKLOG.md` e `docs/DEPLOY.md`: criar o cliente OAuth no Google Cloud, criar o banco e o token no Turso, criar o projeto e o token na Vercel e cadastrar os segredos no GitHub. Quando chegar nesses passos, pare e peça os valores; não invente.
