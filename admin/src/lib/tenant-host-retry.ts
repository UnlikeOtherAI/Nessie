import { ApiClientError, AuthSessionApiError } from '@nessie/client-core'

export const TENANT_HOST_MAX_RETRIES = 3
const TENANT_HOST_RETRY_BASE_MS = 500
const TENANT_HOST_RETRY_CAP_MS = 4_000
const TRANSIENT_GATEWAY_STATUSES = new Set([502, 503, 504])
const DEFINITIVE_FORGET_STATUSES = new Set([401, 403, 404])

const isAbortError = (error: unknown): boolean =>
  (error instanceof Error || (typeof DOMException !== 'undefined' && error instanceof DOMException))
  && error.name === 'AbortError'

const httpErrorStatus = (error: unknown): number | null =>
  error instanceof ApiClientError || error instanceof AuthSessionApiError ? error.status : null

/**
 * Transient transport or gateway failures during rolling deploys or upstream
 * restarts. Retried with bounded jittered backoff before surfacing unavailable.
 */
export const isTransientTenantHostError = (error: unknown): boolean => {
  const status = httpErrorStatus(error)
  if (status !== null) return TRANSIENT_GATEWAY_STATUSES.has(status)
  return error instanceof TypeError || isAbortError(error)
}

/**
 * Transient 5xx or transport failures during a tenant team switch. Unlocks
 * `switched.current` so bounded retry or recovery can re-attempt the switch.
 */
export const isTransientTeamSwitchError = (error: unknown): boolean => {
  const status = httpErrorStatus(error)
  if (status !== null) return status >= 500 && status < 600
  return error instanceof TypeError || isAbortError(error)
}

export const shouldRetryTenantHostError = (failureCount: number, error: unknown): boolean =>
  failureCount < TENANT_HOST_MAX_RETRIES && isTransientTenantHostError(error)

export const tenantHostRetryDelay = (
  attemptIndex: number,
  random: () => number = Math.random,
): number => {
  const base = Math.min(TENANT_HOST_RETRY_BASE_MS * 2 ** Math.max(0, attemptIndex), TENANT_HOST_RETRY_CAP_MS)
  const clamped = Math.max(0, Math.min(1, random()))
  return base + Math.floor(clamped * (base * 0.5))
}

/**
 * Only definitive authorization or not-found refusals invalidate a remembered
 * tenant-team answer. Transient 5xx or network failures keep the cached seed
 * intact so the next recovery does not start from scratch.
 */
export const shouldForgetTenantTeamAnswer = (error: unknown): boolean => {
  const status = httpErrorStatus(error)
  return status !== null && DEFINITIVE_FORGET_STATUSES.has(status)
}
