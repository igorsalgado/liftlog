# Contrato técnico — Treino (PWA)

Versão 1.0 · 2026-12-07 · Dono do produto: Igor Salgado

Este é o documento de referência. Os demais arquivos em `docs/` detalham partes dele; em caso de conflito, este vence e o outro deve ser corrigido.

## 1. Visão geral e escopo

PWA mobile-first para registrar treinos de academia em poucos toques, consultar histórico e recordes pessoais (RP) e exportar o treino em Markdown para analisar no Claude. Vários usuários, cada um com seus próprios dados. Login só com Google. Hospedado na Vercel. Funciona offline.

**Entra no MVP**

- Registro por exercício: categoria, número de séries, reps e carga por série
- Nome do treino gerado pelas categorias do dia
- Histórico, RP por categoria e export `.md` (hoje, 3 dias, 7 dias)
- Funcionamento offline com sincronização automática
- Conta: login Google, logout, apagar conta, exportar dados (LGPD)

**Entrou depois do MVP:** plano antecipado do treino (ADR-12), repetir o último treino, aviso "Novo RP!", edição de séries antigas pelo Histórico (ADR-16) e desempenho por categoria na tela RP (ADR-17). Specs em `docs/specs/`.

**Fora do MVP (o desenho já deixa espaço):** timer de descanso, registro por voz, coach com IA dentro do app (`/insights`), unidades além de kg.

## 2. As 5 telas

Uma tela de login e quatro telas principais ligadas por uma barra inferior fixa com 4 abas: **Treino, Histórico, RP, Exportar**. Detalhes visuais e de interação: `docs/UI_SPEC.md`.

| # | Tela | Rota | O que mostra | Ações |
| --- | --- | --- | --- | --- |
| 1 | Login | `/login` | Nome do app, frase curta, botão do Google | Entrar com Google |
| 2 | Treino | `/` | Título automático do treino de hoje, exercícios salvos e card do exercício atual | Categoria, séries −/+, reps e kg por série, OK, + Exercício, editar; planejar exercícios antes de treinar, repetir o último treino, expandir item e registrar série a série, Organizar (ADR-12) |
| 3 | Histórico | `/historico` | Treinos por dia com nome, nº de exercícios e séries | Filtro 7 dias / 30 dias / Tudo, expandir treino, editar ou apagar séries (ADR-16) |
| 4 | RP | `/rp` | Seção Desempenho (progressão por categoria) e um bloco por categoria com a maior carga de cada exercício, reps e data | Trocar o período do Desempenho; o restante é somente leitura |
| 5 | Exportar | `/exportar` | Prévia do `.md` e nome do arquivo | Hoje / 3 dias / 7 dias, Compartilhar, Copiar, Baixar |

## 3. Regras de negócio

