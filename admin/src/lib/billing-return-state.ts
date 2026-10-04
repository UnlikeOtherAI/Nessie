import { scopedContentStorageKey } from './team-content-context'

const MAX_AGE_MS = 30 * 60 * 1000
const storageKey = () => scopedContentStorageKey('billing:return')

type StoredBillingReturn = { expiresAt: number; path?: string; purchaseId?: string }

const readStoredBillingReturn = (key: string): StoredBillingReturn | null => {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (!value || typeof value !== 'object') return null
    const stored = value as { path?: unknown; expiresAt?: unknown; purchaseId?: unknown }
    if (typeof stored.expiresAt !== 'number' || stored.expiresAt <= Date.now()) {
      sessionStorage.removeItem(key)
      return null
    }
    const path = typeof stored.path === 'string' && stored.path.length > 0 ? stored.path : undefined
    const purchaseId = typeof stored.purchaseId === 'string'
      && stored.purchaseId.length > 0 && stored.purchaseId.length <= 256
      ? stored.purchaseId
      : undefined
    if (stored.purchaseId !== undefined && !purchaseId) {
      const cleaned = { ...(path ? { path } : {}), expiresAt: stored.expiresAt }
      if (path) sessionStorage.setItem(key, JSON.stringify(cleaned))
      else sessionStorage.removeItem(key)
    }
    return path || purchaseId
      ? { expiresAt: stored.expiresAt, ...(path ? { path } : {}), ...(purchaseId ? { purchaseId } : {}) }
      : null
  } catch { return null }
}

const writeStoredBillingReturn = (
  state: Omit<StoredBillingReturn, 'expiresAt'>,
  expiresAt = Date.now() + MAX_AGE_MS,
): void => {
  const key = storageKey()
  if (!key) return
  try {
    if (!state.path && !state.purchaseId) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, JSON.stringify({ ...state, expiresAt }))
  } catch { /* Optional billing return state. */ }
}

/** Store a route that navigation has already validated, preserving the opaque purchase reference. */
export const rememberBillingReturnPath = (path: string): void => {
  const key = storageKey()
  if (!key) return
  const previous = readStoredBillingReturn(key)
  writeStoredBillingReturn({ path, ...(previous?.purchaseId ? { purchaseId: previous.purchaseId } : {}) })
}

/** Raw path is returned for navigation to validate against registered screens. */
export const readBillingReturnPath = (): string | null => {
  const key = storageKey()
  if (!key) return null
  return readStoredBillingReturn(key)?.path ?? null
}

export const clearBillingReturnPath = (): void => {
  const key = storageKey()
  if (!key) return
  const previous = readStoredBillingReturn(key)
  writeStoredBillingReturn(previous?.purchaseId ? { purchaseId: previous.purchaseId } : {}, previous?.expiresAt)
}

/** Persist only an opaque purchase reference in the existing scoped return record. */
export const rememberBillingPurchaseId = (value: unknown): void => {
  const key = storageKey()
  if (!key) return
  const previous = readStoredBillingReturn(key)
  const purchaseId = typeof value === 'string' && value.length > 0 && value.length <= 256
    ? value
    : undefined
  writeStoredBillingReturn({
    ...(previous?.path ? { path: previous.path } : {}),
    ...(purchaseId ? { purchaseId } : {}),
  })
}

export const readBillingPurchaseId = (): string | null => {
  const key = storageKey()
  if (!key) return null
  return readStoredBillingReturn(key)?.purchaseId ?? null
}

export const clearBillingPurchaseId = (): void => rememberBillingPurchaseId(null)
