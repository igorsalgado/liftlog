# LiftLog

[![ci](https://github.com/igorsalgado/liftlog/actions/workflows/ci.yml/badge.svg)](https://github.com/igorsalgado/liftlog/actions/workflows/ci.yml)

PWA mobile-first para registrar treinos de academia em poucos toques, consultar histórico e recordes pessoais e exportar o treino em Markdown para analisar no Claude. Funciona offline. Login só com Google.

**Produção:** https://meu-liftlog.vercel.app

## Funcionalidades

- **Treino:** registra série a série (reps × kg), com a carga da série anterior já preenchida. Dá para planejar os exercícios do dia, repetir o treino de três dias atrás com um toque ou escolher outro treino do histórico.
- **Novo RP:** ao bater o recorde de carga de um exercício, o app avisa e mostra quanto a categoria evoluiu nos últimos 90 dias.
- **Histórico:** treinos por período (7 dias, 30 dias, tudo), com edição do nome do exercício, remoção e edição de séries e opção de desfazer.
- **RP e Desempenho:** recordes pessoais por exercício e um ranking pela progressão de força estimada em Bíceps, Tríceps, Ombro, Costas, Quadríceps, Posterior de coxa, Glúteos, Panturrilhas e Peito.
- **Exportar:** gera o treino em Markdown (hoje, 3, 7, 30 ou 90 dias) para compartilhar, copiar ou baixar.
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

## MCP para consulta de treinos e envio de sugestões

O endpoint de produção é `https://meu-liftlog.vercel.app/api/v1/mcp`. Ele usa MCP Streamable HTTP e publica a ferramenta de leitura `list_workouts`. Informe `from` e `to` em `AAAA-MM-DD`, com datas inclusivas e o mesmo limite de 366 dias da API. O resultado contém `request_id` e `workouts`, com datas, exercícios, categorias, séries, repetições e cargas em kg.

### Conectar no Claude

1. Em **Conectores → Adicionar conector personalizado**, informe o nome **LiftLog** e a URL HTTPS do MCP.
2. Entre com Google no LiftLog e confira o destino e a conta na tela de autorização. Selecione **Autorizar acesso**. Para receber propostas, marque **Permitir que o conector envie rascunhos de treino** quando a opção aparecer.
3. Peça ao Claude para chamar `list_workouts` com as datas de dois treinos já sincronizados. Confira os resultados no histórico do LiftLog.
4. Agende uma execução de teste no próprio cliente. Peça para incluir o `request_id` no resumo e confira se a execução feita em segundo plano gerou uma nova chamada. Para validar a renovação, rode também depois de o primeiro token expirar.

Para a rotina semanal, use uma instrução como:

> Consulte os treinos das duas últimas semanas completas no LiftLog. Compare a frequência e a evolução de carga e repetições por exercício e entregue um resumo.

Cada conta tem uma conexão ativa. Autorizar outra conexão e concluir sua vinculação substitui a anterior. Para revogar, vá a **Perfil → Integrações → Revogar acesso**.

### Enviar um treino para revisão

Conexões existentes mantêm acesso ao histórico com `workouts:read`. Para habilitar o envio, reconecte o cliente e autorize explicitamente `workout_drafts:write`. Depois, a ferramenta `create_workout_draft` aceita uma proposta estruturada:

```json
{
  "schema_version": 1,
  "idempotency_key": "peito-triceps-2026-12-14",
  "name": "Peito e tríceps",
  "suggested_date": "2026-12-14",
  "note": "Mantenha a faixa de repetições da última sessão.",
  "exercises": [
    {
      "name": "Supino reto",
      "category": "peito",
      "target": { "sets": 3, "reps_min": 8, "reps_max": 10, "weight_kg": 60 }
    },
    { "name": "Tríceps na polia", "category": "triceps" }
  ]
}
```

O retorno traz `draft_id`, `status`, `source` e `created_at`. Reutilize a mesma chave ao repetir a mesma proposta. Use outra chave para conteúdo diferente. Cada proposta comporta de um a 20 exercícios distintos. Data, nota, metas e carga são opcionais. A carga em kg aceita zero a 999,99 e até duas casas decimais. As metas aceitam de uma a dez séries e de uma a 999 repetições.

Na aba **Treino**, abra **Revisar treino** ou escolha a proposta em **Sugestões e agendados**. Confira o plano e use **Ajustar treino** para editar nome, ordem ou metas. A data pode ser alterada na revisão. A aprovação exige conexão e reserva uma proposta automática por data. O LiftLog preserva os exercícios manuais e mostra as metas junto aos exercícios correspondentes. As séries registradas alimentam o histórico, os recordes, o Markdown e a próxima consulta do agente. Revogar o conector mantém as propostas já recebidas na conta.

Em treinos manuais e sugeridos, **Concluir treino** aparece abaixo de **+ Exercício** e **Planejar mais**. O botão exige uma série registrada. Para um treino sugerido, essa série precisa ser de um exercício do plano. Após salvar no aparelho, o fechamento offline sincroniza depois das séries. Um treino já concluído continua editável para correções.

### Configuração

O próprio LiftLog fornece OAuth com registro de clientes, autorização via Google, PKCE e renovação de tokens. O deploy aplica as migrações aditivas para escopos, propostas e conclusão de treinos. Elas preservam usuários, séries e treinos existentes. [Autorização do MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

| Variável | Uso |
| --- | --- |
| `MCP_ENABLED` | `false` desativa o conector. |
| `MCP_RESOURCE_URL` | URL canônica terminada em `/api/v1/mcp`. Obrigatória para ativar o conector em desenvolvimento ou prévia. |
| `MCP_REDIRECT_URIS` | URLs de callback OAuth autorizadas, separadas por vírgula. O padrão permite o callback do Claude. Para outro cliente, configure a URL exata indicada por ele. |

O domínio de produção do LiftLog já é o padrão em `ENV=production`. Em um ambiente com outra URL, configure também o login Google para essa origem. Em desenvolvimento, inicialize o esquema com `make migrate` e, se for testar o conector, configure `MCP_RESOURCE_URL=http://localhost:8000/api/v1/mcp` e a URL de callback do seu cliente. O endereço que o cliente remoto usa em produção precisa ser HTTPS.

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
