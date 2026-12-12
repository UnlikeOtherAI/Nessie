import { Prisma } from '@prisma/client'
import { commsEndpointAudienceWhere } from '@nessie/runtime'
import type { CommsAgentMode } from '@nessie/schemas'

/*
 * The one reader of "which agent works on which Clients channel, in which
 * role, and may it act there" (docs/plans/2026-09-28-comms/meta-channel-agents.md
 * §2). Every wake, tool call, send and read model outside the access writer
 * (`comms-endpoint-agents.ts`) asks through these functions, so the record
 * behind them can change without touching a caller. Each takes the caller's
 * client — a transaction when the caller holds locks — and adds none of its
 * own, so the lock order of the caller stands.
 */

type Reader = Pick<Prisma.TransactionClient, 'commsEndpointAgentAccess'>

/** The roles a customer's message wakes; a channel has at most one agent in them. */
export const COMMS_RESPONDER_MODES = ['draft', 'auto'] as const satisfies readonly CommsAgentMode[]

export const isCommsResponderMode = (mode: CommsAgentMode | null | undefined): boolean =>
  mode === 'draft' || mode === 'auto'

/** An agent's role on one channel, and the person whose decision it stands on. */
export type CommsChannelRole = { accessId?: string; agentId: string; mode: CommsAgentMode; grantorUserId: string;
  authorizationOrigin?: Prisma.JsonValue | null; questionRevision?: number }

/** The channel's responder — its one agent in `draft` or `auto` — or null. */
export const findChannelResponder = async (client: Reader, endpointId: string): Promise<CommsChannelRole | null> => {
  const row = await client.commsEndpointAgentAccess.findFirst({
    where: { endpointId, mode: { in: [...COMMS_RESPONDER_MODES] } },
    select: { id: true, agentId: true, mode: true, grantedByUserId: true,
      authorizationOrigin: true, questionRevision: true },
  })
  return row ? { accessId: row.id, agentId: row.agentId, mode: row.mode, grantorUserId: row.grantedByUserId,
    authorizationOrigin: row.authorizationOrigin, questionRevision: row.questionRevision } : null
}

/** This agent's role on this channel, or null when it was not added to it. */
export const findAgentChannelRole = async (
  client: Reader,
  input: { endpointId: string; agentId: string },
): Promise<CommsChannelRole | null> => {
  const row = await client.commsEndpointAgentAccess.findUnique({
    where: { endpointId_agentId: { endpointId: input.endpointId, agentId: input.agentId } },
    select: { id: true, agentId: true, mode: true, grantedByUserId: true,
      authorizationOrigin: true, questionRevision: true },
  })
  return row ? { accessId: row.id, agentId: row.agentId, mode: row.mode, grantorUserId: row.grantedByUserId,
    authorizationOrigin: row.authorizationOrigin, questionRevision: row.questionRevision } : null
}

/** How many of these channels have a responder — only this agent's, when one is named. */
export const countChannelResponders = (
  client: Reader,
  input: { endpointIds: readonly string[]; agentId?: string },
): Promise<number> => client.commsEndpointAgentAccess.count({
  where: {
    endpointId: { in: [...input.endpointIds] },
    mode: { in: [...COMMS_RESPONDER_MODES] },
    ...(input.agentId ? { agentId: input.agentId } : {}),
  },
})

/** The responders of several channels with their agents' names, in one query — for a page of conversations. */
export const listChannelResponders = async (
  client: Reader,
  endpointIds: readonly string[],
): Promise<Array<CommsChannelRole & { endpointId: string; agentName: string }>> => {
  if (endpointIds.length === 0) return []
  const rows = await client.commsEndpointAgentAccess.findMany({
    where: { endpointId: { in: [...new Set(endpointIds)] }, mode: { in: [...COMMS_RESPONDER_MODES] } },
    select: { id: true, endpointId: true, agentId: true, mode: true, grantedByUserId: true,
      authorizationOrigin: true, questionRevision: true,
      agent: { select: { name: true } } },
  })
  return rows.map((row) => ({
    accessId: row.id, endpointId: row.endpointId, agentId: row.agentId, mode: row.mode,
    grantorUserId: row.grantedByUserId,
    authorizationOrigin: row.authorizationOrigin, questionRevision: row.questionRevision, agentName: row.agent.name,
  }))
}

