# LiftLog

[![ci](https://github.com/igorsalgado/liftlog/actions/workflows/ci.yml/badge.svg)](https://github.com/igorsalgado/liftlog/actions/workflows/ci.yml)

PWA mobile-first para registrar treinos de academia em poucos toques, consultar histórico e recordes pessoais e exportar o treino em Markdown para analisar no Claude. Funciona offline. Login só com Google.

**Produção:** https://meu-liftlog.vercel.app

## Funcionalidades

- **Treino:** registra série a série (reps × kg), com a carga da série anterior já preenchida. Dá para planejar os exercícios do dia antes de começar e repetir o último treino com um toque.
- **Novo RP:** ao bater o recorde de carga de um exercício, o app avisa e mostra quanto a categoria evoluiu nos últimos 90 dias.
- **Histórico:** treinos por período (7 dias, 30 dias, tudo), com edição e remoção de séries e opção de desfazer.
- **RP e Desempenho:** recordes pessoais por exercício e um ranking pela progressão de força estimada em Bíceps, Tríceps, Ombro, Costas, Quadríceps, Posterior de coxa, Glúteos, Panturrilhas e Peito.
- **Exportar:** gera o treino em Markdown (hoje, 3 ou 7 dias) para compartilhar, copiar ou baixar.
- **MCP:** disponibiliza a consulta de treinos sincronizados para agentes e rotinas agendadas, com acesso somente de leitura.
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

## MCP para consulta de treinos

O conector usa Streamable HTTP em `/api/v1/mcp`. A ferramenta `list_workouts` recebe `from` e `to` no formato `AAAA-MM-DD`, com as duas datas inclusivas e o mesmo limite de 366 dias da API. O resultado contém `request_id` e `workouts`, com datas, exercícios, categorias, séries, repetições e cargas em kg.

### Testar o conector em prévia

Em `ENV=preview`, o MCP serve dados fictícios por padrão. Use a URL HTTPS da prévia seguida de `/api/v1/mcp` no conector personalizado do seu cliente. A URL deve estar acessível para o serviço que executa a rotina.

1. Peça ao agente para chamar `list_workouts` de `2026-11-23` a `2026-12-06`. O resultado esperado é uma evolução no supino de 60 kg × 8 para 62,5 kg × 8.
2. Agende a mesma consulta uma vez e peça que o resumo inclua o `request_id`. Confira se o valor coincide com uma nova chamada nos logs da prévia no horário agendado.

Para testar localmente, configure `MCP_MODE=demo` no `.env`, suba `make dev` e use `http://localhost:8000/api/v1/mcp` com um cliente local.

### Habilitar o histórico real

Configure um provedor OAuth para conectores MCP com login via Google, Authorization Code com PKCE, registro de cliente compatível com o agente e renovação de acesso para execuções agendadas. O LiftLog publica os metadados do recurso e valida o token a cada requisição por introspecção. [Autorização do MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

No ambiente da API, configure:

| Variável | Valor |
| --- | --- |
| `MCP_MODE` | `oauth` |
| `MCP_RESOURCE_URL` | URL HTTPS exata do endpoint, por exemplo `https://meu-liftlog.vercel.app/api/v1/mcp` |
| `MCP_OAUTH_ISSUER` | URL do emissor OAuth |
| `MCP_INTROSPECTION_URL` | Endpoint HTTPS de introspecção (RFC 7662) |
| `MCP_INTROSPECTION_CLIENT_ID` | Identificador da credencial que o backend usa para introspecção |
| `MCP_INTROSPECTION_CLIENT_SECRET` | Segredo dessa credencial, configurado no servidor |

O provedor deve retornar `active`, `exp`, a audiência `aud` com a URL do MCP, o escopo `workouts:read` e a claim `google_sub`. Preencha `google_sub` no provedor com o identificador verificado da conta Google. O backend usa esse identificador para localizar uma conta já cadastrada no LiftLog. A integração reaproveita o esquema atual do Turso.

Depois de autorizar o conector, rode uma consulta manual e agende uma segunda execução para depois do vencimento do primeiro token. Isso verifica se o cliente renova o acesso automaticamente. Para o uso semanal, configure a rotina no cliente com uma instrução como:

> Consulte os treinos das duas últimas semanas completas no LiftLog. Compare a frequência e a evolução de carga e repetições por exercício e entregue um resumo.

Em produção, o MCP fica desabilitado até a configuração OAuth. Use `MCP_MODE=off` para desabilitá-lo em qualquer ambiente.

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
docs/                contrato, backlog e especificações no workspace local
.github/workflows/   CI e deploy
```

## Documentação

Comece por `AGENTS.md`. Em um workspace com a documentação local, consulte também `docs/CONTRACT.md` (fonte da verdade) e `docs/BACKLOG.md` (ordem de execução).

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

`shared/fixtures/export_*.md` guarda a saída esperada byte a byte. O script de referência fica em `docs/reference/export_reference.py` no workspace local. O `.gitattributes` força LF.

## Licença

[MIT](LICENSE) © 2026 Igor Salgado
