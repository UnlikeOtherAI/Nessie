import type { PrismaClient } from '@prisma/client'
import { claimThreadRunOrPend, enqueueRunExecution, lockThreadRunSlot, selectedTeamIdOf } from '@nessie/db'
import {
  parseAgentId, parseChannelId, parseThreadId, parseUserId, withActionContext,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { deliverGlobalAgentBrief, recordManualStartDelivery } from '@nessie/team-admin'

import { openGlobalAgentHome } from './global-agent-home.js'

/** The board route checks access before handing its context to the person's
 * Project Manager. This is a platform brief, never words attributed to them.
 */
export const openBoardProjectManager = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; boardId: string; projectId: string },
) => {
  const actor = input.actorContext
  // The person's Project Manager home in the team the board is in (the selected one).
  const home = await openGlobalAgentHome(prisma, {
    organizationId: actor.tenant.organizationId, slug: 'project-manager',
    teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
  })
  if (!home) throw new Error('Project Manager blueprint is missing')
  const requester = withActionContext(actor, {
    agentId: parseAgentId(home.agentId), channelId: parseChannelId(home.channel.id),
    effectiveUserId: parseUserId(actor.actor.actorId), threadId: parseThreadId(home.threadId),
  })
  await prisma.$transaction(async (tx) => {
    await lockThreadRunSlot(tx, { agentId: home.agentId, threadId: home.threadId })
    const existing = await tx.message.findFirst({
      where: { threadId: home.threadId, metadata: { path: ['boardRequestId'], equals: actor.actionContext.requestId } },
      select: { id: true },
    })
    if (existing) return
    const receipt = actor.actor.actorType === 'user'
      ? await recordManualStartDelivery(tx, actor, { agentId: home.agentId }, {
        kind: 'board_project_manager', subjectId: input.boardId, actionKey: actor.actionContext.requestId,
      })
      : undefined
    if (receipt?.replay) return
    await deliverGlobalAgentBrief(tx, { claimThreadRunOrPend, enqueueRunExecution }, {
      agentId: home.agentId,
      content: 'The person opened Project Manager from Configure Board Settings. '
        + `The board is ${input.boardId}, in project ${input.projectId}. `
        + 'Read its current columns, ticket types and agent workflows. Briefly say what is already configured '
        + 'and ask what work they want automated. Opening this conversation does not request a configuration change. '
        + 'Keep these board and project references for the conversation; do not guess another board.',
      destinationChannelId: home.channel.id,
      idempotencyKey: `board-project-manager:${actor.actionContext.requestId}`,
      metadata: { boardRequestId: actor.actionContext.requestId,
        projectManagerBoard: { boardId: input.boardId, projectId: input.projectId } },
      organizationId: actor.tenant.organizationId,
      requesterActorContext: requester,
      threadId: home.threadId,
    }, receipt?.triggerDeliveryId)
  })
  return home
}
