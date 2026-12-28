/**
 * Shared API client.
 *
 * Authentication is cookie based (HttpOnly session cookie + readable CSRF
 * cookie). No token or user object is persisted in browser storage.
 */

export type Row = Record<string, any>
export type Page<T> = { count: number; skip: number; limit: number; items: T[] }

export type Role =
  | 'admin'
  | 'manager'
  | 'pharmacist'
  | 'cashier'
  | 'stock_clerk'
  | 'accountant'
  | 'hr'

export type UserOut = {
  id: number
  username: string
  email: string
  first_name: string
  last_name: string
  role: Role
  phone: string | null
  is_active: boolean
}

export type BranchRef = { id: number; name: string; code?: string }

export type SessionResponse = {
  user: UserOut
  csrf_token?: string
  expires_at?: string
  /** Branch list the session may use. Optional: /branches is server-scoped. */
  branches?: BranchRef[]
  allowed_branches?: BranchRef[]
  permissions?: string[]
}

export type ApiConfig = {
  currency_code: string
  currency_symbol: string
  locale: string
  timezone: string
  api_version: string
  /** Optional server-side defaults; local constants are used when absent. */
  expiry_alert_days?: number
  max_report_days?: number
  features?: Record<string, boolean>
}

const SESSION_KEYS = ['pharmacore.token', 'pharmacore.user', 'pharmacore.csrf', 'pharmacore.branch']
const CSRF_COOKIE = 'pharmacore_csrf'
let csrfMemory: string | null = null

function safeStorage(task: (storage: Storage) => void) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) task(window.localStorage)
  } catch {
    /* storage may be disabled (private mode / privacy settings) */
  }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null
  const prefix = `${name}=`
  for (const part of document.cookie.split(';')) {
    const cookie = part.trim()
    if (cookie.startsWith(prefix)) {
      try {
        return decodeURIComponent(cookie.slice(prefix.length))
      } catch {
        return cookie.slice(prefix.length)
      }
    }
  }
  return null
}

export function getCsrfToken(): string | null {
  return readCookie(CSRF_COOKIE) || csrfMemory
}

export function rememberCsrfToken(token?: string | null) {
  if (token) csrfMemory = token
}

/** Clears all client-side session state, including the branch view preference. */
export function clearSession() {
  csrfMemory = null
  safeStorage((storage) => SESSION_KEYS.forEach((key) => storage.removeItem(key)))
}

function handleUnauthorized() {
  clearSession()
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.assign('/login')
  }
}

const SAFE_MESSAGES: Record<number, string> = {
  400: 'Please check the information you entered and try again.',
  401: 'Your session has expired. Please sign in again.',
  403: 'You do not have permission to do that.',
  404: 'The requested record could not be found.',
  405: 'That action is not available right now.',
  409: 'This change conflicts with existing records. Refresh and try again.',
  422: 'Some fields are invalid. Please review your entries.',
  429: 'Too many requests. Please wait a moment and try again.',
  500: 'The server could not complete the request. Please try again.',
  502: 'The server could not complete the request. Please try again.',
  503: 'The service is temporarily unavailable. Please try again.',
  504: 'The service took too long to respond. Please try again.',
}

/** User-facing error messages never include raw server detail. */
export function messageForStatus(status: number): string {
  return SAFE_MESSAGES[status] || 'Something went wrong. Please try again.'
}

export class ApiError extends Error {
  readonly status: number
  /** Field names only (never server-generated messages). */
  readonly fields: string[]

  constructor(status: number, fields: string[] = []) {
    super(messageForStatus(status))
    this.name = 'ApiError'
    this.status = status
    this.fields = fields
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  })
  const result = search.toString()
  return result ? `?${result}` : ''
}

export type RequestOptions = {
  headers?: Record<string, string>
  skipAuthRedirect?: boolean
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export async function api<T>(path: string, init: RequestInit = {}, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(init.headers)
  Object.entries(options.headers || {}).forEach(([key, value]) => headers.set(key, value))

  const method = (init.method || 'GET').toUpperCase()
  if (!SAFE_METHODS.has(method)) {
    const csrf = getCsrfToken()
    if (csrf) headers.set('X-CSRF-Token', csrf)
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  }

  const base = import.meta.env.VITE_API_BASE_URL || '/api'
  const response = await fetch(`${base}${path}`, { ...init, headers, credentials: 'include' })

  if (!response.ok) {
    const isBranchCheck = path.startsWith('/branches/unlock') || path.startsWith('/branches/switch')
    if (response.status === 401 && !options.skipAuthRedirect && !isBranchCheck) handleUnauthorized()
      let fields: string[] = []
      try {
        const body = (await response.json()) as { detail?: unknown }
        if (Array.isArray(body?.detail)) {
          fields = body.detail
            .map((entry: any) => {
              const loc = Array.isArray(entry?.loc) ? entry.loc.slice(1) : []
              return loc.length ? loc.join('.') : ''
            })
            .filter(Boolean)
            .slice(0, 8)
        }
      } catch {
        /* non-JSON error response: use the status-based message only */
      }
    throw new ApiError(response.status, fields)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const get = <T,>(path: string, options: RequestOptions = {}) => api<T>(path, undefined, options)
export const post = <T,>(path: string, body: unknown, options: RequestOptions = {}) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) }, options)
export const patch = <T,>(path: string, body: unknown, options: RequestOptions = {}) =>
  api<T>(path, { method: 'PATCH', body: JSON.stringify(body) }, options)
export const remove = <T,>(path: string, options: RequestOptions = {}) =>
  api<T>(path, { method: 'DELETE' }, options)

/** Unique key for retried writes (sales, transfers). */
export function idempotencyKey(): string {
  const cryptoRef = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined
  if (cryptoRef && typeof cryptoRef.randomUUID === 'function') return cryptoRef.randomUUID()
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

// ---- Typed endpoint helpers -------------------------------------------------

export type ProductImportResult = {
  rows: number
  created: number
  updated: number
  skipped: number
  errors: string[]
}

export const getConfig = () => get<ApiConfig>('/config')
export const getSession = (options: RequestOptions = {}) => get<SessionResponse>('/auth/me', options)

/** CSV contents are posted as text; the API adds the CSRF header via post(). */
export const importProducts = (content: string, filename?: string) =>
  post<ProductImportResult>('/catalog/products/import', { content, filename })

export async function loginRequest(username: string, password: string): Promise<SessionResponse> {
  const result = await post<SessionResponse>('/auth/login', { username, password }, { skipAuthRedirect: true })
  rememberCsrfToken(result.csrf_token)
  return result
}

export function logoutRequest() {
  return post<{ logged_out?: boolean; revoked?: boolean }>(
    '/auth/logout',
    {},
    { skipAuthRedirect: true },
  )
}
