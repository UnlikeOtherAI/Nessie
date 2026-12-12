import { FinanceDraftCapabilitiesSchema, FinanceDraftInventorySchema, FinanceDraftRecordSchema,
  FinanceClientErrorDetailsSchema,
  type FinanceDraftInventoryQuery } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

export const draftFailure = (error: unknown): string => {
  if (!(error instanceof ApiClientError)) return 'unavailable'
  const source = FinanceClientErrorDetailsSchema.safeParse(error.details)
  if (source.success) return 'client:' + source.data.state
  if (error.code === 'FINANCE_DRAFT_REVISION_CONFLICT') return 'conflict'
  if (error.code === 'FINANCE_DRAFT_KEY_CONFLICT') return 'keyConflict'
  return error.status === 403 || error.status === 401 ? 'denied' : error.status === 404 ? 'notFound'
    : error.status === 410 ? 'gone' : 'unavailable'
}
export const useFinanceDraftCapabilities = (enabled = true) => {
  const api = useApiClient(); const admission = useFinancePageAdmission()
  return useFinancePageRead(['draft-capabilities'], async () => {
    const data = FinanceDraftCapabilitiesSchema.parse(await api.get('/api/v1/finance/drafts/capabilities'))
    if (data.organizationId !== admission.organizationId || data.teamId !== admission.teamId)
      throw new Error('Finance scope mismatch')
    return data
  }, enabled)
}
export const useFinanceDraftInventory = (query: FinanceDraftInventoryQuery, enabled: boolean) => {
  const api = useApiClient(); const admission = useFinancePageAdmission()
  return useFinancePageRead(['draft-inventory', query], async () => {
    const params = new URLSearchParams(Object.entries(query).filter(([,value]) => value !== undefined)
      .map(([key,value]) => [key, String(value)]))
    const data = FinanceDraftInventorySchema.parse(await api.get('/api/v1/finance/drafts?' + params))
    if (data.drafts.some(row => row.organizationId !== admission.organizationId || row.teamId !== admission.teamId))
      throw new Error('Finance scope mismatch')
    return data
  }, enabled)
}
export const useFinanceDraftRecord = (id: string, enabled: boolean) => {
  const api = useApiClient(); const admission = useFinancePageAdmission()
  return useFinancePageRead(['draft-record', id], async () => {
    const data = FinanceDraftRecordSchema.parse(await api.get('/api/v1/finance/drafts/' + encodeURIComponent(id)))
    if (data.id !== id || data.organizationId !== admission.organizationId || data.teamId !== admission.teamId)
      throw new Error('Finance scope mismatch')
    return data
  }, enabled)
}
