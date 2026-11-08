import { createHash } from 'node:crypto'
import type { FinanceNativeAction } from '@nessie/schemas'

/** Only strict parsed JSON intent enters this encoder. Arrays retain their economically relevant order. */
export const canonicalFinanceNativeJson = (value: unknown): string => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalFinanceNativeJson).join(',') + ']'
  if (typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype)
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':'
      + canonicalFinanceNativeJson((value as Record<string, unknown>)[key])).join(',') + '}'
  throw new TypeError('FINANCE_NATIVE_NON_JSON_COMMITMENT')
}
export const financeNativeHash = (value: unknown): string =>
  createHash('sha256').update(canonicalFinanceNativeJson(value), 'utf8').digest('hex')
export const financeNativeInputCommitment = (action: FinanceNativeAction, command: unknown): string =>
  financeNativeHash({ commitmentVersion: 'finance-native-command-v1', contractVersion: 1, action, command })

/** Keep the committed parsed intent fixed across waits and trusted writer callbacks. */
export const freezeFinanceNativeIntent = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) freezeFinanceNativeIntent(child)
    Object.freeze(value)
  }
  return value
}
