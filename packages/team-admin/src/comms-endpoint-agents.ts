import { Prisma, type PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import type {
  CommsAgentMode,
  CommsEndpointAgentCandidates,
  CommsEndpointAgents,
} from '@nessie/schemas'

import { isChannelBindableAgent } from './agent-record.js'
import { bindCommsRoomAgent, ensureCommsEndpointRoom, unbindCommsRoomAgents } from './comms-endpoint-room.js'
import { advanceCommsEndpointFences } from './comms-meta-connections.js'

/*
 * Which agent may work on which Clients channel, and how far it may go alone
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §2). One decision gives
 * an agent a channel — its access row — and `setCommsEndpointAgentAccess` is
 * the one writer of it. Every tool call, wake and send resolves the rows again.
 */

export type CommsEndpointAgentErrorCode =
  | 'NOT_FOUND' | 'AGENT_ACCESS_UNAVAILABLE' | 'AGENT_NOT_ELIGIBLE' | 'RESPONDER_EXISTS'

const STATUS: Readonly<Record<CommsEndpointAgentErrorCode, number>> = {
  NOT_FOUND: 404,
  AGENT_ACCESS_UNAVAILABLE: 409,
  AGENT_NOT_ELIGIBLE: 409,
  RESPONDER_EXISTS: 409,
}

export class CommsEndpointAgentError extends Error {
  readonly status: number

  constructor(
    readonly code: CommsEndpointAgentErrorCode,
    message: string,
    readonly details?: { agentName: string },
  ) {
    super(message)
    this.name = 'CommsEndpointAgentError'
    this.status = STATUS[code]
  }
}

/** The roles a customer's message wakes; a channel has at most one agent in them. */
export const COMMS_RESPONDER_MODES = ['draft', 'auto'] as const satisfies readonly CommsAgentMode[]

export const isCommsResponderMode = (mode: CommsAgentMode | null | undefined): boolean =>
  mode === 'draft' || mode === 'auto'

type Reader = Pick<Prisma.TransactionClient, 'commsEndpointGrant' | 'organizationMember'>

/**
 * Whether a role on a channel is still authorized: the person who set it
 * still holds a `manager` grant on the endpoint and is an active member of
 * the organisation. Saving a role re-stamps its grantor, so choosing it again
 * is how a manager turns a paused role back on.
 */
export const commsAgentRoleAuthorized = async (
  client: Reader,
  input: { endpointId: string; grantedByUserId: string; organizationId: string },
): Promise<boolean> => {
  const [grant, active] = await Promise.all([
    client.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: input.endpointId, userId: input.grantedByUserId } },
      select: { role: true },
    }),
    client.organizationMember.count({
      where: { organizationId: input.organizationId, userId: input.grantedByUserId, deactivatedAt: null },
    }),
  ])
  return grant?.role === 'manager' && active > 0
}

const eligibleAgent = (agent: {
  organizationId: string | null; systemManaged: boolean; deletedAt: Date | null
  visibility: string; agentKind: string; executionMode: string
} | null, organizationId: string): boolean =>
  agent !== null
  && agent.organizationId === organizationId
  && !agent.systemManaged
  && agent.deletedAt === null
  // A private agent is its owner's alone; the database also refuses to bind
  // one anywhere but its owner's home conversation (`reject_private_agent_binding`).
  && agent.visibility === 'team'
  && isChannelBindableAgent(agent)

const recordAccessChange = (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; endpointId: string; actorUserId: string; agentId: string
    from: CommsAgentMode | null; to: CommsAgentMode | null },
) => tx.commsActivity.create({ data: {
  organizationId: input.organizationId,
  endpointId: input.endpointId,
  actorUserId: input.actorUserId,
  kind: 'agent_access_changed',
  detail: { agentId: input.agentId, from: input.from, to: input.to },
} })

