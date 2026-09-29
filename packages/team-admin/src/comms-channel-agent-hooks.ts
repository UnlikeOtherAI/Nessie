import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminActor } from '@nessie/schemas'

import { isChannelBindableAgent } from './agent-record.js'
import { commsAgentRoleAuthorized } from './comms-channel-responder.js'
import { bindCommsRoomAgent, ensureCommsEndpointRoom } from './comms-endpoint-room.js'
import type { InternalEventInstallHooks } from './internal-event-install-hooks.js'
import { INTERNAL_EVENT_NEEDS_A_PERSON, type TriggerConfigRefusal } from './trigger-config-refusal.js'

/*
 * Who may put an agent on a Clients channel, where its threads open, who is
 * told when it stops and who may read its trigger beside an owner
 * (docs/plans/2026-09-28-comms/event-triggers.md §7, C§4.2) — the install hooks
 * of `clients.customer_message`, and the two structural checks the channel
 * page's own doorway (`setClientsRespondingAgent`) asks first so it can refuse
 * with the Clients codes.
 *
 * Kept apart from the writer: the hook table imports this module when it
 * loads, so nothing here may import the trigger resolver that reads the table.
 */

type Client = PrismaClient | Prisma.TransactionClient

/** Why an endpoint takes no agent: only a connected Facebook or Instagram channel does. */
export const CLIENTS_AGENT_UNAVAILABLE =
  'agents answer connected Facebook and Instagram channels only; this channel takes none'
export const CLIENTS_AGENT_NOT_ELIGIBLE =
  'answers customers as the business, so it is a team agent that is not system-managed, archived or external'
export const CLIENTS_AGENT_NOT_AUTHORIZED =
  'only a person who manages this channel, or an organisation owner or admin, may choose its agent'

/** The endpoint as the checks read it, or null when it takes no agent. */
export const clientsAgentEndpoint = async (
  client: Client,
  input: { organizationId: string; endpointId: string },
) => {
  const endpoint = await client.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: {
      id: true, organizationId: true, teamId: true, label: true, provider: true, status: true, roomChannelId: true,
    },
  })
  if (!endpoint) return { kind: 'missing' as const }
  if ((endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram') || endpoint.status === 'disconnected') {
    return { kind: 'unavailable' as const, endpoint }
  }
  return { kind: 'available' as const, endpoint }
}

/**
 * Whether an agent may answer a Clients channel: a team agent of the
 * organisation that is not system-managed, archived, private, the Personal
 * Assistant or an external product's. A private agent is its owner's alone —
 * the database refuses to bind one anywhere but its owner's home conversation
 * (`reject_private_agent_binding`) — and a channel the whole team answers is
 * not that.
 */
export const clientsAgentEligible = async (
  client: Client,
  input: { organizationId: string; agentId: string },
): Promise<boolean> => {
  const agent = await client.agent.findUnique({
    where: { id: input.agentId },
    select: {
      organizationId: true, systemManaged: true, deletedAt: true,
      visibility: true, agentKind: true, executionMode: true,
    },
  })
  return agent !== null
    && agent.organizationId === input.organizationId
    && !agent.systemManaged
    && agent.deletedAt === null
    && agent.visibility === 'team'
    && isChannelBindableAgent(agent)
}

const onEndpoint = (reason: string): TriggerConfigRefusal => ({ path: 'endpointId', reason })

const authorize: NonNullable<InternalEventInstallHooks['authorize']> = async (tx, input) => {
  // A customer's wake stands on a person's decision: nobody behind the
  // create, edit or resume is nobody to re-check at the next fire.
  if (!input.author) return { path: 'config', reason: INTERNAL_EVENT_NEEDS_A_PERSON }
  const endpoint = await clientsAgentEndpoint(tx, { organizationId: input.organizationId, endpointId: input.scopeRef })
  if (endpoint.kind !== 'available') return onEndpoint(CLIENTS_AGENT_UNAVAILABLE)
  const authorized = await commsAgentRoleAuthorized(tx, {
    endpointId: input.scopeRef, grantedByUserId: input.author.userId, organizationId: input.organizationId,
  })
  if (!authorized) return onEndpoint(CLIENTS_AGENT_NOT_AUTHORIZED)
  if (!await clientsAgentEligible(tx, { organizationId: input.organizationId, agentId: input.agent.id })) {
    return onEndpoint(`${input.agent.name} may not be installed here: it ${CLIENTS_AGENT_NOT_ELIGIBLE}`)
  }
  return null
}

/**
 * The endpoint's activity room, created on its first agent, with the agent
 * bound in it. Under the endpoint's advisory lock — every Clients writer's
 * first lock — so a room is created once.
 */
const resolveTargetChannel: NonNullable<InternalEventInstallHooks['resolveTargetChannel']> = async (tx, input) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.scopeRef}))`
  const endpoint = await tx.commsEndpoint.findFirstOrThrow({
    where: { id: input.scopeRef, organizationId: input.organizationId },
    select: { id: true, organizationId: true, teamId: true, label: true, roomChannelId: true },
  })
  const room = await ensureCommsEndpointRoom(tx, endpoint)
  await bindCommsRoomAgent(tx, { channelId: room.id, agentId: input.agentId })
  return { channelId: room.id }
}

/** The channel's live managers; with none left, its organisation's owners and admins, so somebody is told. */
const healthRecipients: NonNullable<InternalEventInstallHooks['healthRecipients']> = async (prisma, trigger) => {
  const managers = await prisma.commsEndpointGrant.findMany({
    where: { endpointId: trigger.scopeRef, role: 'manager' },
    select: { userId: true },
  })
  const live = await prisma.organizationMember.findMany({
    where: {
      organizationId: trigger.organizationId,
      deactivatedAt: null,
      userId: { in: managers.map((grant) => grant.userId) },
    },
    select: { userId: true },
  })
  const fallback = live.length > 0 ? [] : await prisma.organizationMember.findMany({
    where: { organizationId: trigger.organizationId, deactivatedAt: null, role: { in: ['owner', 'admin'] } },
    select: { userId: true },
  })
  return {
    userIds: [...new Set([...live, ...fallback].map((member) => member.userId))].sort(),
    commsEndpointId: trigger.scopeRef,
    path: `/comms/accounts/${trigger.scopeRef}`,
  }
}

/** Beside an owner: an organisation admin, or a person who manages the channel. */
const readableBy: NonNullable<InternalEventInstallHooks['readableBy']> = async (prisma, input) => {
  const organizationId = input.actor.tenant.organizationId
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.scopeRef, organizationId }, select: { id: true },
  })
  if (!endpoint || input.actor.actor.actorType !== 'user') return false
  if (isAdminActor(input.actor)) return true
  const grant = await prisma.commsEndpointGrant.findUnique({
    where: { endpointId_userId: { endpointId: endpoint.id, userId: input.actor.actor.actorId } },
    select: { role: true },
  })
  return grant?.role === 'manager'
}

export const clientsCustomerMessageInstallHooks: InternalEventInstallHooks = {
  authorize,
  resolveTargetChannel,
  healthRecipients,
  readableBy,
}
