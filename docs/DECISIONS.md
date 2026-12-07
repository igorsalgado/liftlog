# Decisões de arquitetura (ADR)

Formato: contexto → decisão → consequência. Nova decisão = nova entrada; não apague as antigas, marque como "Substituída por ADR-XX".

## ADR-01 — PWA em vez de app nativo
Precisa rodar em Android e iOS sem loja, com deploy simples. → Vue 3 + PWA. → Sem acesso a algumas APIs nativas; Background Sync indisponível no Safari.

## ADR-02 — Vercel para front e API
Um projeto, preview por PR, plano gratuito. → Vue estático na CDN e FastAPI como função Python. → Sem estado em disco ou memória entre requisições; Docker só para desenvolvimento.

## ADR-03 — Turso em todos os ambientes
SQLite não persiste na Vercel (filesystem somente leitura). Queríamos manter SQL de SQLite. → Turso (libSQL) via `sqlalchemy-libsql`, `turso dev` localmente. → Dialeto experimental; plano B é Postgres (Neon) trocando a `DATABASE_URL`.

## ADR-04 — Offline com Dexie como fonte da verdade da interface
Academia tem sinal ruim. → UI lê/grava no IndexedDB; outbox + `/sync` com last-write-wins por `updated_at`. → Regras de domínio duplicadas no front e no back, protegidas por fixtures compartilhadas.

## ADR-05 — IDs determinísticos (UUIDv5) para exercício e treino
Dois aparelhos offline criando o mesmo exercício ou treino do dia gerariam duplicatas. → `uuid5(namespace, user_id:chave_natural)`. → Renomear um exercício muda a chave; no MVP renomear = criar outro (fora do escopo).

## ADR-06 — Login só com Google e sessão própria
Sem senhas para gerenciar. → GIS no front, validação com `google-auth` no back, JWT próprio em cookie HttpOnly. → Previews precisam de alias fixo ou login de dev.

## ADR-07 — Deploy pelo GitHub Actions
Garantir testes e migrations antes de publicar. → `git.deploymentEnabled: false` e deploy via Vercel CLI no Actions. → Deploy depende dos segredos no GitHub.

## ADR-08 — Vant 4 como biblioteca de componentes
Componentes mobile prontos, leves e com tema escuro. → Vant + tokens próprios via ConfigProvider. → Evitar componentes que fujam do protótipo; o select de categoria é nativo.
