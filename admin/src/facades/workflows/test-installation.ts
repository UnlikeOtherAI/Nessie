import { MAX_PAGE_LIMIT, WorkflowInstallationRecordSchema } from '@nessie/schemas'
import type { ApiClient } from '@nessie/client-core'
import type { WorkflowInstallationRecord } from '../../lib/api-client'
import { createPageContinuation } from '../pagination/continuation'

/** Look up the saved template live before deciding whether an install is needed. */
export const findWorkflowTestInstallation = async (api: ApiClient, workflowTemplateId: string) => {
  const continuation = createPageContinuation()
  let cursor: string | undefined
  let active: WorkflowInstallationRecord | undefined
  do {
    const params = new URLSearchParams({ workflowTemplateId, limit: String(MAX_PAGE_LIMIT) })
    if (cursor) params.set('cursor', cursor)
    const page = await api.getPage<WorkflowInstallationRecord[]>(`/api/workflow-installations?${params}`,
      WorkflowInstallationRecordSchema.array())
    cursor = continuation(page.meta)
    for (const entry of page.data) {
      if (entry.workflowTemplateId !== workflowTemplateId || !entry.active) continue
      if (entry.status === 'active') return entry
      active ??= entry
    }
  } while (cursor)
  return active
}
