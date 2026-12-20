import { TaskDetailRecordSchema, TaskAttachmentListSchema, FinanceDraftEvidenceSourceSchema,
  FinanceDraftFileMetadataSchema, type FinanceDraftEvidenceSource, FinanceDraftEvidencePageSchema,
  type FinanceDraftEvidencePage,
  type FinanceDraftEvidenceQuery } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'

/** Same strict response fence for directory reads and the fresh one-file acceptance read. */
export const readFinanceDraftEvidence = async (api: ApiClient, request: FinanceDraftEvidenceQuery,
  scope: FinanceDraftEvidencePage['scope']) => {
  const data = FinanceDraftEvidencePageSchema.parse(await api.post('/api/v1/finance/drafts/evidence/query', request))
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

/** Labels and ticket references come from the canonical human reader, never the attachment name. */
export const readFinanceEvidenceTicket = async (api: ApiClient, ticketId: string, organizationId: string) => {
  const task = TaskDetailRecordSchema.parse(await api.get('/api/v1/tasks/' + ticketId))
  const result = TaskAttachmentListSchema.parse(await api.get('/api/v1/tasks/' + ticketId + '/attachments'))
  if (task.id !== ticketId || task.organizationId !== organizationId
    || result.attachments.some(file => file.taskId !== ticketId)) throw new Error('Evidence source changed')
  const files = result.attachments.filter(file => !file.removed && (!file.external || file.external.status === 'stored'))
  return { task, files, ids: files.map(file => file.id) }
}
export const financeEvidencePreviewPath = (source: FinanceDraftEvidenceSource, attachmentId: string) =>
  '/api/v1/finance/drafts/evidence/' + source.kind + '/' + source.id + '/files/' + attachmentId

export const readLinkedFinanceEvidence = async (
  api: ApiClient,
  draftId: string,
  attachmentId: string,
  entityId?: string | null,
) => {
  const query = entityId ? '?' + new URLSearchParams({ entityId }).toString() : ''
  const base = '/api/v1/finance/drafts/' + draftId + '/files/' + attachmentId
  const file = FinanceDraftFileMetadataSchema.parse(await api.get(base + '/metadata' + query))
  if (file.id !== attachmentId) throw new Error('Finance file identity mismatch')
  const source = FinanceDraftEvidenceSourceSchema.parse(await api.get(base + '/source' + query))
  return { file, source }
}
