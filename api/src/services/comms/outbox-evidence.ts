import { z } from 'zod'
import { canAccessAttachment, canReadDashboardConversation } from '@nessie/dashboard'
import { OutboxEvidenceSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../../routes/types.js'
import { createKnowledgeAccess } from '../../routes/knowledge-base-access.js'
import { findThreadForUser } from '../message-read-state.js'
import { loadVisibleDeepWaterRun } from '../deepwater-research-run-access.js'
import { loadCommsConversationAccess } from './access.js'

type Reference = z.infer<typeof OutboxEvidenceSchema>
const uuid = (value: string | null | undefined) => z.string().uuid().safeParse(value).data

/** References never grant access. Each internal kind asks the resource's ordinary read predicate. */
export const outboxEvidenceReader = (deps: RouteDeps) => async (
  actor: AuthorizedActionContext, references: Reference[],
): Promise<Reference[]> => {
  const scope = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity, sourceActor: actor }
  const knowledge = references.some(reference => reference.kind === 'document') ? createKnowledgeAccess(deps) : null
  const viewer = knowledge ? await knowledge.buildViewer(actor) : null
  const available = async (reference: Reference): Promise<boolean> => {
    if (/^https?:\/\//u.test(reference.href)) return true
    const path = new URL(reference.href, 'https://outbox.invalid').pathname
    const segments = path.split('/').filter(Boolean)
    const resourceId = reference.resourceId ?? uuid(segments.at(-1))
    if (!resourceId) return false
    if (reference.kind === 'document' && knowledge && viewer) {
      const page = await knowledge.provider.getPage(scope.organizationId, resourceId)
      return Boolean(page && !await knowledge.pageSpaceAccessFailure(actor, page, viewer, 'read', true))
    }
    if (reference.kind === 'dashboard') return canReadDashboardConversation(deps.prisma,
      { ...scope, dashboardId: resourceId })
    if (reference.kind === 'file') {
      const file = await deps.prisma.attachment.findUnique({ where: { id: resourceId } })
      return Boolean(file && await canAccessAttachment(deps.prisma, file, scope))
    }
    if (reference.kind === 'research') return Boolean(await loadVisibleDeepWaterRun(deps, { ...scope,
      runId: resourceId }))
    if (reference.kind === 'conversation') {
      if (path.startsWith('/comms/conversations/')) {
        return Boolean((await loadCommsConversationAccess(deps.prisma, actor, resourceId))?.permissions.canRead)
      }
      return Boolean(await findThreadForUser(deps.prisma, resourceId, scope.userId, scope.organizationId,
        scope.teamId, scope.uoaIdentity, actor.actionContext.uoaTeamRoles, actor))
    }
    if (reference.kind === 'record' && path.startsWith('/comms/customers/')) {
      return Boolean(await deps.prisma.commsContact.findFirst({ where: { id: resourceId,
        organizationId: scope.organizationId, teamId: scope.teamId }, select: { id: true } }))
    }
    return false
  }
  // Bounded by the prepared-item schema (50 references). No bytes or document bodies are copied.
  const result: Reference[] = []
  for (const reference of references) result.push({ ...reference, available: await available(reference) })
  return result
}
