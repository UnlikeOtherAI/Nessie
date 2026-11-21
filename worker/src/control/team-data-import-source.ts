import type { PrismaClient } from '@prisma/client'
import { canAccessAttachment } from '@nessie/dashboard'
import { loadSpaceViewer, resolveKnowledgeFileVersionSource, TaskSetSourceError } from '@nessie/knowledge'
import { resolveDisclosureViewer, type LiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { checkPolicy } from '@nessie/team-admin'
import { TeamDataRefusalError, type TableImportSourceReference } from '@nessie/team-data'
import { restrictPrivateTicketKnowledge } from '../run/pa-tools/knowledge-access-viewers.js'
import { admitAttachmentRead, AttachmentReadRefused, type AttachmentReadContext } from '../run/pa-tools/attachment-read-access.js'

const missing = (): never => { throw new TeamDataRefusalError({ code: 'not_available', path: '/source',
  message: 'The original import file is no longer available to this request.' }) }

/** Reopen only the immutable file the original actor selected, using the read gates
 * of its original surface. A newer version or a later login cannot replace it. */
export const admitImportSource = async (
  prisma: PrismaClient, file: TableImportSourceReference, actor: AuthorizedActionContext,
  teamId: string, userId: string | null, admin: boolean, runRoom?: AttachmentReadContext['channel'],
  liveEntitlements?: LiveEntitlements, ticketScope?: { projectId: string; agentId: string },
) => {
  const organizationId = actor.tenant.organizationId
  if (file.kind === 'attachment') {
    if (file.id !== file.attachmentId || file.versionId !== null) return missing()
    const attachment = await prisma.attachment.findFirst({ where: { organizationId, id: file.attachmentId } })
    if (!attachment) return missing()
    if (runRoom) {
      try { await admitAttachmentRead({ prisma, actorContext: actor, channel: runRoom }, attachment) }
      catch (error) {
        if (error instanceof AttachmentReadRefused) return missing()
        throw error
      }
    } else if (!userId || !await canAccessAttachment(prisma, attachment, { organizationId, teamId, userId,
      isOrganizationAdmin: admin, liveEntitlements, sourceActor: actor, uoaIdentity: actor.actionContext.uoaIdentity,
      uoaTeamRoles: liveEntitlements?.kind === 'uoa' ? liveEntitlements.teamRoles : undefined })) return missing()
    return
  }
  if (!file.versionId) return missing()
  const principal = runRoom && userId ? { actorType: 'user' as const, actorId: userId } : actor.actor
  if (principal.actorType === 'service') return missing()
  const viewer = await loadSpaceViewer(prisma, organizationId, principal, { teamId, effectiveUserId: userId,
    liveEntitlements })
  if (!runRoom && !(await checkPolicy(prisma, { ...actor, actor: { ...actor.actor,
    roles: viewer.organizationRole ? [viewer.organizationRole] : [] } }, 'knowledge_page', 'read')).allowed) {
    return missing()
  }
  const disclosureViewer = await resolveDisclosureViewer(prisma, organizationId, userId, { teamId, sourceActor: actor,
    agentId: principal.actorType === 'agent' ? principal.actorId : undefined, liveEntitlements })
  if (ticketScope) restrictPrivateTicketKnowledge(viewer, disclosureViewer, ticketScope.projectId, ticketScope.agentId)
  try {
    const resolved = await resolveKnowledgeFileVersionSource({ prisma, organizationId,
      actorType: principal.actorType, viewer, disclosureViewer },
    { pageId: file.id, versionId: file.versionId }, { requireSpaceRead: Boolean(runRoom) })
    if (resolved.attachmentId !== file.attachmentId) return missing()
    if (!runRoom && (resolved.disclosure.disclosureSources.length || resolved.retainedBasisScopes.some(scope =>
      !(scope.scopeType === 'team' && scope.scopeId === teamId)
      && !(scope.scopeType === 'organization' && scope.scopeId === organizationId)))) return missing()
  } catch (error) {
    if (error instanceof TaskSetSourceError) return missing()
    throw error
  }
}
