# LiftLog

[![ci](https://github.com/igorsalgado/liftlog/actions/workflows/ci.yml/badge.svg)](https://github.com/igorsalgado/liftlog/actions/workflows/ci.yml)

PWA mobile-first para registrar treinos de academia em poucos toques, consultar histórico e recordes pessoais e exportar o treino em Markdown para analisar no Claude. Funciona offline. Login só com Google.

**Produção:** https://meu-liftlog.vercel.app

<p align="center">
  <img src="docs/images/login.jpg" alt="Tela de login com o botão do Google" width="200">
  <img src="docs/images/treino.jpg" alt="Tela Treino com os exercícios do dia" width="200">
  <img src="docs/images/rp.jpg" alt="Tela RP com o ranking de desempenho por categoria" width="200">
</p>
<p align="center">
  <img src="docs/images/historico.jpg" alt="Tela Histórico com um treino aberto" width="200">
  <img src="docs/images/exportar.jpg" alt="Tela Exportar com a prévia do Markdown" width="200">
</p>

## Funcionalidades

- **Treino:** registra série a série (reps × kg), com a carga da série anterior já preenchida. Dá para planejar os exercícios do dia antes de começar e repetir o último treino com um toque.
- **Novo RP:** ao bater o recorde de carga de um exercício, o app avisa e mostra quanto a categoria evoluiu nos últimos 90 dias.
- **Histórico:** treinos por período (7 dias, 30 dias, tudo), com edição e remoção de séries e opção de desfazer.
- **RP e Desempenho:** recordes pessoais por exercício e um ranking das categorias (Pernas, Peito, Ombro, Braço, Costas) pela progressão de força estimada.
- **Exportar:** gera o treino em Markdown (hoje, 3 ou 7 dias) para compartilhar, copiar ou baixar.
- **Offline:** tudo fica no celular (IndexedDB) e sincroniza quando a conexão volta.
- **Instalável:** PWA com ícone na tela inicial.

> Para trocar o nome do app, mude `DEFAULT_APP_NAME` em `web/src/config.ts` e `app_name` em `backend/app/config.py`.

## Stack

| Camada | Escolha |
| --- | --- |
| Front | Vue 3, Vite, TypeScript, Vue Router, Pinia, Vant 4, `vite-plugin-pwa`, Dexie |
| Back | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0, Alembic |
| Banco | Turso (libSQL) em todos os ambientes |
| Auth | Google Identity Services + JWT próprio em cookie |
| Infra | Vercel, GitHub Actions; Docker Compose só para desenvolvimento |

## Pré-requisitos

- Docker com Compose. Testes, lint, migrations e servidor de dev rodam em container (ADR-09); Python 3.12 e Node 24 vêm nas imagens (`.python-version` e `.nvmrc` registram as versões).
- `make` (no Windows: `winget install ezwinports.make`)

## Setup

```bash
cp .env.example .env   # opcional para o dev local; preencha GOOGLE_CLIENT_ID e JWT_SECRET quando chegar o login
make setup             # constrói as imagens de api e web
make dev               # sobe libSQL local, API (uvicorn --reload) e web (vite)
```

Com `make dev` rodando:

- App: http://localhost:5173
- API: http://localhost:8000/api/v1/health
- Banco libSQL: http://localhost:8080

Outros comandos (`make help` lista todos):

```bash
make test        # pytest + vitest, em container
make lint        # ruff, eslint, vue-tsc
make fmt         # ruff format + eslint --fix
make migration m="mensagem"
make migrate     # alembic upgrade head
make build       # build do front
make up / down   # stack em segundo plano / derrubar
```

## Estrutura

```
api/                 entrada da função Python na Vercel (importa backend/app)
backend/
  app/
    auth/            Google, sessão JWT, current_user
    core/            ids (UUIDv5), normalize
    models/          SQLAlchemy
    routers/         rotas finas
    services/        regras puras: sync, título do treino, RP, export
  alembic/           migrations
  tests/             pytest (inclui test_isolation.py)
web/
  public/            ícones e manifest
  src/
    api/             cliente HTTP e mappers camelCase ↔ snake_case
    components/
    composables/
    db/              Dexie
    domain/          regras de domínio em TS puro
    export/          gerador do .md
    router/
    stores/          Pinia
    views/           as telas (Treino, Histórico, RP, Exportar, Perfil, Login)
shared/fixtures/     casos que front e back precisam reproduzir
docs/                contrato, backlog e especificações
.github/workflows/   CI e deploy
```

## Documentação

Comece por `AGENTS.md`, depois `docs/CONTRACT.md` (fonte da verdade) e `docs/BACKLOG.md` (ordem de execução).

| Documento | Conteúdo |
| --- | --- |
| `docs/CONTRACT.md` | Escopo, regras de negócio, stack, arquitetura |
| `docs/BACKLOG.md` | Tarefas com critérios de aceite |
| `docs/API.md` | Rotas e schemas |
| `docs/DATA_MODEL.md` | Tabelas, IDs, Dexie |
| `docs/SYNC.md` | Protocolo offline |
| `docs/EXPORT.md` | Formato exato do `.md` |
| `docs/UI_SPEC.md` | Telas, tokens, componentes |
| `docs/TESTING.md` / `docs/DEPLOY.md` | Testes e publicação |
| `docs/DECISIONS.md` | ADRs |

## Fixtures

`shared/fixtures/export_*.md` são a saída esperada byte a byte, geradas por `docs/reference/export_reference.py`. O `.gitattributes` força LF; no Windows, compare sem `\r` ao rodar o script de referência pelo terminal.

## Licença

[MIT](LICENSE) © 2026 Igor Salgado