const responderHolder = async (client: PrismaClient | Prisma.TransactionClient, endpointId: string, agentId: string) =>
  client.commsEndpointAgentAccess.findFirst({
    where: { endpointId, agentId: { not: agentId }, mode: { in: [...COMMS_RESPONDER_MODES] } },
    select: { agent: { select: { name: true } } },
  })

const responderExists = (name: string) => new CommsEndpointAgentError(
  'RESPONDER_EXISTS', `${name} already answers this channel`, { agentName: name },
)

/**
 * Give an agent a role on a channel, change it, or (`mode: null`) remove it.
 * Under the endpoint's advisory lock, in one transaction: refuses what §2
 * refuses, keeps the room and one binding per agent with access, stamps the
 * grantor, advances the send fence of the endpoint's conversations and
 * records `agent_access_changed`. Removal is idempotent and allowed on any
 * endpoint: there is nothing unsafe about taking an agent off a channel.
 */
export const setCommsEndpointAgentAccess = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    endpointId: string
    agentId: string
    /** `null` removes the agent. */
    mode: CommsAgentMode | null
    actorUserId: string
  },
): Promise<{ agentId: string; mode: CommsAgentMode | null }> => {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
      const endpoint = await tx.commsEndpoint.findFirst({
        where: { id: input.endpointId, organizationId: input.organizationId },
        select: {
          id: true, organizationId: true, teamId: true, label: true,
          provider: true, status: true, roomChannelId: true,
        },
      })
      if (!endpoint) throw new CommsEndpointAgentError('NOT_FOUND', 'Endpoint not found')
      const key = { endpointId_agentId: { endpointId: endpoint.id, agentId: input.agentId } }
      const existing = await tx.commsEndpointAgentAccess.findUnique({ where: key, select: { mode: true } })
      const change = {
        organizationId: input.organizationId, endpointId: endpoint.id,
        actorUserId: input.actorUserId, agentId: input.agentId, from: existing?.mode ?? null, to: input.mode,
      }
      if (input.mode === null) {
        if (!existing) return { agentId: input.agentId, mode: null }
        await tx.commsEndpointAgentAccess.delete({ where: key })
        await unbindCommsRoomAgents(tx, { roomChannelId: endpoint.roomChannelId, agentIds: [input.agentId] })
        await advanceCommsEndpointFences(tx, endpoint.id)
        await recordAccessChange(tx, change)
        return { agentId: input.agentId, mode: null }
      }
      if ((endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram')
        || endpoint.status === 'disconnected') {
        throw new CommsEndpointAgentError('AGENT_ACCESS_UNAVAILABLE', 'Agents cannot be added to this channel')
      }
      const agent = await tx.agent.findUnique({
        where: { id: input.agentId },
        select: {
          organizationId: true, systemManaged: true, deletedAt: true,
          visibility: true, agentKind: true, executionMode: true,
        },
      })
      if (!eligibleAgent(agent, input.organizationId)) {
        throw new CommsEndpointAgentError('AGENT_NOT_ELIGIBLE', 'This agent cannot answer a Clients channel')
      }
      if (isCommsResponderMode(input.mode)) {
        const holder = await responderHolder(tx, endpoint.id, input.agentId)
        if (holder) throw responderExists(holder.agent.name)
      }
      const room = await ensureCommsEndpointRoom(tx, endpoint)
      await tx.commsEndpointAgentAccess.upsert({
        where: key,
        create: {
          organizationId: input.organizationId, endpointId: endpoint.id, agentId: input.agentId,
          mode: input.mode, grantedByUserId: input.actorUserId,
        },
        // Saving a role re-authorizes it: the grantor is whoever saved it last.
        update: { mode: input.mode, grantedByUserId: input.actorUserId },
      })
      await bindCommsRoomAgent(tx, { channelId: room.id, agentId: input.agentId })
      await advanceCommsEndpointFences(tx, endpoint.id)
      await recordAccessChange(tx, change)
      return { agentId: input.agentId, mode: input.mode }
    })
  } catch (error) {
    // The partial unique index is the backstop behind the locked check above.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const holder = await responderHolder(prisma, input.endpointId, input.agentId)
      throw responderExists(holder?.agent.name ?? 'Another agent')
    }
    throw error
  }
}

