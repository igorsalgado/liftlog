import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, postSync, requestJson, requestText } from './client'

const fetchMock = vi.fn<typeof fetch>()

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function lastCall() {
  const [url, init] = fetchMock.mock.calls.at(-1)!
  return { url: String(url), init: init!, headers: init!.headers as Record<string, string> }
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('request', () => {
  it('GET sends the session cookie, no CSRF header and builds the query', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, [{ id: 'x' }]))
    const data = await requestJson('/workouts', { query: { from: '2026-12-01', to: undefined } })

    const { url, init, headers } = lastCall()
    expect(data).toEqual([{ id: 'x' }])
    expect(url).toBe('/api/v1/workouts?from=2026-12-01')
    expect(init.method).toBe('GET')
    expect(init.credentials).toBe('include')
    expect(headers['X-Requested-With']).toBeUndefined()
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s sends X-Requested-With: treino', async (method) => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    const result = await requestJson('/me', { method })
    expect(result).toBeUndefined()
    expect(lastCall().headers['X-Requested-With']).toBe('treino')
  })

  it('serializes JSON bodies', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}))
    await requestJson('/auth/dev-login', { method: 'POST', body: { email: 'dev@example.com' } })
    const { init, headers } = lastCall()
    expect(headers['Content-Type']).toBe('application/json')
    expect(init.body).toBe('{"email":"dev@example.com"}')
  })

  it('returns text bodies', async () => {
    fetchMock.mockResolvedValue(new Response('# Treino', { status: 200 }))
    expect(await requestText('/export', { query: { days: 1, today: '2026-12-07' } })).toBe('# Treino')
    expect(lastCall().url).toBe('/api/v1/export?days=1&today=2026-12-07')
  })
})

describe('errors', () => {
  it('raises ApiError with {detail, code} from the body', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, {
        detail: 'Dados inválidos.',
        code: 'validation_error',
        errors: [{ field: 'cursor', code: 'value_error' }],
      }),
    )
    const error = await requestJson('/sync', { method: 'POST', body: {} }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 400,
      code: 'validation_error',
      detail: 'Dados inválidos.',
      errors: [{ field: 'cursor', code: 'value_error' }],
    })
  })

  it('keeps the 401 code for the sync engine', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { detail: 'Sessão expirada.', code: 'session_expired' }))
    await expect(requestJson('/me')).rejects.toMatchObject({ status: 401, code: 'session_expired' })
  })

  it('falls back to http_error for non-JSON bodies', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }))
    await expect(requestJson('/me')).rejects.toMatchObject({ status: 502, code: 'http_error' })
  })

  it('maps fetch failures to network_error', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const error = (await requestJson('/me').catch((e: unknown) => e)) as ApiError
    expect(error.code).toBe('network_error')
    expect(error.isNetwork).toBe(true)
  })

  it('rethrows aborts untouched', async () => {
    fetchMock.mockRejectedValue(new DOMException('aborted', 'AbortError'))
    await expect(requestJson('/me')).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('postSync', () => {
  it('sends snake_case rows and returns camelCase', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        cursor: 'c2',
        changes: {
          exercises: [],
          workouts: [{ id: 'w', date: '2026-12-07', updated_at: 't', deleted_at: null }],
          sets: [],
        },
        rejected: [],
        has_more: false,
      }),
    )
    const result = await postSync(
      {
        cursor: 'c1',
        changes: {
          exercises: [],
          workouts: [],
          sets: [
            {
              id: 's',
              workoutId: 'w',
              exerciseId: 'e',
              exerciseOrder: 0,
              setNumber: 1,
              reps: 5,
              weightKg: 50.5,
              updatedAt: 't',
              deletedAt: null,
            },
          ],
        },
      },
      (name) => name.toLowerCase(),
    )

    const { url, init, headers } = lastCall()
    expect(url).toBe('/api/v1/sync')
    expect(headers['X-Requested-With']).toBe('treino')
    expect(JSON.parse(init.body as string)).toEqual({
      cursor: 'c1',
      changes: {
        exercises: [],
        workouts: [],
        sets: [
          {
            id: 's',
            workout_id: 'w',
            exercise_id: 'e',
            exercise_order: 0,
            set_number: 1,
            reps: 5,
            weight_kg: 50.5,
            updated_at: 't',
            deleted_at: null,
          },
        ],
      },
    })
    expect(result).toEqual({
      cursor: 'c2',
      changes: {
        exercises: [],
        workouts: [{ id: 'w', date: '2026-12-07', updatedAt: 't', deletedAt: null }],
        sets: [],
      },
      rejected: [],
      hasMore: false,
    })
  })
})
