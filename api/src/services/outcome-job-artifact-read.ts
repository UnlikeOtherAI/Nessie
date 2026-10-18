import { resolveSpecialistViewer } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { canAccessAttachment } from '@nessie/dashboard'

/** Presenter seam for the existing attachment ACL, `canAccessAttachment`. */
export const canReadOutcomeJobAttachment = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  attachmentId: string,
): Promise<boolean> => {
  if (context.actor.actorType !== 'user') return false
  const viewer = await resolveSpecialistViewer(prisma, context)
  const attachment = await prisma.attachment.findFirst({
    where: { id: attachmentId, organizationId: context.tenant.organizationId, removedAt: null },
    select: { id: true, organizationId: true, messageId: true, knowledgePageId: true,
      emailMessageId: true, commsMessageId: true, taskId: true, executorCommandId: true, uploaderId: true },
  })
  return attachment ? canAccessAttachment(prisma, attachment, {
      sourceActor: context,
    organizationId: context.tenant.organizationId,
    teamId: selectedTeamIdOf(context.tenant),
    userId: context.actor.actorId,
    uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: viewer.entitlements,
    uoaTeamRoles: viewer.entitlements.kind === 'uoa' ? { ...viewer.entitlements.teamRoles } : undefined,
  }) : false
}
