# Backlog de execução

Execute na ordem. Um PR por tarefa (`feat/B-XX-descricao`). Cada tarefa só fecha quando cumpre os critérios dela e a definição de pronto do `AGENTS.md`. **[HUMANO]** = pare e peça ao dono. **Em andamento** marca tarefa já entregue cujos testes ainda estão sendo escritos.

## M0 — Fundação

**B-01 Esqueleto do monorepo**
Criar a estrutura de pastas do `CONTRACT.md`/`AGENTS.md`, `.gitignore`, `.editorconfig`, `.python-version` (3.12), `.nvmrc` (24; o Node 20 saiu de suporte em 04/2026), `README.md` com setup.
✔ `tree` bate com a estrutura; README explica `make setup` e `make dev`.

**B-02 Backend mínimo**
`backend/app/main.py` com FastAPI em `/api/v1`, `config.py` (pydantic-settings lendo `.env`), `GET /health`, `api/index.py` importando o app. `requirements.txt`, `requirements-dev.txt` (pytest, httpx, ruff).
✔ `uvicorn api.index:app` responde `/api/v1/health`; teste do health passa.

**B-03 Banco e Alembic**
`db.py` com engine `sqlite+libsql://` a partir de `DATABASE_URL` (+ `TURSO_AUTH_TOKEN` quando houver), sessão por request, Alembic com `render_as_batch=True`. `GET /health` faz `SELECT 1`.
✔ `make migrate` roda contra `turso dev`; health retorna `db: ok`.

**B-04 Frontend mínimo**
Vite + Vue 3 + TS em `web/`, Vant 4, Vue Router, Pinia, ESLint + vue-tsc, Vitest. Proxy de `/api` para `localhost:8000`. Tema com os tokens do `UI_SPEC.md`.
✔ `npm run dev` abre uma página com a tabbar e 4 rotas vazias.

**B-05 Docker Compose e Makefile**
> O `backend/Dockerfile` e os serviços `db` e `api` vieram no B-03 e o serviço `web` no B-04 (ADR-09). O B-05 fecha com healthcheck, Makefile e `.env.example` completo.
Serviços `db` (imagem `ghcr.io/tursodatabase/libsql-server`, o mesmo servidor do `turso dev`, porta 8080, volume `./.data`), `api` (uvicorn --reload), `web` (vite). Makefile com os alvos do `AGENTS.md`. `.env.example` completo.
✔ `make dev` sobe tudo; `make test` e `make lint` rodam.

**B-06 CI**
> Pela ADR-09, o CI chama os alvos `make` (Docker Compose no runner); o libSQL do job é o serviço `db` do compose.
`.github/workflows/ci.yml`: Python (ruff, pytest com libSQL local (serviço `libsql-server` no job), `alembic upgrade head` em banco limpo) e Node (eslint, vue-tsc, vitest, build).
✔ PR de teste mostra os jobs verdes.

## M1 — Backend de domínio

**B-07 Modelos e migration inicial**
`users`, `exercises`, `workouts`, `sets` conforme `DATA_MODEL.md` (CHECKs, índices, únicos). `core/ids.py` com UUIDv5 e `normalize`.
✔ Migration aplica e reverte; teste com `shared/fixtures/ids.json` passa.

**B-08 Autenticação Google**
`auth/google.py` (verify_oauth2_token), `auth/session.py` (JWT + cookie), `auth/deps.py` (`current_user`), rotas `/auth/google`, `/auth/logout`, `/auth/dev-login` (condicional), `/me`. `ALLOWED_EMAILS` opcional. Header `X-Requested-With` exigido em escrita.
✔ Testes com o verificador do Google mockado: token válido cria usuário; e-mail fora da lista → 403; sem cookie → 401; app não sobe com `ENV=production` + `DEV_LOGIN_ENABLED=true`.

**B-09 Sync**
`POST /sync` conforme `SYNC.md`, serviço puro em `services/sync.py`.
✔ Todos os casos da tabela de testes de `SYNC.md` cobertos.

**B-10 Leituras**
`GET /exercises`, `GET /workouts`, `GET /records`, `services/workout_title.py`, `services/records.py`.
✔ Com a fixture `workouts_2026-12-07.json` carregada: título "Treino de peito, ombro e braço"; RP de Crucifixo = 50 kg × 8.

**B-11 Export no back**
`services/export_md.py` + `GET /export?days&today`.
✔ Saída idêntica a todos os `shared/fixtures/export_*.md`.

