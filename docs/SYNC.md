# Sincronização offline

## Modelo mental

- O **Dexie** é a fonte da verdade da interface. Toda tela lê e grava nele.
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

## `sync()` no cliente

```
if (syncing) return; syncing = true
try:
  loop:
    batch = outbox.orderBy('seq').limit(500)
    rows  = carregar as linhas atuais de cada entityId (dedupe por entity+id)
    resp  = POST /api/v1/sync { cursor: meta.cursor, changes: rows }
    em uma transação Dexie:
      - aplicar resp.changes: para cada linha, gravar se resp.updated_at >= local.updated_at
        (linhas recebidas não entram na outbox)
      - remover da outbox os seq enviados (exceto os que mudaram de novo durante o request)
      - meta.cursor = resp.cursor
    registrar resp.rejected (log + contador na UI)
    if outbox vazia e !resp.has_more: break
finally: syncing = false
```

**Gatilhos:** depois de cada OK (se online), evento `online`, `visibilitychange` para visível, abertura do app, a cada 60 s com o app aberto. Erro de rede → tenta de novo no próximo gatilho com backoff (5 s, 15 s, 60 s). `401` → leva para `/login` sem apagar a outbox.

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

Depois do push, o **pull**: linhas do usuário com `server_updated_at > cursor` (ou todas se `cursor` for `null`), limitadas a 1000 no total, ordenadas por `server_updated_at`. Se bater o limite, `has_more: true` e o `cursor` devolvido é o `server_updated_at` da última linha enviada; senão, o `cursor` é o `now()` capturado **antes** do pull.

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