- **Categorias (ordem fixa):** Braço, Ombro, Costas, Pernas, Peito. Valores internos: `braco`, `ombro`, `costas`, `pernas`, `peito`.
- **Exercício:** pertence a um usuário, tem nome e categoria. O nome é único por usuário, comparado de forma normalizada (minúsculas, sem acento, espaços colapsados).
- **Treino:** um por usuário por data local. É criado implicitamente quando a primeira série do dia é salva.
- **Nome do treino:** "Treino de " + categorias distintas do dia, em minúsculas, na ordem em que apareceram pela primeira vez (por `exercise_order`), unidas por ", " e " e " antes da última. Ex.: "Treino de peito, ombro e braço". Sem séries: "Treino de hoje".
- **Plano do dia (ADR-12):** exercícios adicionados antes de terem séries. Vivem só no aparelho (tabela Dexie `plan`), não sincronizam e não entram em nome do treino persistido, histórico, RP, contagens nem export. O nome do treino mostrado na tela Treino inclui as categorias dos planejados (prévia). O treino continua sendo criado na primeira série registrada. Planejado e dia com séries compartilham o limite de 20 exercícios por dia e a chave de nome normalizado (sem duplicata). "Repetir o último treino" traz para o plano os exercícios do treino anterior mais recente (ou de outro dos 5 últimos, por nome), com a mesma regra de limite e duplicado, sem copiar séries. Contratos: `docs/specs/treino-plano-antecipado.md` e `docs/specs/repetir-ultimo-treino.md`.
- **Card novo:** abre com a categoria do último exercício salvo no dia (ou Peito se for o primeiro) e 3 séries.
- **Preenchimento:** ao digitar na série 1, o valor é copiado para as séries abaixo que o usuário ainda não editou. Se o exercício já foi feito antes, as séries do último treino aparecem como placeholder.
- **OK:** salva apenas as séries com reps > 0 e carga ≥ 0 preenchidas. Exige nome do exercício.
- **RP de um exercício:** a série de maior carga; empate → mais reps; empate → a mais antiga.
- **RP batido num dia:** a carga máxima do exercício naquele dia é estritamente maior que a de qualquer dia anterior (o primeiro registro de um exercício conta como RP).
- **Aviso "Novo RP!" (só no cliente):** ao registrar uma série ou salvar o card, a série avisa se a carga é **estritamente maior** que todas as anteriores do exercício (dias anteriores e séries anteriores do mesmo dia) e essa maior carga é > 0. Empate, primeira vez do exercício e 0 kg não avisam; edições pelo Histórico e o sync também não. O flash mostra a progressão da categoria nos últimos 90 dias. Contrato: `docs/specs/aviso-novo-rp.md`.
- **Progressão por categoria (calculada, nunca gravada; ADR-17):** para cada exercício com ao menos 2 sessões comparáveis no período, ganho = `ln(e1RM da última sessão / e1RM da primeira)` (Epley, séries de 1 a 12 reps e kg > 0), limitado a `±ln 1,5`; a categoria soma `ganho × peso`, onde o peso é a fração do volume (`Σ reps × kg`) do exercício entre os incluídos. Exibida em % (`100 × soma`, 1 casa) para 30 dias, 90 dias (padrão) ou Tudo. Contrato: `docs/specs/desempenho-categorias.md`.
- **Edição retroativa (ADR-16):** o Histórico permite alterar reps e carga, apagar séries e apagar o exercício do dia, sempre por linhas `sets`; o treino nunca é apagado. Contrato: `docs/specs/editar-historico.md`.
- **Carga:** kg, até 2 casas decimais. Exibição em pt-BR (`2,5`). Reps: inteiro de 1 a 999.

## 4. Stack

| Camada | Escolha | Observação |
| --- | --- | --- |
| Front-end | Vue 3 + Composition API, Vite, TypeScript, Vue Router, Pinia | Mobile first |
| Componentes | Vant 4 | Tabbar, Field, Stepper, Collapse, Toast, Dialog, ConfigProvider (tema escuro) |
| PWA | vite-plugin-pwa (Workbox) | Manifest, SW, aviso de nova versão |
| Dados locais | IndexedDB via Dexie | Fonte da verdade offline |
| Back-end | Python 3.12, FastAPI, Pydantic v2 | Função Python na Vercel |
| ORM | SQLAlchemy 2.0 | |
| Migrations | Alembic | `render_as_batch=True` |
| Banco | Turso (libSQL) em todos os ambientes | libSQL local (`turso dev` ou `libsql-server` no Docker); Turso Cloud em produção |
| Login | Google Identity Services + google-auth | Sessão própria em cookie |
| Dev local | Docker Compose + Makefile | Testes, lint e migrations também rodam em container (ADR-09); não roda em produção |
| CI/CD | GitHub Actions + Vercel CLI | Testes → migrations → deploy |
| Hospedagem | Vercel Hobby | Gratuito enquanto não for comercial. Função na região `gru1`, a mesma do Turso (ADR-13) |

## 5. Arquitetura

