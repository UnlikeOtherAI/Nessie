import { ApiClientError } from '@nessie/client-core'
import type { FinanceClientRef, FinanceNativeDocument } from '@nessie/schemas'
export { formatFinanceDisplayMoney as nativeDocumentMoney } from '../finance-display-money'
import { NativeDocumentSnapshotSchema, type NativeDocumentSnapshot, type NativeDocumentKind,
  type NativeDocumentPoint } from './contracts'

export type NativeDocumentFailure = 'pending' | 'denied' | 'notFound' | 'invalidRoute' | 'history'
  | 'limit' | 'unavailable'
export const nativeDocumentFailure = (error: unknown): NativeDocumentFailure => {
  if (!(error instanceof ApiClientError)) return 'unavailable'
  if (error.status === 401 || error.status === 403) return 'denied'
  if (error.status === 404) return 'notFound'
  if (error.code === 'FINANCE_NATIVE_READ_LIMIT_EXCEEDED') return 'limit'
  if (error.code === 'FINANCE_NATIVE_READ_INVALID_HISTORY') return 'history'
  if (error.code && ['FINANCE_NATIVE_READ_INVALID_REQUEST', 'FINANCE_NATIVE_READ_INVALID_CURSOR',
    'FINANCE_NATIVE_READ_INVALID_BOUNDARY'].includes(error.code)) return 'invalidRoute'
  return 'unavailable'
}
export const nativeDocumentDate = (value: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value))
export const nativeDocumentPath = (kind: NativeDocumentKind, id?: string,
  snapshot?: NativeDocumentSnapshot): string => {
  const query = new URLSearchParams()
  for (const key of ['throughSequence', 'knownThrough', 'effectiveThrough'] as const)
    if (snapshot?.[key] !== undefined) query.set(key, snapshot[key])
  return '/finance/live/' + (kind === 'invoice' ? 'invoices' : 'credits')
    + (id ? '/' + encodeURIComponent(id) : '') + (query.size ? '?' + query : '')
}
export const nativeDocumentSnapshotFromParams = (ledgerId: string, params: URLSearchParams): NativeDocumentSnapshot =>
  NativeDocumentSnapshotSchema.parse({ ledgerId, ...Object.fromEntries(
    ['throughSequence', 'knownThrough', 'effectiveThrough'].flatMap(key => params.has(key)
      ? [[key, params.get(key)]] : [])) })
export const sameNativeClient = (a: FinanceClientRef, b: FinanceClientRef): boolean =>
  a.provider === b.provider && a.organizationId === b.organizationId && a.teamId === b.teamId
  && a.authorityBindingId === b.authorityBindingId && a.nativeObjectId === b.nativeObjectId
  && a.nativeRecordId === b.nativeRecordId
export const documentAtPoint = (document: FinanceNativeDocument, point: NativeDocumentPoint): boolean =>
  document.authority.ledger.kind === 'native' && document.authority.ledger.ledgerId === point.ledgerId
  && document.authority.ledger.organizationId === point.organizationId
  && document.authority.ledger.teamId === point.teamId
export const matchesNativePoint = (point: NativeDocumentPoint, snapshot: NativeDocumentSnapshot,
  organizationId?: string, teamId?: string): boolean => point.ledgerId === snapshot.ledgerId
  && point.organizationId === organizationId && point.teamId === teamId
  && (snapshot.throughSequence === undefined || point.throughSequence === snapshot.throughSequence)
  && (snapshot.knownThrough === undefined || point.knownThrough === snapshot.knownThrough)
  && (snapshot.effectiveThrough === undefined || point.effectiveThrough === snapshot.effectiveThrough)
export const sameNativePoint = (a: NativeDocumentPoint, b: NativeDocumentPoint): boolean =>
  matchesNativePoint(a, b, b.organizationId, b.teamId)
export const nativeSnapshot = (point: NativeDocumentPoint): NativeDocumentSnapshot => ({ ledgerId: point.ledgerId,
  throughSequence: point.throughSequence, knownThrough: point.knownThrough, effectiveThrough: point.effectiveThrough })
