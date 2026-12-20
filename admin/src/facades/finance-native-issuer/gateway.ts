import type { ApiClient } from '@nessie/client-core'
import { ApiClientError } from '@nessie/client-core'
import { FinanceNativeMutationResultSchema, FinanceNativeSeriesSchema, type FinanceNativeSeries } from '@nessie/schemas'
import { FinanceNativeIssuerStateSchema, FinanceNativeRecoveredOperationSchema,
  type FinanceNativeIssuerState } from '@nessie/schemas/finance-native-operations'
import { FinanceNativeSetupReconciliationSchema, type FinanceNativeSetupReconciliation } from '@nessie/schemas/finance-native-setup'
import { FinanceNativeTransportContextSchema } from '@nessie/schemas/finance-native-transport'
import { z } from 'zod'
import type { IssuerAttempt } from './attempts'

/** Owner 14 adapts its strict context discovery here. These observations never authorize the server. */
export type FinanceNativeIssuerContext = {
  organizationId: string; teamId: string; ledgerId: string | null
  actions: { view: boolean; configure: boolean; createSeries: boolean }
}
export type FinanceNativeIssuerGateway = {
  context(): Promise<FinanceNativeIssuerContext>
  issuer(ledgerId: string, version?: number): Promise<FinanceNativeIssuerState | null>
  series(ledgerId: string): Promise<FinanceNativeSeries[]>
  execute(attempt: IssuerAttempt): Promise<unknown>
  recover(attempt: IssuerAttempt): Promise<unknown>
  reconcileSetup?(attempt: Extract<IssuerAttempt, { action: 'issuer.configure' }>): Promise<FinanceNativeSetupReconciliation>
}
/** Parse owner 14's exact discovery; policy observations never establish legal effect readiness. */
export const issuerContextFromTransport = (input: unknown): FinanceNativeIssuerContext => {
  const value = FinanceNativeTransportContextSchema.parse(input)
  const view = value.admittedActions.some(pair => pair.resourceType === 'finance_issuer' && pair.action === 'view')
  const admin = value.admittedActions.some(pair => pair.resourceType === 'finance_issuer' && pair.action === 'admin')
  return { organizationId: value.organizationId, teamId: value.teamId, ledgerId: value.ledger?.id ?? null,
    actions: { view, configure: admin, createSeries: admin } }
}

const withEntityQuery = (path: string, entityId?: string | null, extra: Record<string, string> = {}): string => {
  const params = new URLSearchParams(extra)
  if (entityId) params.set('entityId', entityId)
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

/** Parent supplies a bounded canonical series inventory; absence never becomes an empty list. */
export const createFinanceNativeIssuerGateway = (
  api: ApiClient,
  inventory: FinanceNativeIssuerGateway['series'],
  entityId?: string | null,
): FinanceNativeIssuerGateway => ({
  reconcileSetup: async attempt => FinanceNativeSetupReconciliationSchema.parse(
    await api.post(withEntityQuery('/api/v1/finance/native/issuer/reconcile', entityId), attempt.command)),
  context: async () => issuerContextFromTransport(
    await api.get(withEntityQuery('/api/v1/finance/native/context', entityId))),
  series: inventory,
  issuer: async (ledgerId, version) => {
    const query: Record<string, string> = version !== undefined
      ? { ledgerId, version: String(version) }
      : { ledgerId }
    const value = await api.get(withEntityQuery('/api/v1/finance/native/issuer', entityId, query))
    return value === null ? null : FinanceNativeIssuerStateSchema.parse(value)
  },
  execute: async attempt => FinanceNativeMutationResultSchema.parse(attempt.action === 'issuer.configure'
    ? await api.put(withEntityQuery('/api/v1/finance/native/issuer', entityId), attempt.command)
    : await api.post(withEntityQuery('/api/v1/finance/native/series', entityId), attempt.command)),
  recover: async attempt => FinanceNativeRecoveredOperationSchema.parse(await api.get('/api/v1/finance/native/operations/'
    + encodeURIComponent(attempt.command.key) + '?'
    + new URLSearchParams({ ledgerId: attempt.command.ledgerId, action: attempt.action }))),
})

export const validateIssuerSeries = (rows: unknown[], ledgerId: string, issuerId?: string) =>
  z.array(FinanceNativeSeriesSchema).max(100).parse(rows).map(row => {
  if (row.ledgerId !== ledgerId || issuerId && row.issuerId !== issuerId) throw new Error('Finance series scope mismatch')
  return row
})
export type IssuerFailure = 'unavailable' | 'denied' | 'conflict' | 'collision' | 'invalid' | 'storage'
export const issuerFailure = (error: unknown): IssuerFailure => {
  if (!(error instanceof ApiClientError)) return 'unavailable'
  if (error.status === 401 || error.status === 403) return 'denied'
  if (error.code === 'FINANCE_NATIVE_STALE_ISSUER' || error.code === 'FINANCE_NATIVE_SERIES_CONFLICT'
    || error.code === 'FINANCE_NATIVE_SETUP_NAMESPACE_CONFLICT' || error.code === 'FINANCE_NATIVE_ISSUER_MISMATCH') return 'conflict'
  if (error.code === 'FINANCE_NATIVE_OPERATION_COLLISION') return 'collision'
  return error.status === 400 || error.status === 422 ? 'invalid' : 'unavailable'
}