```
Celular (PWA)                     Vercel (1 projeto)              Serviços
┌──────────────────────┐  app    ┌───────────────────┐
│ Vue 3 + Vant         │◀────────│ CDN estática      │
│ Service worker       │         │ (web/dist)        │          ┌──────────────┐
│ IndexedDB (Dexie)    │  sync   │ /api → FastAPI    │─────────▶│ Turso        │
│                      │◀───────▶│ (api/index.py)    │─────────▶│ Google certs │
└──────────┬───────────┘         └─────────▲─────────┘          └──────────────┘
           │ compartilhar .md               │ deploy + migrations
           ▼                                │
     App do Claude                   GitHub Actions
```

- O celular baixa o app da CDN e fala só com `/api` (mesmo domínio: sem CORS).
- A API é a única parte que acessa o banco e valida tokens do Google.
- O `.md` sai do celular direto para o app do Claude pela Web Share API.

## 6. Dados (resumo — detalhes em `docs/DATA_MODEL.md`)

Tabelas `users`, `exercises`, `workouts`, `sets`. Uma série = uma linha. Nome do treino, RP e progressão por categoria são calculados. IDs de exercício e treino são UUIDv5 determinísticos (calculáveis offline sem colisão entre aparelhos); IDs de série são UUIDv4 do cliente. Exclusão lógica (`deleted_at`) em tudo que sincroniza.

## 7. API (resumo — detalhes em `docs/API.md`)

Prefixo `/api/v1`. Cookie de sessão em todas as rotas exceto `/auth/google` e `/health`.

| Método | Rota | Função |
| --- | --- | --- |
| POST | `/auth/google` | Troca o ID token do Google por sessão |
| POST | `/auth/logout` | Encerra a sessão |
| GET | `/me` | Usuário atual |
| DELETE | `/me` | Apaga conta e dados |
| GET | `/me/export` | Todos os dados do usuário em JSON |
| POST | `/sync` | Envia mudanças locais e recebe mudanças do servidor |
| GET | `/exercises` | Lista exercícios com as séries do último treino |
| GET | `/workouts` | Treinos por período |
| GET | `/records` | RP por categoria |
| GET | `/export` | Markdown do período (`days=1|3|7`) |
| GET | `/health` | Saúde da API e do banco |

## 8. Autenticação

1. A tela de login carrega o Google Identity Services e mostra o botão "Entrar com Google".
2. O Google devolve um ID token; o front envia para `POST /api/v1/auth/google`.
3. O back valida com `google.oauth2.id_token.verify_oauth2_token` (assinatura, `aud` = `GOOGLE_CLIENT_ID`, emissor, validade, `email_verified`).
4. Qualquer conta Google verificada entra; o primeiro login cria a conta. Se `ALLOWED_EMAILS` estiver preenchida, só a lista entra; os outros recebem `403`.
5. Usuário criado/atualizado por `google_sub`. Sessão: JWT HS256 de 30 dias em cookie `session` com `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api`.
6. Para abrir a outras pessoas, a tela de consentimento OAuth precisa estar publicada em produção, com política de privacidade e termos.
7. O Google não aceita curinga em origens autorizadas: previews da Vercel usam um alias fixo de preview ou o login de desenvolvimento (`DEV_LOGIN_ENABLED=true`, nunca em produção).

## 9. Offline, cache e sincronização (detalhes em `docs/SYNC.md`)

| Recurso | Estratégia |
| --- | --- |
| App shell (HTML, JS, CSS, ícones) | Pré-cache + cache primeiro |
| Fontes | Stale-while-revalidate |
| `GET /api/*` | Só rede |
| `POST /api/*` | Só rede, nunca em cache |

A interface lê e grava no Dexie da conta ativa. O treino de hoje abre com os dados locais e as telas refletem os commits do sync. A fila da conta (outbox) envia mudanças para `/sync` após uma escrita com rede, no evento `online`, ao abrir o app, ao voltar à aba e a cada 60 s com a aba visível. Em caso de conflito, vence o `updated_at` mais recente. O app solicita `navigator.storage.persist()` ao entrar.

