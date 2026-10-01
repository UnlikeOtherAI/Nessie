import type { FastifyBaseLogger } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import {
  consumeOriginalNotificationProducer,
  freshTeamAuthority,
  readCurrentTeamNotificationRecipient,
  recheckCurrentTeamNotificationRecipient,
  runWithCurrentTeamNotificationRecipient,
} from '@nessie/runtime'

/** The grant has already committed; its bell row uses the recipient's original source. */
export const writeKnowledgeShareAttention = async (
  prisma: PrismaClient,
  log: FastifyBaseLogger,
  input: { actorUserId: string; granteeUserId: string; organizationId: string; pageId: string },
): Promise<void> => {
  try {
    const author = await freshTeamAuthority()
    if (author.scope.principalKind !== 'user' || author.scope.principalId !== input.actorUserId
      || author.scope.organizationId !== input.organizationId) {
      throw new TeamScopeError('The original document sharer is required.')
    }
    const recipient = await readCurrentTeamNotificationRecipient(input.granteeUserId)
    if (!recipient) throw new TeamScopeError('The original registered document recipient is unavailable.')
    await runWithCurrentTeamNotificationRecipient(recipient, async (current) => {
      const scope = current.scope
      if (scope.principalKind !== 'user' || scope.principalId !== input.granteeUserId
        || scope.organizationId !== author.scope.organizationId || scope.teamId !== author.scope.teamId) {
        throw new TeamScopeError('The original document recipient changed.')
      }
      await prisma.$transaction(async (tx) => {
        await consumeOriginalNotificationProducer()
        const page = await tx.knowledgePage.findFirst({
          where: { id: input.pageId, organizationId: scope.organizationId, teamId: scope.teamId,
            deletedAt: null, status: { not: 'archived' } },
          select: { id: true },
        })
        if (!page) throw new TeamScopeError('The shared document is unavailable to its original recipient.')
        const eventKey = `knowledge-shared:${input.pageId}:${scope.principalId}`
        await tx.userAlert.upsert({
          where: { organizationId_teamId_userId_eventKey: {
            organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.principalId, eventKey,
          } },
          create: { actorUserId: author.scope.principalId, eventKey, kind: 'knowledge_shared',
            knowledgePageId: page.id, organizationId: scope.organizationId, teamId: scope.teamId,
            userId: scope.principalId },
          update: {},
          select: { id: true },
        })
        await recheckCurrentTeamNotificationRecipient()
      })
    })
  } catch (error) {
    // The share remains the durable act. A refused bell write is recorded as
    // unavailable rather than pretending that an alert was delivered.
    log.warn({ err: error, knowledgePageId: input.pageId, granteeUserId: input.granteeUserId },
      'knowledge share notification was not written')
  }
}
