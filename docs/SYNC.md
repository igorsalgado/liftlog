# Sincronização offline

## Modelo mental

- O **Dexie** é a fonte da verdade da interface. Toda tela lê e grava nele.
- A conta ativa determina o banco Dexie, o cursor e a outbox da sessão (ADR-18). Expiração ou troca de conta preserva as pendências no banco do proprietário.
- A **outbox** guarda o que mudou localmente e ainda não foi confirmado pelo servidor.
- O **servidor** é a fonte da verdade entre aparelhos. O pull traz o que mudou desde o último `cursor`.
- **Conflito:** vence a linha com maior `updated_at` (relógio do cliente que editou). Empate: vence a que já está no servidor.

## Escrita local (cliente)

Ao tocar OK no card de exercício:

1. Calcula `exerciseId = uuid5(NS_EXERCISE, userId + ":" + normalize(name))` e faz upsert em `exercises` (atualiza `category` e `updatedAt` se mudou).
2. Calcula `workoutId = uuid5(NS_WORKOUT, userId + ":" + date)` e faz upsert em `workouts`.
3. Grava cada série válida em `sets` com `id = uuidv4()`, `exerciseOrder`, `setNumber`, `updatedAt = now`.
4. Para cada linha gravada, adiciona `{ entity, entityId }` à `outbox`. Tudo numa transação Dexie.
5. Dispara `sync()` se `navigator.onLine`.

Editar = sobrescrever as linhas e enfileirar de novo. Apagar = `deletedAt = now`, `updatedAt = now`, enfileirar.

Registrar uma única série (tela Treino, ADR-12) segue os mesmos passos, numa transação, com `setNumber` = maior `setNumber` ativo do slot + 1 calculado dentro dela.

> **O plano não é sincronizado.** A tabela `plan` do Dexie (exercícios planejados do dia, ainda sem séries) nunca passa pela outbox nem chega ao servidor; planejar, reordenar, remover e **repetir o último treino** não mudam o contador de pendentes. Só séries, exercícios e treinos entram na outbox, e o treino nasce na primeira série registrada. Ver `docs/DATA_MODEL.md` e `docs/specs/treino-plano-antecipado.md`.

### Edição retroativa pelo Histórico (ADR-16)

Editar reps ou carga, apagar uma série ou apagar o exercício de um dia passado **só mexe em linhas `sets`** e usa a outbox e o LWW de sempre; o servidor não ganha rota nem regra nova. Semântica:

- **`updatedAt` estritamente crescente.** Toda escrita local usa `updatedAt = max(agora, updatedAt anterior + 1 ms)` (`bump`). O servidor só aplica `updated_at` estritamente maior; sem o `bump`, um Desfazer no mesmo milissegundo seria ignorado e a linha voltaria no pull com o valor errado.
- **Exclusão lógica por série.** Apagar = `deletedAt = updatedAt = bump(...)`. A linha `exercises` nunca é apagada por esta ação.
- **Renumeração.** Ao apagar uma série do meio, as seguintes do exercício ganham `setNumber − 1`, com `updatedAt` novo e entrada na outbox (só as linhas que mudaram). A invariante "1, 2, 3…" se mantém, e o rótulo "Registrar série N" continua batendo com `registerSet` (maior `setNumber` ativo + 1).
- **A linha `workouts` é mantida.** Quando o dia fica sem séries ativas, o treino **não** é apagado: some do Histórico e do export porque `buildDay` ignora treino sem séries ativas e o servidor o omite (`/workouts`, `/records`, `/export`). Apagar `workouts` abriria uma corrida LWW em que uma série registrada em outro aparelho nesse dia ficaria escondida.
- **Desfazer** regrava apenas as linhas que a ação reescreveu, com valores anteriores e `updatedAt = bump(atual, agora)`; é idempotente.
- **Conflito.** Edição concorrente contra exclusão de outro aparelho: vence o maior `updatedAt`, então uma edição posterior "ressuscita" a série (risco LWW já aceito).
- **Sem aviso de RP.** Edições e pulls não disparam "Novo RP!"; RP, progressão por categoria, título e export são recalculados a partir de `sets`.

## `sync()` no cliente

```
if (syncing) return; syncing = true
try:
  loop:
    batch = outbox.orderBy('seq').limit(500)
    rows  = carregar as linhas atuais de cada entityId (dedupe por entity+id)
    resp  = POST /api/v1/sync { cursor: meta.cursor, changes: rows }
    em uma transação Dexie:
      - aplicar resp.changes: gravar linhas novas ou mais recentes e diferenças em caso de empate
        (pular conteúdo idêntico; as linhas recebidas ficam fora da outbox)
      - remover da outbox os seq enviados (exceto os que mudaram de novo durante o request)
      - meta.cursor = resp.cursor
    registrar resp.rejected (log + contador na UI)
    if outbox vazia e !resp.has_more: break
finally: syncing = false
```

**Gatilhos:** escrita local com debounce, evento `online`, retorno à aba visível, abertura do app e a cada 60 s enquanto a aba estiver visível. O backoff de erro é de 5 s, 15 s e 60 s. Respostas `429` seguem `Retry-After` quando disponível. Uma sessão expirada volta ao login e preserva a outbox. Respostas de sync iniciadas por uma sessão encerrada são descartadas.