## 10. Export Markdown (detalhes em `docs/EXPORT.md`)

Gerado no celular a partir do Dexie (funciona offline) e também em `GET /api/v1/export`. Períodos: 1, 3 e 7 dias corridos incluindo hoje. Envio por `navigator.share({ files })`, com Copiar e Baixar como alternativa.

## 11. Segurança e privacidade

- Isolamento por `user_id` da sessão em todas as consultas; ID alheio → `404`.
- Limite de 60 requisições/minuto por usuário nas rotas de escrita (`429` + `Retry-After`); em memória, por instância (ADR-11).
- `DELETE /me` apaga usuário e todos os dados em cascata.
- Cookies `Secure` em produção; CSRF mitigado por `SameSite=Lax` + exigência do header `X-Requested-With: treino` nas rotas que alteram dados.
- Headers: `Content-Security-Policy` permitindo `accounts.google.com` para o GIS (no front, via `vercel.json`; a API usa `default-src 'none'`), `Referrer-Policy: strict-origin-when-cross-origin`, `X-Content-Type-Options`, `X-Frame-Options` e HSTS (detalhes em `docs/API.md`).
- `GET /me/export` entrega todos os dados do usuário em JSON (LGPD), inclusive linhas apagadas.
- Logs sem e-mail, token ou corpo de requisição. A linha de telemetria por requisição (`request method= path= status= db_stmts= db_ms= total_ms= user_id=`) só leva o `user_id` interno (ADR-13; `docs/DEPLOY.md` §7).

## 12. Riscos

| Risco | Impacto | Mitigação |
| --- | --- | --- |
| `sqlalchemy-libsql` experimental | Migration ou consulta quebrar | Suíte de testes contra Turso no CI; plano B: Neon Postgres trocando `DATABASE_URL` |
| Turso anunciou integração com a Supabase | Mudança de planos ou SDK | Acompanhar; o isolamento via SQLAlchemy facilita a troca |
| Login do Google em previews | Previews sem login | Alias fixo ou login de dev fora de produção |
| Safari limpar armazenamento | Perder séries não enviadas | `storage.persist()`, sync a cada OK, contador de pendências visível |
| Vercel Hobby não comercial | Migrar se cobrar | Plano Pro |
| Função e banco em regiões diferentes | Cada chamada ao banco custa ~115 ms; sync lento | `regions: ["gru1"]` no `vercel.json`, igual ao Turso; conferir `X-Vercel-Id` (ADR-13) |

## 13. Pendências do produto

- Política de privacidade e termos: autor e URL.
- Halter: carga de um lado ou total? (MVP: o que o usuário digitar.)
- Gesto para apagar série/exercício (MVP: botão no modo de edição do card).

## 14. Critérios de aceite do MVP

- [ ] Registrar um exercício de 3 séries repetindo o último treino em até 4 toques
- [ ] Em modo avião: registrar, fechar o app, reabrir e os dados continuarem lá; tudo sincroniza quando a rede volta
- [ ] O app instala na tela inicial e abre sem internet
- [ ] Qualquer conta Google entra e cria a própria conta; com `ALLOWED_EMAILS` preenchida, só a lista entra
- [ ] Um usuário nunca vê nem altera dados de outro (testado na API)
- [ ] Nome do treino, RP e export batem com `shared/fixtures/` no front e no back
- [ ] Export de 1, 3 e 7 dias abre no app do Claude pelo Compartilhar
- [ ] PR com teste falhando não entra na `main`; push na `main` roda migrations e publica sozinho

## Fontes

- MDN, Caching em PWAs: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Caching
- Vercel, SQLite na Vercel: https://vercel.com/kb/guide/is-sqlite-supported-in-vercel
- Turso, desenvolvimento local: https://docs.turso.tech/local-development
- sqlalchemy-libsql: https://pypi.org/project/sqlalchemy-libsql
- Vant: https://www.npmjs.com/package/vant
