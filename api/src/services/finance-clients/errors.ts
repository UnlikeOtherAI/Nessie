import { z } from 'zod'
import type { FinanceClientFailureState } from '@nessie/schemas'
import { CustomerProviderError } from '@nessie/team-admin'
import type { FinanceAuthorityReject } from '../finance-authority.js'
import { CrmRecordError } from '../comms/crm-records/provider.js'

export class FinanceClientError extends Error {
  constructor(public readonly status: number, public readonly state: FinanceClientFailureState,
    public readonly code: string, public readonly namespaceId?: string) { super(code) }
}
export const financeClientFailure = (error: unknown): FinanceClientError => {
  if (error instanceof FinanceClientError) return error
  if (error instanceof CustomerProviderError) return new FinanceClientError(
    error.code === 'UNAUTHORIZED' ? 403 : 503,
    error.code === 'UNAUTHORIZED' ? 'denied' : 'unavailable',
    error.code === 'UNAUTHORIZED' ? 'FINANCE_CLIENT_DENIED' : 'FINANCE_CLIENT_UNAVAILABLE')
  if (error instanceof CrmRecordError) {
    if (error.code === 'CRM_CREATE_ADMISSION_UNSUPPORTED')
      return new FinanceClientError(409, 'unsupported', 'FINANCE_CLIENT_CREATE_ADMISSION_UNSUPPORTED')
    if (error.code === 'CRM_SEARCH_UNSUPPORTED')
      return new FinanceClientError(409, 'unsupported', 'FINANCE_CLIENT_SEARCH_UNSUPPORTED')
    if (error.status === 403) return new FinanceClientError(403, 'denied', 'FINANCE_CLIENT_DENIED')
    if (error.status === 404) return new FinanceClientError(404, 'not_found', 'FINANCE_CLIENT_NOT_FOUND')
    if (error.status === 409) return new FinanceClientError(409, 'source_changed', 'FINANCE_CLIENT_SOURCE_CHANGED')
    if (error.code === 'CRM_SCHEMA_UNAVAILABLE')
      return new FinanceClientError(409, 'schema_mismatch', 'FINANCE_CLIENT_SCHEMA_MISMATCH')
  }
  if (error instanceof z.ZodError) return new FinanceClientError(502, 'schema_mismatch',
    'FINANCE_CLIENT_SCHEMA_MISMATCH')
  return new FinanceClientError(503, 'unavailable', 'FINANCE_CLIENT_UNAVAILABLE')
}

/** Authority failures stay distinct from CRM transport/schema failures; no new availability shape. */
export const financeClientAuthorityFailure: FinanceAuthorityReject = failure => {
  if (failure === 'not_found') throw new FinanceClientError(404, 'not_found', 'FINANCE_CLIENT_SCOPE_NOT_FOUND')
  if (failure === 'unavailable') throw new FinanceClientError(503, 'unavailable', 'FINANCE_CLIENT_AUTHORITY_UNAVAILABLE')
  if (failure === 'pilot_denied') throw new FinanceClientError(403, 'denied', 'FINANCE_CLIENT_PILOT_DENIED')
  throw new FinanceClientError(403, 'denied', 'FINANCE_CLIENT_AUTHORITY_DENIED')
}
