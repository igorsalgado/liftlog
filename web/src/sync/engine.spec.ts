// @vitest-environment node
// Acceptance tests of B-15 with `fetch` mocked by vi.fn (no MSW).
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiChanges, ApiSyncRequest, ApiSyncResponse } from '@/api/types'
import { db } from '@/db/dexie'
import { type SaveExerciseInput, getMeta, saveExercise } from '@/db/repositories'
import { CURSOR_KEY, SyncEngine, type SyncEnvironment, type SyncEvent } from './engine'

const T0 = '2026-12-07T09:00:00.000Z'
const T1 = '2026-12-07T10:00:00.000Z'
const T2 = '2026-12-07T10:05:00.000Z'

const CARD: SaveExerciseInput = {
  exercise: { id: 'ex-supino', name: 'Supino reto', nameNorm: 'supino reto', category: 'peito' },
  workout: { id: 'wk-2026-12-07', date: '2026-12-07' },
  exerciseOrder: 0,
  sets: [
    { id: 's1', setNumber: 1, reps: 12, weightKg: 20 },
    { id: 's2', setNumber: 2, reps: 10, weightKg: 30 },
  ],
  now: T1,
}

const EMPTY: ApiChanges = { exercises: [], workouts: [], sets: [] }

function reply(body: Partial<ApiSyncResponse>): Response {
  const full: ApiSyncResponse = { cursor: 'c', changes: EMPTY, rejected: [], has_more: false, ...body }
  return new Response(JSON.stringify(full), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

const fetchMock = vi.fn<typeof fetch>()
const sentBodies = (): ApiSyncRequest[] =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as ApiSyncRequest)

function fakeEnv(online: boolean): SyncEnvironment & { online: boolean } {
  const env = {
    online,
    window: new EventTarget(),
    isOnline: () => env.online,
  }
  return env
}

const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

let engine: SyncEngine

beforeEach(async () => {
  await db.delete()
  await db.open()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  engine?.stop()
  vi.unstubAllGlobals()
})

describe('sync engine (B-15)', () => {
  it('offline → online: queues while offline and sends on the online event', async () => {
    const env = fakeEnv(false)
    engine = new SyncEngine({ env, debounceMs: 0, intervalMs: 3_600_000 })
    const states: string[] = []
    engine.on((e) => e.type === 'state' && states.push(e.state.status))
    engine.start()

    await saveExercise(CARD)
    await tick()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(engine.getState()).toMatchObject({ status: 'offline', pendingCount: 4 })

    fetchMock.mockResolvedValueOnce(reply({ cursor: 'c1' }))
    env.online = true
    env.window.dispatchEvent(new Event('online'))
    await engine.idle()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/sync')
    expect(init?.method).toBe('POST')
    const [body] = sentBodies()
    expect(body.cursor).toBeNull()
    expect(body.changes.exercises.map((r) => r.id)).toEqual(['ex-supino'])
    expect(body.changes.workouts.map((r) => r.id)).toEqual(['wk-2026-12-07'])
    expect(body.changes.sets.map((r) => r.id).sort()).toEqual(['s1', 's2'])
    expect(await db.outbox.count()).toBe(0)
    expect(await getMeta(CURSOR_KEY)).toBe('c1')
    expect(engine.getState()).toMatchObject({ status: 'idle', pendingCount: 0 })
    expect(engine.getState().lastSyncAt).not.toBeNull()
    expect(states).toContain('syncing')
  })

  it('applies the response: LWW on pulled rows, has_more paging, cursor and rejected rows', async () => {
    await saveExercise(CARD)
    engine = new SyncEngine()
    const events: SyncEvent[] = []
    engine.on((e) => events.push(e))

    const set = (id: string, reps: number, updatedAt: string, exerciseId = 'ex-supino') => ({
      id,
      workout_id: 'wk-2026-12-07',
      exercise_id: exerciseId,
      exercise_order: 0,
      set_number: 1,
      reps,
      weight_kg: 20,
      updated_at: updatedAt,
      deleted_at: null,
    })
    fetchMock
      .mockResolvedValueOnce(
        reply({
          cursor: 'c1',
          has_more: true,
          changes: {
            exercises: [{ id: 'ex-rosca', name: 'Rosca Direta', category: 'biceps', updated_at: T0, deleted_at: null }],
            workouts: [{ id: 'wk-2026-12-06', date: '2026-12-06', updated_at: T0, deleted_at: null }],
            // s1 is older than the local row (kept), s2 newer (wins), s9 is new.
            sets: [set('s1', 99, T0), set('s2', 8, T2), set('s9', 15, T0, 'ex-rosca')],
          },
          rejected: [{ entity: 'sets', id: 'bad', code: 'foreign_owner' }],
        }),
      )
      .mockResolvedValueOnce(reply({ cursor: 'c2', has_more: false }))

    expect(await engine.sync()).toBe('ok')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [, second] = sentBodies()
    expect(second.cursor).toBe('c1')
    expect(second.changes).toEqual(EMPTY)
    expect(await getMeta(CURSOR_KEY)).toBe('c2')

    expect((await db.sets.get('s1'))?.reps).toBe(12)
    expect((await db.sets.get('s2'))?.reps).toBe(8)
    expect(await db.sets.get('s9')).toMatchObject({ exerciseId: 'ex-rosca', reps: 15 })
    expect(await db.exercises.get('ex-rosca')).toMatchObject({ nameNorm: 'rosca direta' })
    expect(await db.workouts.get('wk-2026-12-06')).toBeDefined()
    // Pulled rows never enter the outbox; sent rows leave it.
    expect(await db.outbox.count()).toBe(0)
    expect(events).toContainEqual({
      type: 'rejected',
      rejected: [{ entity: 'sets', id: 'bad', code: 'foreign_owner' }],
    })
  })

  it('resending is idempotent: a lost response keeps the outbox and the retry sends the same rows', async () => {
    await saveExercise(CARD)
    engine = new SyncEngine({ backoffMs: [3_600_000] })

    // The server stores the push but the response never arrives.
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await engine.sync()).toBe('offline')
    expect(await db.outbox.count()).toBe(4)
    expect(engine.getState()).toMatchObject({ status: 'offline', pendingCount: 4 })

    // The server echoes what it received (docs/SYNC.md "Eco").
    fetchMock.mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as ApiSyncRequest
      return reply({ cursor: 'c1', changes: body.changes })
    })
    expect(await engine.sync()).toBe('ok')
    expect(await engine.sync()).toBe('ok')

    const [first, retry, after] = sentBodies()
    expect(retry.changes).toEqual(first.changes)
    expect(after.changes).toEqual(EMPTY)
    expect(after.cursor).toBe('c1')
    expect(await db.outbox.count()).toBe(0)
    expect(await db.exercises.count()).toBe(1)
    expect(await db.workouts.count()).toBe(1)
    expect(await db.sets.count()).toBe(2)
    expect(engine.getState()).toMatchObject({ status: 'idle', pendingCount: 0 })
  })

  it('skips identical echoes and still applies the server value in case of a tie', async () => {
    await saveExercise(CARD)
    engine = new SyncEngine()
    const beforeUpdate = vi.fn()
    db.sets.hook('updating', beforeUpdate)
    try {
      fetchMock.mockImplementation(async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as ApiSyncRequest
        return reply({ changes: body.changes })
      })
      expect(await engine.sync()).toBe('ok')
      expect(beforeUpdate).not.toHaveBeenCalled()

      const original = sentBodies()[0]!.changes.sets[0]!
      fetchMock.mockResolvedValueOnce(reply({
        changes: { ...EMPTY, sets: [{ ...original, reps: 99 }] },
      }))
      expect(await engine.sync()).toBe('ok')
      expect((await db.sets.get(original.id))?.reps).toBe(99)
      expect(beforeUpdate).toHaveBeenCalledTimes(1)
    } finally {
      db.sets.hook('updating').unsubscribe(beforeUpdate)
    }
  })

  it('stops in-flight requests and does not commit a late page after the session is stopped', async () => {
    await saveExercise(CARD)
    engine = new SyncEngine({ ownerId: 'this-owner' })
    let resolveResponse: (response: Response) => void = () => undefined
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveResponse = resolve }))

    const completion = engine.sync()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const [, init] = fetchMock.mock.calls[0]!
    expect(new Headers(init?.headers).get('X-Expected-User')).toBe('this-owner')
    engine.stop()
    expect(init?.signal?.aborted).toBe(true)
    resolveResponse(reply({
      cursor: 'late-cursor',
      changes: { ...EMPTY, workouts: [{ id: 'late', date: '2026-12-08', updated_at: T1, deleted_at: null }] },
    }))

    expect(await completion).toBe('skipped')
    expect(await db.workouts.get('late')).toBeUndefined()
    expect(await getMeta(CURSOR_KEY)).toBeUndefined()
    expect(await db.outbox.count()).toBe(4)
  })

  it('pauses hidden polling and coalesces a concurrent foreground trigger', async () => {
    const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
    const env = { ...fakeEnv(true), document }
    engine = new SyncEngine({ env })
    expect(await engine.trigger('interval')).toBe('skipped')
    expect(fetchMock).not.toHaveBeenCalled()

    document.visibilityState = 'visible'
    fetchMock.mockResolvedValueOnce(reply({}))
    await Promise.all([engine.trigger('visible'), engine.trigger('online')])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('honors Retry-After even when another manual or visibility trigger arrives', async () => {
    engine = new SyncEngine({ backoffMs: [100] })
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
    expect(await engine.trigger('manual')).toBe('error')
    expect(await engine.trigger('manual')).toBe('skipped')
    expect(await engine.trigger('visible')).toBe('skipped')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
