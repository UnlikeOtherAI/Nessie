import { Prisma, type PrismaClient } from '@prisma/client'
import { AGENT_PORTRAIT_OWNER_KIND, agentWorkingInTeamWhere, enqueueQueueJob, selectedTeamIdOf } from '@nessie/db'
import { captureSavedActorAuthority, type UoaAssuranceResolver } from '@nessie/runtime'
import {
  AGENT_PORTRAIT_DRAW_TOPIC, portraitCardJobKey,
  type AgentPortraitCardRequest, type AuthorizedActionContext,
} from '@nessie/schemas'
import { authorizeAgentPortraitTarget, lockAgentPortraitTarget, sameAgentAvatarStyle } from '@nessie/team-admin'
import type { LoadedAgentCard } from './agent-cards.js'

export class PortraitCardUnavailable extends Error {}

export const preparePortraitCardResponse = async (input: {
  prisma: PrismaClient
  card: LoadedAgentCard
  request: AgentPortraitCardRequest
  actionKey: string
  actor: AuthorizedActionContext
  assuranceResolver?: UoaAssuranceResolver
}) => {
  const { prisma, card, request, actionKey, actor, assuranceResolver } = input
  const userId = actor.actor.actorId
  const organizationId = card.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  if (request.teamId !== teamId || actor.tenant.organizationId !== organizationId
    || card.respondentUserIds.length !== 1 || card.respondentUserIds[0] !== userId
    || !['default', 'generate'].includes(actionKey)) throw new PortraitCardUnavailable()
  const target = await authorizeAgentPortraitTarget(prisma, actor, request.targetAgentId, assuranceResolver)
  if (!target || target.personal !== request.personal) throw new PortraitCardUnavailable()
  if (actionKey === 'generate' && (target.lockedStyle
    ? !sameAgentAvatarStyle(request.lockedStyle, target.lockedStyle) : !!request.lockedStyle)) {
    throw new PortraitCardUnavailable()
  }

  return async (tx: Prisma.TransactionClient) => {
    await lockAgentPortraitTarget(tx, organizationId, request, userId)
    const scope = { organizationId, teamId, userId }
    const authority = await captureSavedActorAuthority(tx, scope, actor)
    if (!authority.origin) throw new PortraitCardUnavailable()
    // A newer confirmed choice always wins, including Use default. All card
    // effects for this profile use the same lock before saving a portrait.
    await tx.$executeRaw`
      UPDATE agent_cards SET portrait_request = jsonb_set(portrait_request, '{outcome}', '"superseded"')
      WHERE organization_id = ${organizationId}::uuid AND status = 'resolved' AND id <> ${card.id}::uuid
        AND portrait_request->>'targetAgentId' = ${request.targetAgentId}
        AND portrait_request->>'outcome' = 'pending'
        AND (${!request.personal} OR resolved_by_user_id = ${userId}::uuid)
    `
    const agentWhere = {
      id: request.targetAgentId, organizationId, deletedAt: null, systemManaged: false,
      AND: [agentWorkingInTeamWhere(teamId)],
    } as const
    if (actionKey === 'default') {
      if (request.personal) {
        await tx.agentPortrait.deleteMany({
          where: {
            ownerKind: AGENT_PORTRAIT_OWNER_KIND.PERSONAL_ASSISTANT,
            ownerId: organizationId,
            memberKey: userId,
          },
        })
      } else {
        const cleared = await tx.agent.updateMany({
          where: { ...agentWhere, AND: [...agentWhere.AND], ownerUserId: target.agent.ownerUserId,
            visibility: target.agent.visibility },
          data: {
            avatarAttachmentId: null, avatarBackgroundColor: null, avatarOrigin: null, avatarStyle: Prisma.DbNull,
          },
        })
        if (!cleared.count) throw new PortraitCardUnavailable()
      }
      await tx.agentCard.update({ where: { id: card.id }, data: { portraitRequest: { ...request, outcome: 'default' } } })
      return
    }
    const current = request.personal ? null : await tx.agent.findFirst({
      where: { ...agentWhere, AND: [...agentWhere.AND] }, select: { avatarAttachmentId: true },
    })
    if (!request.personal && !current) throw new PortraitCardUnavailable()
    await tx.agentCard.update({
      where: { id: card.id },
      data: { portraitRequest: { ...request, outcome: 'pending', previousAttachmentId: current?.avatarAttachmentId ?? null } },
    })
    const queued = await enqueueQueueJob(tx, {
      topic: AGENT_PORTRAIT_DRAW_TOPIC,
      idempotencyKey: portraitCardJobKey(card.id),
      maxAttempts: 2,
      payload: { billing: scope, target: { kind: 'card', cardId: card.id, origin: authority.origin } },
    })
    if (!queued) throw new PortraitCardUnavailable()
  }
}
