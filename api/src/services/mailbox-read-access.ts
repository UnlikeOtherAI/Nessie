import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { canUserReadDisclosureBasis } from '@nessie/runtime'
import { canReadCommunicationAgent } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { buildDisclosureReadableThreadWhere } from './agent-read-primitives.js'

const basisSchema = z.array(z.object({ scopeId: z.string().min(1), scopeType: z.string().min(1) }))
const sourcesSchema = z.array(z.object({
  sourceAuthorUserId: z.string().min(1).nullable(),
  sourceChannelId: z.string().min(1),
}))

/** Queue records inherit their original conversation's audience and source lineage. */
export const canReadMailboxMessage = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  messageId: string,
): Promise<boolean> => {
  const teamId = actor.tenant.teamId
  if (!teamId || actor.actor.actorType !== 'user') return false
  const message = await prisma.agentMailboxMessage.findFirst({
    where: {
      id: messageId,
      organizationId: actor.tenant.organizationId,
      thread: buildDisclosureReadableThreadWhere({
        organizationId: actor.tenant.organizationId,
        teamId,
        userId: actor.actor.actorId,
      }),
    },
    select: {
      basis: true,
      disclosureSources: true,
      fromAgentId: true,
      toAgentId: true,
      thread: { select: { channelId: true } },
    },
  })
  if (!message?.thread) return false
  const basis = basisSchema.safeParse(message.basis)
  const sources = sourcesSchema.safeParse(message.disclosureSources)
  if (!basis.success || !sources.success) return false
  for (const agentId of new Set([message.fromAgentId, message.toAgentId])) {
    if (agentId && !(await canReadCommunicationAgent(prisma, actor, agentId))) return false
  }
  return canUserReadDisclosureBasis(prisma, {
    agentId: message.fromAgentId,
    basis: basis.data,
    channelId: message.thread.channelId,
    disclosureSources: sources.data,
    messageId: null,
    organizationId: actor.tenant.organizationId,
    readerTeamId: teamId,
    uoaIdentity: actor.actionContext.uoaIdentity,
    userId: actor.actor.actorId,
  })
}