**B-12 Conta e proteção**
`DELETE /me`, `GET /me/export`, rate limit 60/min por usuário em escrita, headers de segurança, logs sem PII.
✔ Teste de cascata; teste de 429; `test_isolation.py` cobre toda rota com dados.

## M2 — Frontend de domínio

**B-13 Domínio TS**
`web/src/domain/`: categorias, `normalize`, ids (uuid v5), `workoutTitle`, `records`, `formatWeight`. `web/src/export/markdown.ts`.
✔ Vitest usando `shared/fixtures/` (ids e todos os exports) passa.

**B-14 Dexie e repositórios**
Schema do `DATA_MODEL.md`, repositórios (`saveExercise`, `listDay`, `history`, `records`), mappers camelCase ↔ snake_case.
✔ Testes com `fake-indexeddb`.

**B-15 Motor de sync**
Outbox, `sync()` com lotes, gatilhos, backoff, tratamento de `401`, contador de pendências.
✔ Testes com API mockada (MSW): offline → online envia; resposta aplica; reenvio idempotente.

**B-16 Login e sessão**
Tela Login com GIS (`VITE_GOOGLE_CLIENT_ID`), store de auth, guarda de rotas, logout, `storage.persist()` após login.
✔ Fluxo completo com `dev-login` local; mensagem de 403.

## M3 — Telas

**B-17 Tela Treino** — tudo da seção 2 do `UI_SPEC.md`.
✔ Registrar 3 séries repetindo o último treino em ≤ 4 toques; editar e desfazer funcionam; título muda ao trocar categoria.

**B-18 Histórico** — seção 3. ✔ Filtros e expandir funcionam offline.

**B-19 RP** — seção 4. ✔ Bate com `GET /records` para a mesma base.

**B-20 Exportar** — seção 5. ✔ Prévia idêntica às fixtures; Compartilhar com arquivo e fallback de texto; Copiar e Baixar.

## M4 — PWA e qualidade

**B-21 PWA**
`vite-plugin-pwa`: manifest (nome, ícones 192/512/maskable, `display: standalone`, cores do tema), pré-cache do shell, fontes com stale-while-revalidate, sem cache de `/api`, aviso "Nova versão disponível".
✔ Lighthouse: instalável; abre em modo avião.

**B-22 Teste ponta a ponta** — **Em andamento**
Playwright em viewport de celular: login dev → registrar → modo offline → registrar → online → sync → histórico → export.
✔ Roda no CI.

## M5 — Produção

**B-23 [HUMANO] Contas e segredos** — seguir `DEPLOY.md` §1–§4 e entregar os valores.

**B-24 Deploy**
`vercel.json` (build do `web`, `api/index.py` com `includeFiles: "backend/**"`, rewrites, `git.deploymentEnabled: false`), `deploy.yml` (checks → `alembic upgrade head` no Turso → `vercel build --prod` → `vercel deploy --prebuilt --prod`), deploy de preview no `ci.yml`.
✔ Push na `main` publica; `/api/v1/health` em produção retorna `db: ok`.

**B-25 Smoke de produção**
Checklist de `DEPLOY.md` §6 executado e registrado no PR.
✔ Todos os critérios de aceite do `CONTRACT.md` §14 marcados.

## M6 — Plano antecipado do treino

Contrato completo (stories, actions, estados e critérios): `docs/specs/treino-plano-antecipado.md`. Decisão: ADR-12. Ordem: B-29 → B-26 → (B-27 ‖ B-28) → B-30 → B-31 → B-32 → (B-33 ‖ B-34).

**B-29 Limite de carga em 999,99 kg** (P, bug)
`parseWeight` aceita até 4 dígitos inteiros, mas o servidor aceita até 999,99: a série é gravada no aparelho e recusada no sync.
✔ 0, 2,5 e 999,99 aceitos; 1000, 999,999, -1 e vazio recusados.

**B-26 Docs da ADR-12** (P)
`CONTRACT.md` §3, `DATA_MODEL.md` (Dexie v2), `SYNC.md`, `EXPORT.md`, `UI_SPEC.md` §2.
✔ Docs coerentes com a seção 3 do contrato; nenhuma mudança de API.

**B-27 Dexie v2 e repositórios do plano** (M) — seção 3.3 do contrato.
✔ Upgrade v1 → v2 preserva os dados; plano nunca vai para a outbox; 1ª série tira o exercício do plano e o desfazer devolve.

