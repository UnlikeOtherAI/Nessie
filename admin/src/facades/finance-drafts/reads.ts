import {
  FinanceClientErrorDetailsSchema, FinanceDraftCapabilitiesSchema, FinanceDraftInventorySchema,
  FinanceDraftRecordSchema, type FinanceDraftInventoryQuery,
} from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useActiveFinanceEntity } from '../finance-entities/active-entity'
import { useFinanceGetRead, useScopedFinanceRead } from '../finance-shared/read'

export const draftFailure = (error: unknown): string => {
  if (!(error instanceof ApiClientError)) return 'unavailable'
  const source = FinanceClientErrorDetailsSchema.safeParse(error.details)
  if (source.success) return 'client:' + source.data.state
  if (error.code === 'FINANCE_DRAFT_REVISION_CONFLICT') return 'conflict'
  if (error.code === 'FINANCE_DRAFT_KEY_CONFLICT') return 'keyConflict'
  return error.status === 403 || error.status === 401 ? 'denied' : error.status === 404 ? 'notFound'
    : error.status === 410 ? 'gone' : 'unavailable'
}

export const useFinanceDraftCapabilities = (enabled = true) => useScopedFinanceRead(
  ['draft-capabilities'], '/api/v1/finance/drafts/capabilities', FinanceDraftCapabilitiesSchema, { enabled },
)

export const useFinanceDraftInventory = (query: FinanceDraftInventoryQuery, enabled: boolean) => {
  const { activeEntityId, isLoading: entityLoading, entitySelectionInvalid } = useActiveFinanceEntity()
  return useFinanceGetRead(
    ['draft-inventory', activeEntityId, entitySelectionInvalid, query], '/api/v1/finance/drafts', FinanceDraftInventorySchema, {
      enabled: enabled && !entityLoading && !entitySelectionInvalid,
      params: activeEntityId ? { ...query, entityId: activeEntityId } : query,
      verify: (data, admission) => data.drafts.every(row =>
        row.organizationId === admission.organizationId && row.teamId === admission.teamId),
    },
  )
}

export const useFinanceDraftRecord = (id: string, enabled: boolean) => {
  const { activeEntityId, isLoading: entityLoading, entitySelectionInvalid } = useActiveFinanceEntity()
  return useScopedFinanceRead(
    ['draft-record', activeEntityId, entitySelectionInvalid, id],
    `/api/v1/finance/drafts/${encodeURIComponent(id)}`,
    FinanceDraftRecordSchema,
    {
      enabled: enabled && !entityLoading && !entitySelectionInvalid,
      params: activeEntityId ? { entityId: activeEntityId } : undefined,
      verify: data => data.id === id,
    },
  )
}
