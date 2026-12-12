import type { PrismaClient } from '@prisma/client'
import { loadSpaceViewer, readKnowledgeFileVersionAttachment, TaskSetSourceError } from '@nessie/knowledge'
import { consumeActorHumanAuthority, resolveDisclosureViewer, resolveLiveEntitlements,
  type LiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

/** A bare attachment id must pass the same exact-version checks as Documents. */
export const canReadDocumentAttachment = async (prisma: PrismaClient,
  attachment: { id: string; knowledgePageId: string | null }, input: {
    organizationId: string; teamId: string; userId: string
    sourceActor?: AuthorizedActionContext; liveEntitlements?: LiveEntitlements
  },
): Promise<boolean> => {
  const { organizationId, teamId, userId, sourceActor } = input
  if (!teamId || (sourceActor && (sourceActor.actor.actorType !== 'user' || sourceActor.actor.actorId !== userId))) {
    return false
  }
  const versions = await prisma.knowledgePageVersion.findMany({ where: { attachmentId: attachment.id,
    ...(attachment.knowledgePageId ? { pageId: attachment.knowledgePageId } : {}),
    page: { organizationId, teamId, deletedAt: null, kind: 'file', privateToAgentId: null },
  }, select: { id: true, pageId: true } })
  if (!versions.length) return false
  const proof = sourceActor && await consumeActorHumanAuthority(prisma, sourceActor)
  const liveEntitlements = proof?.status === 'allowed' ? proof.entitlements : input.liveEntitlements
    ?? (sourceActor?.actionContext.uoaIdentity ? undefined
      : await resolveLiveEntitlements(prisma, { organizationId, userId }))
  if (!liveEntitlements) return false
  const actorType = 'user'
  const [viewer, disclosureViewer] = await Promise.all([
    loadSpaceViewer(prisma, organizationId, { actorType, actorId: userId }, { teamId, liveEntitlements }),
    resolveDisclosureViewer(prisma, organizationId, userId, { teamId, liveEntitlements, sourceActor }),
  ])
  if (disclosureViewer.kind !== 'user') return false
  for (const { id, pageId } of versions) {
    try {
      const readableId = await readKnowledgeFileVersionAttachment({ prisma, organizationId, actorType, viewer,
        disclosureViewer }, { pageId, versionId: id }, teamId)
      if (readableId === attachment.id) return true
    } catch (error) {
      if (!(error instanceof TaskSetSourceError)) throw error
    }
  }
  return false
}
