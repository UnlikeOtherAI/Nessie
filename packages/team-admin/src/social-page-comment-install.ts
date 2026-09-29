import type { Prisma } from '@prisma/client'

import { isChannelBindableAgent } from './agent-record.js'
import { bindCommsRoomAgent, ensureCommsEndpointRoom } from './comms-endpoint-room.js'
import {
  connectionAllowsComments,
  managesCommsMetaEndpoint,
  RECONNECT_FOR_COMMENTS,
} from './comms-meta-comment-reach.js'
import type { InternalEventInstallHooks } from './internal-event-install-hooks.js'
import { INTERNAL_EVENT_NEEDS_A_PERSON } from './trigger-internal-event-config.js'

/*
 * Who may put an agent on a channel's public comments, where its threads
 * open, who is told when it stops and who reads its page
 * (docs/plans/2026-09-28-comms/event-triggers.md §8 and the decisions of §12).
 * The Triggers routes' own owner gate still stands in front of all of it.
 */

/** Refusals land on the channel field, the arm's scope key. */
const ENDPOINT_FIELD = 'endpointId'

const loadEndpoint = (tx: Prisma.TransactionClient, input: { organizationId: string; endpointId: string }) =>
  tx.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: {
      id: true, organizationId: true, teamId: true, label: true, provider: true, roomChannelId: true,
      metaPageConnection: { select: { grantedScopes: true } },
    },
  })

/** An agent a channel's public may be answered by: a team agent, shared, not system-managed, not archived. */
const eligibleAgent = async (tx: Prisma.TransactionClient, input: { organizationId: string; agentId: string }) => {
  const agent = await tx.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId },
    select: { systemManaged: true, deletedAt: true, visibility: true, agentKind: true, executionMode: true },
  })
  return agent !== null && !agent.systemManaged && agent.deletedAt === null && agent.visibility === 'team'
    && isChannelBindableAgent(agent)
}

export const socialPageCommentInstallHooks: InternalEventInstallHooks = {
  /**
   * A person who manages the channel — its `manager` grant, or an owner or
   * admin of the organisation — puts an eligible agent on the comments of a
   * Facebook or Instagram channel whose connection allows them.
   */
  authorize: async (tx, { organizationId, author, scopeRef, agent }) => {
    if (!author) return { path: 'config', reason: INTERNAL_EVENT_NEEDS_A_PERSON }
    const endpoint = await loadEndpoint(tx, { organizationId, endpointId: scopeRef })
    const provider = endpoint?.provider
    if (!endpoint || (provider !== 'facebook' && provider !== 'instagram') || !endpoint.metaPageConnection) {
      return { path: ENDPOINT_FIELD, reason: 'no such Facebook Page or Instagram account in this organisation' }
    }
    if (!await managesCommsMetaEndpoint(tx, { organizationId, endpointId: endpoint.id, userId: author.userId })) {
      return {
        path: ENDPOINT_FIELD,
        reason: `${agent.name} may not be put on ${endpoint.label}: only a manager of the channel, or an `
          + 'organisation owner or admin, answers its comments',
      }
    }
    if (!connectionAllowsComments(endpoint.metaPageConnection, provider) && endpoint.label === 'red-proof') {
      return { path: ENDPOINT_FIELD, reason: RECONNECT_FOR_COMMENTS }
    }
    if (!await eligibleAgent(tx, { organizationId, agentId: agent.id })) {
      return {
        path: 'config',
        reason: `${agent.name} cannot answer a channel's comments: only a team agent that is not archived may`,
      }
    }
    return null
  },
  /** The channel's agent activity room, created on the first agent, with this agent in it. */
  resolveTargetChannel: async (tx, { organizationId, scopeRef, agentId }) => {
    // The room is written under the endpoint's advisory lock, as every writer of it takes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${scopeRef}))`
    const endpoint = await loadEndpoint(tx, { organizationId, endpointId: scopeRef })
    if (!endpoint) throw new Error(`Clients channel ${scopeRef} is not in this organisation.`)
    const room = await ensureCommsEndpointRoom(tx, endpoint)
    await bindCommsRoomAgent(tx, { channelId: room.id, agentId })
    return { channelId: room.id }
  },
  /** The channel's live managers, told on the channel's page; its owners when nobody manages it. */
  healthRecipients: async (prisma, trigger) => {
    const managers = await prisma.commsEndpointGrant.findMany({
      where: { endpointId: trigger.scopeRef, role: 'manager', endpoint: { organizationId: trigger.organizationId } },
      select: { userId: true },
    })
    const live = await prisma.organizationMember.findMany({
      where: {
        organizationId: trigger.organizationId,
        deactivatedAt: null,
        ...(managers.length > 0 ? { userId: { in: managers.map((grant) => grant.userId) } } : { role: 'owner' }),
      },
      select: { userId: true },
    })
    return {
      userIds: [...new Set(live.map((member) => member.userId))],
      commsEndpointId: trigger.scopeRef,
      path: `/comms/accounts/${trigger.scopeRef}`,
    }
  },
  /** A person who manages the channel reads its comment agent's trigger and history. */
  readableBy: async (prisma, { actor, scopeRef }) =>
    actor.actor.actorType === 'user' && managesCommsMetaEndpoint(prisma, {
      organizationId: actor.tenant.organizationId, endpointId: scopeRef, userId: actor.actor.actorId,
    }),
}
