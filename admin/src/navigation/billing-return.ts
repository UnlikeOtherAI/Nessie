import { scopedContentStorageKey } from '../lib/team-content-context'
import { surfaceScreen } from './surface-lookup'

const MAX_AGE_MS = 30 * 60 * 1000
const storageKey = () => scopedContentStorageKey('billing:return')

/** A return is a registered screen only: no external URL, intent or automatic action. */
export const billingReturnPath = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null
  if (value.includes('?') || value.includes('#') || !surfaceScreen(value)) return null
  if (value === '/admin/billing' || value === '/settings/usage') return null
  return value
}

export const rememberBillingReturn = (pathname: string): void => {
  const key = storageKey()
  const path = billingReturnPath(pathname)
  if (!key || !path) return
  try {
    const previous = readStoredBillingReturn(key)
    sessionStorage.setItem(key, JSON.stringify({
      ...(previous?.purchaseId ? { purchaseId: previous.purchaseId } : {}),
      path,
      expiresAt: Date.now() + MAX_AGE_MS,
    }))
  } catch { /* Optional doorway. */ }
}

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
    const path = billingReturnPath(stored.path) ?? undefined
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

/** Persist only UOA's opaque purchase reference beside the scoped return path. */
export const rememberBillingPurchaseId = (value: unknown): void => {
  const key = storageKey()
  if (!key) return
  const previous = readStoredBillingReturn(key)
  const purchaseId = typeof value === 'string' && value.length > 0 && value.length <= 256
    ? value
    : undefined
  try {
    if (!previous?.path && !purchaseId) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, JSON.stringify({
      ...(previous?.path ? { path: previous.path } : {}),
      ...(purchaseId ? { purchaseId } : {}),
      expiresAt: Date.now() + MAX_AGE_MS,
    }))
  } catch { /* The external handoff remains available without local storage. */ }
}

export const readBillingPurchaseId = (): string | null => {
  const key = storageKey()
  if (!key) return null
  return readStoredBillingReturn(key)?.purchaseId ?? null
}

export const clearBillingPurchaseId = (): void => rememberBillingPurchaseId(null)

export const readBillingReturn = (): string | null => {
  const key = storageKey()
  if (!key) return null
  return readStoredBillingReturn(key)?.path ?? null
}

export const clearBillingReturn = (): void => {
  const key = storageKey()
  if (!key) return
  const previous = readStoredBillingReturn(key)
  try {
    if (previous?.purchaseId) {
      sessionStorage.setItem(key, JSON.stringify({
        purchaseId: previous.purchaseId,
        expiresAt: previous.expiresAt,
      }))
    } else {
      sessionStorage.removeItem(key)
    }
  } catch { /* The entry also expires. */ }
}
