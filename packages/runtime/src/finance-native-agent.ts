import type { AuthorizedActionContext, FinanceNativeDocument } from '@nessie/schemas'
import type { FinanceNativeAgentRead, FinanceNativeAgentRecover } from '@nessie/schemas/finance-native-agent'
import type { FinanceNativeIssuerState, FinanceNativeRecoveredOperation } from '@nessie/schemas/finance-native-operations'
import type { FinanceNativeSourceDelivery } from './finance-native-source.js'

type CommercialDocument = Omit<Extract<FinanceNativeDocument, { kind: 'invoice' }>, 'association'>
  | Omit<Extract<FinanceNativeDocument, { kind: 'credit' }>, 'association'>
export type FinanceNativeAgentResult =
  | { kind: 'document'; document: CommercialDocument; labels: 'historical_commercial_evidence';
      customerAvailability: 'not_asserted' }
  | { kind: 'issuer_configuration'; issuer: FinanceNativeIssuerState; labels: 'historical_issuer_configuration' }
  | FinanceNativeRecoveredOperation

/** In-process API-owned preparation. Closures and opaque delivery handles never cross JSON transport. */
export type FinanceNativeAgentPreparedRead = {
  readonly delivery: FinanceNativeSourceDelivery
  read(): Promise<FinanceNativeAgentResult>
  recheck(): Promise<void>
}
export type FinanceNativeAgentAdapter = {
  prepareRead(actor: AuthorizedActionContext, input: FinanceNativeAgentRead,
    runtime: { runId: string }): Promise<FinanceNativeAgentPreparedRead>
  prepareRecovery(actor: AuthorizedActionContext, input: FinanceNativeAgentRecover,
    runtime: { runId: string }): Promise<FinanceNativeAgentPreparedRead>
}
