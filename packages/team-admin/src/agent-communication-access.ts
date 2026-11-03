import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { canUserReadDisclosureBasis, isAgentAccessibleToActor, resolveOriginalActorEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { buildAccessibleThreadWhere } from './agent-record.js'
import { isAgentVisibleForConversations } from './agent-conversations.js'

export const communicationBasisSchema = z.array(z.object({
  scopeId: z.string().min(1), scopeType: z.string().min(1),
}))
export const communicationSourcesSchema = z.array(z.object({
  sourceAuthorUserId: z.string().min(1).nullable(), sourceChannelId: z.string().min(1),
}))

/** Consumed lineage is internal; public DTOs contain only the readable exchange. */
export type AgentCommunicationReadSource = {
  channels: Array<{ id: string; visibility: string; type: string; systemChannelType: string | null }>
  channelIds: string[]
  agentIds: string[]
  basis: z.infer<typeof communicationBasisSchema>
  disclosureSources: z.infer<typeof communicationSourcesSchema>
}
export type AgentCommunicationReadObserver = (source: AgentCommunicationReadSource) => void

export const communicationThreadWhere = (actor: AuthorizedActionContext) => buildAccessibleThreadWhere({
  organizationId: actor.tenant.organizationId,
  teamId: actor.tenant.teamId ?? '',
  userId: actor.actor.actorId,
  includeAllOrgChannels: false,
})

export const canReadCommunicationAgent = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string,
): Promise<boolean> => {
  if (!actor.tenant.teamId || actor.actor.actorType !== 'user') return false
  const liveEntitlements = await resolveOriginalActorEntitlements(prisma, actor)
  if (await isAgentAccessibleToActor(prisma, actor, agentId, liveEntitlements)) return true
  const systemAgent = await prisma.agent.findFirst({
    where: { id: agentId, systemManaged: true, deletedAt: null,
      OR: [{ organizationId: actor.tenant.organizationId }, { organizationId: null }] },
    select: { id: true },
  })
  return Boolean(systemAgent) && await isAgentVisibleForConversations(prisma, {
      sourceActor: actor,
      agentId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
      userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity, liveEntitlements,
    })
}

export const readCommunicationBasis = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  input: { agentId: string; channelId: string; basis: unknown; sources: unknown; messageId?: string },
): Promise<AgentCommunicationReadSource | null> => {
  const basis = communicationBasisSchema.safeParse(input.basis)
  const sources = communicationSourcesSchema.safeParse(input.sources)
  if (!basis.success || !sources.success || !actor.tenant.teamId) return null
  if (!await canUserReadDisclosureBasis(prisma, {
    agentId: input.agentId, basis: basis.data, channelId: input.channelId,
    disclosureSources: sources.data, messageId: input.messageId ?? null, organizationId: actor.tenant.organizationId,
    uoaIdentity: actor.actionContext.uoaIdentity, userId: actor.actor.actorId,
  })) return null
  const channel = await prisma.channel.findUnique({
    where: { id: input.channelId },
    select: { id: true, visibility: true, type: true, systemChannelType: true },
  })
  if (!channel) return null
  return {
    channels: [channel], channelIds: [input.channelId], agentIds: [input.agentId],
    basis: basis.data, disclosureSources: sources.data,
  }
}