**B-28 Componente de flash** (P) — seção 3.4. Parte já entra com o `useFlash` da repaginação; aqui migra o `UndoToast` (ação Desfazer).
✔ Variantes, `role`, auto-dismiss, Desfazer; `UndoToast.vue` removido.

**B-30 Planejar treino** (M) — estado vazio, barra de adição, lista unificada, título com planejados, skeleton.
✔ US-1 e US-5; o fluxo do B-17 continua verde.

**B-31 Item recolhível com registro série a série** (G) — accordion, próxima série pré-preenchida, Registrar + Desfazer, máximo de 10 séries.
✔ US-3 e US-4; 1 toque por série seguinte.

**B-32 Modo Organizar** (P) — ▲ ▼ ✕ nos planejados vazios, com Desfazer.
✔ US-2; título acompanha a ordem.

**B-33 Integração com a tab bar nova** (P) — `--tabbar-lift`, padding inferior e posição do flash em 360, 390 e 430 px.
✔ Nada coberto pelo botão central elevado.

**B-34 Regressão e E2E offline** (M) — **Em andamento**. Plano não altera export, histórico, RP nem título persistido; Playwright junto do B-22.
✔ US-6 e US-7 ponta a ponta.

## M7 — Evolução da tela Treino, Histórico e RP

Specs: `docs/specs/repetir-ultimo-treino.md`, `aviso-novo-rp.md`, `editar-historico.md`, `desempenho-categorias.md`. Decisões: ADR-16 e ADR-17 (a repetição e o aviso usam a ADR-12). Nenhuma mudança de API, schema ou migration. Dependências: B-35 → todas; B-36 → B-37; B-43 → B-44 e B-37 (só para o % no aviso); B-37 → B-42; B-38 → B-39 e B-40; B-41 → B-42; B-45 depende de B-22, B-37, B-39, B-42 e B-44.

**B-35 Docs e ADRs** (P) — **Concluída**
`DECISIONS.md` (ADR-13, 16 e 17), `docs/specs/` das cinco features, `CONTRACT.md` §1, §3 e §13, `UI_SPEC.md`, `DATA_MODEL.md`, `SYNC.md`, `DEPLOY.md` e `.env.example` (`SERVER_TIMING`). Sem mudança em `API.md` nem `EXPORT.md`.
✔ Docs coerentes com o que foi entregue.

**B-36 Domínio: classificação de novo RP** (M) — **Concluída**
`domain/recordEvents.ts` (`classifyNewSet`, `newRecordSets`, `recordsAdded`), `exerciseEventFacts`, `shared/fixtures/record_events.json`.
✔ Carga maior, empate (mesmo com mais reps), primeira sessão, 0 kg e vários no dia classificados corretamente; equivalência com `recordsBrokenOn` nas fixtures `workouts_multi.json` e `workouts_2026-12-07.json`.

**B-37 "Novo RP!" nos dois caminhos, com o efeito na categoria** (M) — **Concluída**
`registerSet` devolve `record`; `saveExerciseWithRecords`; `useFlash.record` e variante de `FlashMessage.vue`; `TreinoView` escolhe a mensagem e chama `categoryProgressFor`.
✔ Flash "Novo RP! · {Categoria} +x,x% no período (90 dias)" com linha "{exercício} {kg} kg (antes {kg} kg)"; sem comparação, só "Novo RP! · {Categoria}"; empate, primeira vez e 0 kg não avisam; reabrir o card sem mudanças não avisa; Desfazer não deixa estado; classificação e gravação na mesma transação; nada extra na outbox; o % é igual ao da tela Desempenho.

**B-38 Repositório de edição retroativa** (M) — **Concluída**
`db/editSets.ts`: `updateExerciseSets`, `removeExerciseSets`, `restoreSets`, `bump`.
✔ Só as séries alteradas vão para a outbox; `updatedAt` estritamente crescente com relógio fixo; renumeração após apagar a do meio; apagar tudo não toca `workouts`; restaurar devolve só as linhas reescritas; valores inválidos não gravam nada.

**B-39 Editor de séries no card do dia do Histórico** (G) — **Concluída**
`SetsEditor.vue`, `DayCard.vue`/`HistoricoView.vue`, confirmação com o `Dialog` do Vant, flash com Desfazer, troféu "RP atual".
✔ Editar, apagar série, apagar exercício e esvaziar o dia conforme a spec; um exercício em edição por card de dia; título, subtítulo, RP e export refletem a edição.