type AuthorityReader = Pick<Prisma.TransactionClient, 'commsEndpointGrant' | 'organizationMember'>

/**
 * Whether a role on a channel is still authorized: the person who set it
 * still holds a `manager` grant on the endpoint and is an active member of
 * the organisation. Saving a role re-stamps its grantor, so choosing it again
 * is how a manager turns a paused role back on.
 */
export const commsAgentRoleAuthorized = async (
  client: AuthorityReader,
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

/** One channel an agent was added to, as every Clients tool call resolves it first. */
export type AgentClientChannel = {
  endpointId: string
  organizationId: string
  teamId: string
  provider: 'facebook' | 'instagram' | 'whatsapp' | 'sms' | 'email' | 'web' | 'apple_business'
  label: string
  status: 'active' | 'read_only'
  mode: CommsAgentMode
  grantedByUserId: string
  roomChannelId: string | null
  monitorUserId: string | null
}

const connectedChannel = (organizationId: string, teamId: string,
  audience: Prisma.CommsEndpointWhereInput = { grantRequired: false }): Prisma.CommsEndpointWhereInput => ({
  organizationId,
  teamId,
  OR: [{ provider: { in: ['facebook', 'instagram', 'sms', 'email', 'web', 'apple_business'] } },
    {
      provider: 'whatsapp',
      audience: 'team',
      status: 'active',
      whatsappConnection: { path: ['subscribedAt'], not: Prisma.JsonNull },
    }],
  status: { not: 'disconnected' as const },
  AND: [audience, { personalOwnerUserId: null }, { smsAllocations: { none: { personalOwnerSub: { not: null },
    messagingSharedAt: null } } }],
})

/** The agent's connected Clients channels inside the selected team. */
export const listAgentClientChannels = async (
  client: Reader,
  input: { organizationId: string; teamId: string; agentId: string; boundEndpointId?: string; viewerUserId?: string },
): Promise<AgentClientChannel[]> => {
  // Restricted mail is available to a granted person or within the bound reply run.
  const audience = input.viewerUserId ? commsEndpointAudienceWhere(input.viewerUserId) : input.boundEndpointId
    ? { OR: [{ grantRequired: false }, { id: input.boundEndpointId }] } : undefined
  const rows = await client.commsEndpointAgentAccess.findMany({
    where: {
      organizationId: input.organizationId, agentId: input.agentId,
      endpoint: connectedChannel(input.organizationId, input.teamId, audience),
    },
    orderBy: [{ createdAt: 'asc' }, { endpointId: 'asc' }],
    select: {
      mode: true, grantedByUserId: true,
      authorizationOrigin: true, questionRevision: true,
      endpoint: { select: {
        id: true, organizationId: true, teamId: true, provider: true, label: true, status: true,
        roomChannelId: true, monitorUserId: true,
      } },
    },
  })
  return rows.flatMap(({ endpoint, mode, grantedByUserId }) => {
    if ((endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram' && endpoint.provider !== 'sms'
      && endpoint.provider !== 'email' && endpoint.provider !== 'web' && endpoint.provider !== 'apple_business' && endpoint.provider !== 'whatsapp')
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

/** Whether the agent was added to a connected Clients channel in the selected team. One count. */
export const agentHasClientChannel = async (
  client: Reader,
  input: { organizationId: string; teamId: string; agentId: string },
): Promise<boolean> => (await client.commsEndpointAgentAccess.count({
  where: {
    organizationId: input.organizationId, agentId: input.agentId,
    endpoint: connectedChannel(input.organizationId, input.teamId),
  },
})) > 0
