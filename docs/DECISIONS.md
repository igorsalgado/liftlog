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

## ADR-09 — Desenvolvimento e testes em container
O dono desenvolve no Windows, e o driver do `sqlalchemy-libsql` (`libsql-experimental`) só publica wheels para Linux e macOS: no Windows ele tenta compilar Rust e falha. Scripts e caminhos específicos de Windows também criariam um segundo ambiente para manter. → Tudo que roda código do projeto (testes, lint, migrations, servidor de dev) roda em container Linux via Docker Compose (`docker compose run --rm api …`; o Makefile do B-05 só embrulha esses comandos). O ambiente fica igual ao do CI e ao da Vercel (Linux, Python 3.12). → Docker é pré-requisito para desenvolver; nada de `.venv` no host como caminho oficial. Risco que continua: `libsql-experimental` e `sqlalchemy-libsql` estão sem release desde meados de 2025. O sucessor `libsql` (mesma API, com wheel para Windows) funcionou com um dialeto SQLAlchemy próprio de ~30 linhas num protótipo (arquivo local e `libsql-server` via HTTP); fica como plano B, a decidir numa ADR própria se o driver atual quebrar.

## ADR-10 — Representação física de datas e peso no libSQL
O libSQL é SQLite: `DateTime(timezone=True)` não guarda fuso, e `Numeric(6,2)` vira REAL (impreciso, com aviso do SQLAlchemy). O cursor do sync compara `server_updated_at` como texto, e o RP ordena por carga. → Datas em texto UTC de largura fixa com microssegundos (`UTCDateTime`); carga como inteiro em centésimos de kg (`WeightKg`), exposta como `Decimal` de 2 casas. A API e o front continuam vendo kg com até 2 casas. → Ordenação e comparação exatas, sem aviso silenciado. SQL cru precisa lembrar que `weight_kg` está em centésimos. Trocar para Postgres (plano B da ADR-03) exigiria uma migration de tipos.

## ADR-11 — Limite de escrita em memória, por instância
O CONTRACT pede 60 requisições/minuto por usuário nas rotas de escrita. A API roda como função Python na Vercel (ADR-02): cada instância tem sua própria memória, e não há Redis nem outro armazenamento compartilhado no projeto (e dependência nova exige motivo). → Janela deslizante em memória (`app/core/rate_limit.py`), chaveada pelo ID do usuário da sessão, com relógio injetável nos testes, protegida por lock e sem dependências (`RATE_LIMIT_PER_MINUTE`, padrão 60). Vale para `POST /sync` e `DELETE /me`; leituras e `/auth/*` ficam de fora. Passou do limite → `429 rate_limited` com `Retry-After`. → É melhor esforço: o teto real é o limite vezes o número de instâncias aquecidas, e o contador some quando a instância é reciclada. Serve para conter um cliente com defeito (laço de sync), não um atacante determinado. Se aparecer abuso, o próximo passo é uma tabela no Turso (contador por usuário e minuto) ou um serviço de cache gerenciado, mantendo a mesma interface (`hit(key) -> retry_after | None`).

## ADR-12 — Plano do dia como tabela local, fora da sincronização
O modelo só conhece um exercício no dia por meio de séries (`sets.reps` de 1 a 999, com CHECK no servidor), mas o usuário quer listar os exercícios antes de registrar qualquer série. → Tabela Dexie `plan` (schema v2), chave `${date}:${nameNorm}`, fora da outbox e do servidor. Os IDs UUIDv5 só são calculados quando a 1ª série é registrada. Título persistido, histórico, RP e export continuam derivados só de `sets`. Detalhes em `docs/specs/treino-plano-antecipado.md`. → Não muda API, migration nem isolamento. O plano não passa para outro aparelho e se perde se o navegador limpar o armazenamento. Se o produto exigir plano em vários aparelhos, uma nova ADR introduz uma entidade sincronizada com fixtures compartilhadas. Não reverte nenhuma ADR anterior (ADR-04 e ADR-05 mantidas).