**B-40 Contrato de sync e export da edição** (M) — **Em andamento**
Back: testes novos em `backend/tests/` (edição com `updated_at` maior atualiza e aparece em `/workouts`, `/records`, `/export`; edição antiga é ignorada; série apagada some; treino sem séries é omitido; renumeração aplicada). Front: teste que aplica a edição no Dexie e compara o export de 1, 3 e 7 dias e o RP com o estado equivalente. Sem rota nova, logo nada novo em `test_isolation.py`.
✔ Verde nos dois lados.

**B-41 `repeatWorkout` e consultas de origem** (M) — **Concluída**
`db/repeatWorkout.ts`: `listRepeatSources`, `repeatWorkout`, `undoRepeat`.
✔ Mesma ordem da origem; categoria atual; duplicados pulados; limite de 20; exercício em 2 slots entra uma vez; toque duplo idempotente; `undoRepeat` só remove vazios; nada na outbox.

**B-42 UI "Repetir último treino" e seletor** (M) — **Concluída**
Botão no estado vazio, "Outros treinos" em largura total abaixo dele, "Trazer do último treino" abaixo da barra do planner, flashes e Desfazer; origens carregadas a cada carga da tela.
✔ US-1.1 a 1.6 da spec; Repetir em 1 toque no estado vazio; `TreinoPlan.spec.ts` e o fluxo do B-17 verdes.

**B-43 Desempenho: domínio, fixture e consulta** (M) — **Concluída**
`domain/performance.ts`, `db/performanceQueries.ts`, `categoryProgressFor`, `shared/fixtures/category_progress.json`.
✔ Exemplo da spec (Pernas +4,9%, Peito +2,6%); exercício de uma sessão excluído; série > 12 reps só no volume; 0 kg; teto `±ln 1,5`; períodos 30/90/Tudo com limites inclusivos; categoria sem dado no fim; pesos iguais se o volume incluído for zero; 5 categorias sempre; < 100 ms para 20.000 séries.

**B-44 Desempenho: seção na tela RP** (M) — **Concluída**
`PerformanceSection.vue`, `PerformanceBar.vue`, tabela, "Como é calculado", `PeriodChips` generalizado, estados vazio e carregando, `RpView.vue`.
✔ US-5.1 a 5.7 e 5.9; trocar o período reconsulta; sem dependência nova; `RpView.spec.ts` e o teste de chips do Histórico verdes.

**B-45 E2E offline das features do M7** (M) — **Em andamento**
Playwright junto do B-22: (a) repetir treino offline e registrar com "Novo RP!" pelos dois caminhos; (b) editar e apagar série no Histórico offline, sincronizar e conferir num segundo contexto; (c) ver o Desempenho mudar depois de registrar e de editar.
✔ Os três cenários rodam no CI.

## M8 — Latência do banco

Spec: `docs/specs/latencia-banco.md`. Decisão: ADR-13. Ordem: B-55 → B-56 → B-57 → B-58 → B-59.

**B-55 Função na região do banco** (P) — **Concluída**
`"regions": ["gru1"]` no `vercel.json`; `DEPLOY.md` documenta que a região do Turso e a da função coincidem e como conferir o `X-Vercel-Id`.
✔ `curl -sD- …/api/v1/health | grep -i x-vercel-id` mostra `gru1::gru1::…`.

**B-56 Sem `pool_pre_ping` e com retry de leitura** (P) — **Concluída**
`db.py` com `pool_pre_ping=False` e 1 retry só em leituras.
✔ `/health` aquecido emite 1 instrução; teste do retry com driver que falha uma vez; nenhuma mudança de contrato.

**B-57 Menos instruções por requisição** (G) — **Concluída**
`services/sync.py` e rotas de leitura com menos consultas.
✔ `/sync` só pull com 4 instruções (eram 7) e push pequeno com ~8 (eram ~16); testes de sync e isolamento e fixtures compartilhadas sem alteração.

**B-58 Telemetria de latência** (M) — **Concluída**
Middleware com `db_stmts`, `db_ms` e `total_ms`; log `request method= path= status= db_stmts= db_ms= total_ms= user_id=`; `Server-Timing` fora de produção ou com `SERVER_TIMING=true`.
✔ Linha de log sem corpo, e-mail ou token; header ausente em produção por padrão.

**B-59 Partida a frio** (M) — **Concluída**
Import tardio de `google-auth`. `PRAGMA foreign_keys` só em escrita foi avaliado e **não** foi feito (ADR-13).
✔ Testes de FK e cascata verdes; `make lint test` verde.