## `POST /sync` no servidor

Para cada entidade, na ordem **exercises → workouts → sets** (respeita as FKs):

1. Validar o schema. Linha inválida → `rejected` com `validation_error`.
2. Recalcular o ID determinístico (exercise e workout) e comparar. Divergência → `rejected` (`invalid_id`).
3. Buscar a linha pelo `id`:
   - não existe → inserir com `user_id` da sessão;
   - existe e `user_id` ≠ sessão → `rejected` (`foreign_owner`), sem vazar dados;
   - existe e `incoming.updated_at > stored.updated_at` → atualizar;
   - senão → ignorar (o servidor é mais novo e a linha volta no pull).
4. Para `sets`, conferir que `workout_id` e `exercise_id` pertencem ao usuário (`foreign_owner` se não).
5. Em toda escrita, `server_updated_at = now()` do servidor (microssegundos).

Depois do push, o **pull** seleciona as linhas do usuário com `server_updated_at > cursor`, ou parte do começo quando `cursor` é `null`. O banco ordena as chaves das três tabelas pelo carimbo e carrega os dados da página de até 1000 linhas, com uma linha extra para detectar a próxima página. A regra de empate e a folga do cursor abaixo definem o corte e o cursor devolvido.

**Detalhes que o código garante (B-09):**

- **Cursor opaco:** texto UTC com microssegundos (`2026-12-07T21:15:03.120456Z`). O cliente só guarda e devolve; o servidor aceita qualquer ISO 8601 com fuso.
- **`server_updated_at` estritamente crescente:** cada linha escrita num push recebe seu próprio valor (`now`, `now + 1 µs`, …), sempre acima do maior existente do usuário.
- **Empate no corte:** o pull nunca separa um grupo de linhas com o mesmo `server_updated_at`, então a página pode passar de 1000. `has_more` significa que existe linha com timestamp maior que o corte.
- **Folga do cursor:** sem `has_more`, o cursor devolvido é `max(cursor recebido, now − 60 s)`, não `now`. Um push concorrente de outro aparelho pode ter carimbado linhas antes do nosso `now` sem ter feito commit ainda; com `now`, elas seriam puladas para sempre. A folga (maior que os 30 s de `maxDuration` da função) faz essas linhas voltarem no próximo pull, ao custo de reenviar as linhas recentes, o que é inofensivo, porque o pull é idempotente. Com `has_more`, o cursor é o `server_updated_at` da última linha enviada, para garantir progresso.
- **Pai inexistente ou de outro usuário:** os dois casos dão `foreign_owner`, para não revelar existência. Pais podem ser criados no mesmo lote. Ordem de checagem das séries: dono da linha, depois pais, depois `updated_at`.
- **ID de outro usuário:** um id de exercício ou treino de outro usuário vira `invalid_id`, porque o id é derivado do `user_id` da sessão e é checado antes da busca.
- **Eco:** o pull devolve também as linhas que o próprio push acabou de escrever. É inofensivo (o cliente aplica se `updated_at >=`).
- **Falha no banco:** rollback total e `500 internal_error`, sem estado parcial e sem vazar a mensagem do driver.
- **Risco aceito (LWW puro):** um aparelho com relógio adiantado faz o `updated_at` dele vencer as edições seguintes daquela linha até o relógio real alcançá-lo.
- **Orçamento de instruções (ADR-13):** cada instrução SQL custa 2 chamadas HTTP ao Turso. Um pull comum usa uma instrução para a página de dados, além da consulta da conta. A consulta adicional para fechar o corte e a confirmação de uma página seguinte são reservadas ao empate no limite. A telemetria (`db_stmts`, `docs/DEPLOY.md` §7) acompanha regressões.

Tudo numa transação. A operação é idempotente: reenviar o mesmo lote não muda nada.

## Casos que precisam de teste

| Caso | Esperado |
| --- | --- |
| Mesmo lote enviado 2× | Nada duplica |
| Dois aparelhos criam "Supino reto" offline | Mesmo `exercise_id`, uma linha |
| Dois aparelhos salvam séries no mesmo dia | Mesmo `workout_id`, séries somadas |
| Edição antiga chega depois de edição nova | Servidor mantém a nova e a devolve no pull |
| Linha com ID de outro usuário | `rejected: foreign_owner`; nada muda no dono |
| Série apontando para exercício de outro usuário | `rejected: foreign_owner` |
| Lote com 1.200 linhas no servidor para puxar | `has_more: true`, segunda chamada traz o resto |
| Apagar série offline e sincronizar | `deleted_at` propaga para o outro aparelho |
| Editar reps ou carga de uma série antiga (`updated_at` maior) | Valor novo em `/workouts`, `/records` e `/export` |
| Apagar a série do meio e renumerar | Seguintes com `set_number − 1` aplicados; a apagada some das leituras |
| Esvaziar o dia e depois registrar uma série nele | `workouts` continua existindo; o dia reaparece com a série nova |
| Desfazer no mesmo milissegundo da edição | `bump` garante `updated_at` maior; o servidor aplica a restauração |
