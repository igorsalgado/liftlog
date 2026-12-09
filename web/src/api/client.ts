// HTTP client for /api/v1: session cookie, CSRF header on writes, `{detail, code}` errors.
import type { ApiErrorBody, ApiSyncResponse } from './types'
import { type SyncRequest, type SyncResponse, syncRequestToApi, syncResponseFromApi } from './mappers'

export const API_BASE = '/api/v1'
export const CSRF_HEADER = 'X-Requested-With'
export const CSRF_VALUE = 'treino'
export const EXPECTED_USER_HEADER = 'X-Expected-User'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly errors?: ApiErrorBody['errors']

  constructor(
    status: number,
    code: string,
    detail: string,
    errors?: ApiErrorBody['errors'],
    readonly retryAfterMs?: number,
  ) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.errors = errors
  }

  get detail(): string {
    return this.message
  }

  /** No response from the server (offline, DNS, CORS…). */
  get isNetwork(): boolean {
    return this.status === 0
  }
}

export interface RequestOptions {
  method?: string
  query?: Record<string, string | number | undefined>
  body?: unknown
  signal?: AbortSignal
  expectedUser?: string
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const qs = params.toString()
  return `${API_BASE}${path}${qs ? `?${qs}` : ''}`
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ApiErrorBody).detail === 'string' &&
    typeof (value as ApiErrorBody).code === 'string'
  )
}

async function toApiError(response: Response): Promise<ApiError> {
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // Non-JSON error page (proxy, gateway): fall through to the generic error.
  }
  const retryAfter = response.headers.get('Retry-After')?.trim()
  const retryAfterMs = retryAfter === undefined
    ? undefined
    : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now()
  const delay = retryAfterMs !== undefined && Number.isFinite(retryAfterMs)
    ? Math.max(0, retryAfterMs)
    : undefined
  if (isErrorBody(body)) return new ApiError(response.status, body.code, body.detail, body.errors, delay)
  return new ApiError(response.status, 'http_error', `Erro inesperado do servidor (${response.status}).`, undefined, delay)
}

/** Low-level request; returns the raw `Response` once it is `ok`. */
export async function request(path: string, options: RequestOptions = {}): Promise<Response> {
  const method = (options.method ?? 'GET').toUpperCase()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (!SAFE_METHODS.has(method)) headers[CSRF_HEADER] = CSRF_VALUE
  if (options.expectedUser !== undefined) headers[EXPECTED_USER_HEADER] = options.expectedUser
  let body: string | undefined
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }

  let response: Response
  try {
    response = await fetch(buildUrl(path, options.query), {
      method,
      headers,
      body,
      credentials: 'include',
      signal: options.signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError(0, 'network_error', 'Sem conexão com o servidor.')
  }
  if (!response.ok) throw await toApiError(response)
  return response
}

/** JSON request; `204 No Content` resolves to `undefined`. */
export async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await request(path, options)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export async function requestText(path: string, options: RequestOptions = {}): Promise<string> {
  return (await request(path, options)).text()
}

/** POST /sync with local (camelCase) rows; `normalize` comes from the domain layer. */
export async function postSync(
  payload: SyncRequest,
  normalize: (name: string) => string,
  signal?: AbortSignal,
  expectedUser?: string,
): Promise<SyncResponse> {
  const response = await requestJson<ApiSyncResponse>('/sync', {
    method: 'POST',
    body: syncRequestToApi(payload),
    signal,
    expectedUser,
  })
  return syncResponseFromApi(response, normalize)
}
