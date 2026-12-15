import type { PrismaClient } from '@prisma/client'
import { viewerHoldsPageShare, type SpaceViewer, type KnowledgeSpaceRecord } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** A direct grant on this native document, issued by its personal-space owner to this human actor. */
export const currentDirectPageShare = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, viewer: SpaceViewer,
  space: KnowledgeSpaceRecord,
  page: { id: string; kind: string; projectId: string; status: string; deletedAt: string | null },
) => {
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== viewer.userId || actor.actionContext.agentCredentialId
    || !viewer.team || viewer.team.teamId !== actor.tenant.teamId
    || actor.tenant.organizationId !== space.organizationId || page.kind !== 'document'
    || space.deletedAt || space.ownerAgentId || !space.userId
    || space.visibility !== 'private' || space.projectId !== page.projectId) return null
  if (!await viewerHoldsPageShare(prisma, { organizationId: space.organizationId, actorType: 'user',
    page, viewer, minimum: 'view' })) return null
  const share = await prisma.knowledgePageShare.findFirst({ where: { organizationId: space.organizationId,
    pageId: page.id, spaceId: space.id, granteeUserId: viewer.userId, grantedByUserId: space.userId },
    select: { id: true } })
  return share && { id: share.id, teamId: viewer.team.teamId }
}
