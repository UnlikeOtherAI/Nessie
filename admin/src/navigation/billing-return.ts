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
    sessionStorage.setItem(key, JSON.stringify({ path, expiresAt: Date.now() + MAX_AGE_MS }))
  } catch { /* Optional doorway. */ }
}

export const readBillingReturn = (): string | null => {
  const key = storageKey()
  if (!key) return null
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (!value || typeof value !== 'object') return null
    const stored = value as { path?: unknown; expiresAt?: unknown }
    const path = billingReturnPath(stored.path)
    if (!path || typeof stored.expiresAt !== 'number' || stored.expiresAt <= Date.now()) {
      sessionStorage.removeItem(key)
      return null
    }
    return path
  } catch { return null }
}

export const clearBillingReturn = (): void => {
  const key = storageKey()
  if (!key) return
  try { sessionStorage.removeItem(key) } catch { /* The entry also expires. */ }
}
