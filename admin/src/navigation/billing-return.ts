import {
  clearBillingReturnPath,
  readBillingReturnPath,
  rememberBillingReturnPath,
} from '../lib/billing-return-state'
import { surfaceScreen } from './surface-lookup'

/** A return is a registered screen only: no external URL, intent or automatic action. */
export const billingReturnPath = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null
  if (value.includes('?') || value.includes('#') || !surfaceScreen(value)) return null
  if (value === '/admin/billing' || value === '/settings/usage') return null
  return value
}

export const rememberBillingReturn = (pathname: string): void => {
  const path = billingReturnPath(pathname)
  if (path) rememberBillingReturnPath(path)
}

export const readBillingReturn = (): string | null => {
  const stored = readBillingReturnPath()
  const path = billingReturnPath(stored)
  if (stored && !path) clearBillingReturnPath()
  return path
}

export const clearBillingReturn = (): void => clearBillingReturnPath()
