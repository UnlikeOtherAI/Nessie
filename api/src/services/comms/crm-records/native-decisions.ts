import { APPROVAL_ACTIONS, ApprovalRequestRecordSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { getApprovalRequest, listApprovalRequests, resolveApprovalRequest } from '../../approvals.js'
import { projectDeepCrmApprovalDisplays, type DeepCrmApprovalDisplayDeps } from '../../deepcrm-approval-display.js'
import { CrmRecordError } from './provider.js'

const ACTION = APPROVAL_ACTIONS.deepCrmToolContinue

/** Only native CRM decisions. Generic tool, publishing and customer-send approvals are never forwarded. */
export const createCrmNativeDecisions = (deps: DeepCrmApprovalDisplayDeps & {
  prisma: PrismaClient; humanAuthority?: HumanAuthorityAdmission
}) => {
  const read = async (actor: AuthorizedActionContext, id: string) => {
    if (actor.actor.actorType !== 'user') throw new CrmRecordError(403, 'CRM_DECISION_FORBIDDEN')
    const row = await getApprovalRequest(deps.prisma, id, actor)
    if (!row || row.action !== ACTION) throw new CrmRecordError(404, 'CRM_DECISION_NOT_FOUND')
    return ApprovalRequestRecordSchema.parse(row)
  }
  const display = async (actor: AuthorizedActionContext, rows: Awaited<ReturnType<typeof read>>[]) =>
    projectDeepCrmApprovalDisplays(deps.prisma, rows, actor, deps)
  const get = async (actor: AuthorizedActionContext, id: string) => {
    const row = (await display(actor, [await read(actor, id)]))[0]
    if (!row) throw new CrmRecordError(404, 'CRM_DECISION_NOT_FOUND')
    return row
  }
  return {
    async list(actor: AuthorizedActionContext, query: { status?: string; cursor?: string; limit?: number }) {
      const page = await listApprovalRequests(deps.prisma, actor, { ...query, action: ACTION })
      return { ...page, data: await display(actor, page.data.map(row => ApprovalRequestRecordSchema.parse(row))) }
    },
    get,
    async decide(actor: AuthorizedActionContext, id: string, resolution: 'approved' | 'rejected', note?: string) {
      await read(actor, id)
      const result = await resolveApprovalRequest(deps.prisma, id, actor, resolution, note, deps.humanAuthority)
      if (!result) throw new CrmRecordError(404, 'CRM_DECISION_NOT_FOUND')
      if ('error' in result && result.error) return { code: result.error, error: result.error }
      return { approval: await get(actor, id) }
    },
  }
}
