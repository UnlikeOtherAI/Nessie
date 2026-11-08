import { FinanceDraftEvidencePageSchema, type FinanceDraftEvidencePage,
  type FinanceDraftEvidenceQuery } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

/** Same strict response fence for directory reads and the fresh one-file acceptance read. */
export const readFinanceDraftEvidence = async (api: ApiClient, request: FinanceDraftEvidenceQuery,
  scope: FinanceDraftEvidencePage['scope']) => {
  const data = FinanceDraftEvidencePageSchema.parse(await api.post('/api/finance/drafts/evidence/query', request))
  if (data.requestId !== request.requestId || data.scope.organizationId !== scope.organizationId
    || data.scope.teamId !== scope.teamId || data.scope.actorId !== scope.actorId
    || data.source.kind !== request.source.kind || data.source.id !== request.source.id
    || data.search !== request.search || data.page !== request.page || data.pageSize !== request.pageSize
    || data.files.some(file => !request.attachmentIds.includes(file.id))) throw new Error('Finance evidence changed')
  return data
}
export const useFinanceDraftEvidence = (request: FinanceDraftEvidenceQuery | null) => {
  const api = useApiClient(); const actor = useFinancePageAdmission()
  const scope = { organizationId: actor.organizationId!, teamId: actor.teamId!, actorId: actor.principalId! }
  return useFinancePageRead(['draft-evidence', request], async () => {
    if (!request) throw new Error('Finance evidence source missing')
    return readFinanceDraftEvidence(api, request, scope)
  }, Boolean(request))
}
