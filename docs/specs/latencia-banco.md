# Latência do banco (B-55 a B-59)

> **Status: entregue** · ADR: **ADR-13** · Tarefas: B-55 a B-59 · Diagnóstico de 2026-12-08

## 1. Medições que motivaram a mudança

Produção, `curl -w`, 6 amostras por rota, cliente no Brasil.

| Rota | Mediana |
| --- | --- |
| `GET /api/v1/health` (um `SELECT 1`) | **1,25 s** |
| `GET /api/v1/me` sem cookie (401, sem banco) | **0,34 s** |
| `GET /` (estático na CDN) | 0,20 s |
| `/health` a frio (medição única) | 5,2 s |

Quase todo o tempo de `/health` vem do banco: ~0,9 s para um único `SELECT 1`.

**Achado principal.** O header `X-Vercel-Id: gru1::iad1::…` mostrava o edge em São Paulo e a **função em Washington (`iad1`)**, com o Turso em `aws-sa-east-1` (São Paulo). Cada chamada da função ao banco custava ~115 a 125 ms de ida e volta. O `vercel.json` não tinha `regions`.

## 2. Causa raiz

1. **Principal:** função e banco em continentes diferentes.
2. **Multiplicador:** o driver libSQL (`libsql-experimental`; o sucessor `libsql` foi testado e se comporta igual) gasta **2 chamadas HTTP por instrução** (`describe` + `execute`), não agrupa `executemany` e abre conexões novas com frequência. Custo ≈ (chamadas + conexões novas) × RTT.
3. **Desperdício do app:** `pool_pre_ping` dobrava as leituras; o `/sync` usava 7 instruções só para puxar e ~16 para um push pequeno.

## 3. O que foi entregue

| Tarefa | Mudança | Resultado |
| --- | --- | --- |
| **B-55** Função na região do banco | `"regions": ["gru1"]` no `vercel.json` | `X-Vercel-Id` mostra `gru1::gru1::…`; RTT função→banco de ~115 ms para poucos ms |
| **B-56** Sem `pool_pre_ping` | `pool_pre_ping=False`; **um retry** apenas em **leituras** quando o driver falha; escritas não repetem | −2 chamadas HTTP e −1 conexão por requisição. A "conexão" HTTP é sem estado, então não há conexão velha para detectar |
| **B-57** Menos instruções por requisição | `/sync` **só pull: 4 instruções** (eram 7); **push pequeno: ~8** (eram ~16). Regras de LWW, cursor e ordem exercises → workouts → sets inalteradas | Fixtures e testes de sync passam sem alteração |
| **B-58** Telemetria | Uma linha de log por requisição e header `Server-Timing` | Ver seção 4 |
| **B-59** Partida a frio | Import tardio de `google-auth` (só a rota de login do Google o carrega) | Frio mais leve; app sobe sem importar a biblioteca de auth |

**Decisão deliberada: `PRAGMA foreign_keys` continua ligado em toda conexão.** A ideia de ligá-lo só nas rotas de escrita **não foi feita**: o ganho era pequeno e a cascata do `DELETE /me` e as FKs dependem do PRAGMA estar ativo.

## 4. Telemetria (B-58)

Linha de log estruturada, sem corpo, sem e-mail e sem token:

```
request method= path= status= db_stmts= db_ms= total_ms= user_id=
```

- `db_stmts`: instruções SQL da requisição (cada uma custa 2 chamadas HTTP); `db_ms`: tempo gasto no banco; `total_ms`: tempo total; `user_id`: só se autenticado.
- **`Server-Timing`** (`db;dur=…, total;dur=…`) é enviado **fora de produção** e, em produção, só com `SERVER_TIMING=true`. O padrão é desligado.
- Leitura em produção: ver `docs/DEPLOY.md` §7.

## 5. Descartado

| Opção | Motivo |
| --- | --- |
| Trocar para o driver `libsql` | Medido: comportamento idêntico, ganho zero |
| Réplica embutida do Turso | Exige arquivo gravável (viola a regra 2 do `AGENTS.md`) e quebra a garantia do cursor do `/sync` entre instâncias |
| Cliente Hrana próprio com `pipeline` em lote | Substitui o dialeto SQLAlchemy; só se as correções acima não bastarem |
| `PRAGMA foreign_keys` só em escrita | Ver seção 3 |

## 6. Critérios de aceite

- B-55: `curl -sD- …/api/v1/health | grep -i x-vercel-id` mostra `gru1::gru1::…`.
- B-56: `/health` aquecido emite 1 instrução e 2 chamadas HTTP; teste do retry com driver que falha uma vez.
- B-57: `/sync` só pull com 4 instruções e push pequeno com ~8; `test_sync.py` e `test_isolation.py` passam sem alteração.
- B-58: a linha de telemetria aparece nos logs; `Server-Timing` some em produção sem `SERVER_TIMING`.
- B-59: `make lint test` verde com o import tardio; testes de FK e cascata verdes.

## 7. Riscos

- A região da função e a do Turso devem mudar **juntas** (ADR-13).
- Nova consulta numa rota quente aumenta `db_stmts`; a telemetria torna a regressão visível, e a consulta nova pede justificativa no PR.
- Partida a frio em produção não foi decomposta (sem acesso aos logs na época); a telemetria passa a medir.