/** The channel's agents, each with whether its role is still authorized. */
export const listCommsEndpointAgents = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string },
): Promise<CommsEndpointAgents> => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: { roomChannelId: true },
  })
  const rows = endpoint ? await prisma.commsEndpointAgentAccess.findMany({
    where: { endpointId: input.endpointId, organizationId: input.organizationId },
    orderBy: [{ createdAt: 'asc' }, { agentId: 'asc' }],
    select: {
      agentId: true, mode: true, grantedByUserId: true,
      agent: { select: { name: true, visibility: true } },
    },
  }) : []
  const agents = await Promise.all(rows.map(async (row) => ({
    agentId: row.agentId,
    name: row.agent.name,
    visibility: row.agent.visibility,
    mode: row.mode,
    authorized: await commsAgentRoleAuthorized(prisma, {
      endpointId: input.endpointId, grantedByUserId: row.grantedByUserId, organizationId: input.organizationId,
    }),
  })))
  return { agents, roomChannelId: endpoint?.roomChannelId ?? null }
}

/**
 * Agents the viewer may see that could be added and are not yet on the
 * channel: team agents only, never a system-managed, archived or private one.
 * Nothing is eligible on an email or a disconnected channel.
 */
export const listCommsEndpointAgentCandidates = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; viewerUserId: string },
): Promise<CommsEndpointAgentCandidates> => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: { provider: true, status: true },
  })
  if (!endpoint || (endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram')
    || endpoint.status === 'disconnected') return { agents: [] }
  const agents = await prisma.agent.findMany({
    where: {
      AND: [
        buildVisibleAgentWhere({ organizationId: input.organizationId, userId: input.viewerUserId }),
        {
          visibility: 'team',
          agentKind: 'shared',
          executionMode: { not: 'external_mcp' },
          commsEndpointAccess: { none: { endpointId: input.endpointId } },
        },
      ],
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, visibility: true },
  })
  return { agents: agents.map((agent) => ({ agentId: agent.id, name: agent.name, visibility: agent.visibility })) }
}

/** One channel an agent was added to, as every Clients tool call resolves it first. */
export type AgentClientChannel = {
  endpointId: string
  organizationId: string
  teamId: string
  provider: 'facebook' | 'instagram'
  label: string
  status: 'active' | 'read_only'
  mode: CommsAgentMode
  grantedByUserId: string
  roomChannelId: string | null
  monitorUserId: string | null
}

/** The agent's connected Clients channels: an access row on a Facebook or Instagram endpoint not disconnected. */
export const listAgentClientChannels = async (
  prisma: Pick<Prisma.TransactionClient, 'commsEndpointAgentAccess'>,
  input: { organizationId: string; agentId: string },
): Promise<AgentClientChannel[]> => {
  const rows = await prisma.commsEndpointAgentAccess.findMany({
    where: {
      organizationId: input.organizationId,
      agentId: input.agentId,
      endpoint: {
        organizationId: input.organizationId,
        provider: { in: ['facebook', 'instagram'] },
        status: { not: 'disconnected' },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { endpointId: 'asc' }],
    select: {
      mode: true, grantedByUserId: true,
      endpoint: { select: {
        id: true, organizationId: true, teamId: true, provider: true, label: true, status: true,
        roomChannelId: true, monitorUserId: true,
      } },
    },
  })
  return rows.flatMap(({ endpoint, mode, grantedByUserId }) => {
    if ((endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram')
      || endpoint.status === 'disconnected') return []
    return [{
      endpointId: endpoint.id,
      organizationId: endpoint.organizationId,
      teamId: endpoint.teamId,
      provider: endpoint.provider,
      label: endpoint.label,
      status: endpoint.status,
      mode,
      grantedByUserId,
      roomChannelId: endpoint.roomChannelId,
      monitorUserId: endpoint.monitorUserId,
    }]
  })
}
