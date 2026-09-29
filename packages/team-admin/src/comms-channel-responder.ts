import type { Prisma } from '@prisma/client'
import {
  CLIENTS_CUSTOMER_MESSAGE_EVENT,
  ClientsResponseModeSchema,
  type ClientsResponseMode,
} from '@nessie/schemas'

/*
 * The one reader of "which agent answers which Clients channel, how far it
 * goes alone, and may it act there" (docs/plans/2026-09-28-comms/event-triggers.md
 * §7, C§4.3). A channel's responding agent is the agent holding its one live
 * `event` trigger on `clients.customer_message` — enabled and active, scoped
 * to the endpoint — and its `mode` is that trigger's config. Every wake, tool
 * call, send and read model asks through these functions, so no caller reads
 * the trigger rows itself. Each takes the caller's client — a transaction when
 * the caller holds locks — and adds no lock of its own.
 *
 * "Helps when asked" is not a record: an agent a person asks acts within that
 * person's reach (`ClientsReach`), never within a channel of its own.
 */

type Reader = Pick<Prisma.TransactionClient, 'agentTrigger' | 'commsEndpoint' | 'commsEndpointGrant'>

const EVENT = CLIENTS_CUSTOMER_MESSAGE_EVENT.name

/** An agent's standing on one channel: its live trigger, and whose decision it stands on. */
export type CommsChannelRole = {
  triggerId: string
  agentId: string
  mode: ClientsResponseMode
  /** The person whose standing every wake and unapproved send re-checks. */
  installedByUserId: string
  instructions: { general: string } | null
}

/** The endpoint's live trigger rows, as the partial index holds them. */
const liveOn = (endpointIds: readonly string[], agentId?: string, event = EVENT): Prisma.AgentTriggerWhereInput => ({
  eventName: event,
  scopeKind: 'comms_endpoint',
  scopeRef: { in: [...new Set(endpointIds)] },
  enabled: true,
  status: 'active',
  agentId: agentId ?? { not: null },
})

const ROLE_SELECT = { id: true, agentId: true, config: true, scopeRef: true } as const

type RoleRow = { id: string; agentId: string | null; config: Prisma.JsonValue; scopeRef: string | null }

/**
 * A trigger row as a role. A config that no longer parses reads as the safe
 * side: `suggest`, so nothing it sends goes unapproved, and no installer, so
 * nothing stands on it — the next fire stops the trigger for it.
 */
export const commsChannelRoleOf = (row: RoleRow): CommsChannelRole | null => {
  if (!row.agentId) return null
  const config = row.config && typeof row.config === 'object' && !Array.isArray(row.config)
    ? row.config as Record<string, unknown>
    : {}
  const mode = ClientsResponseModeSchema.safeParse(config['mode'])
  const installed = config['installedByUserId']
  const instructions = config['instructions']
  const general = instructions && typeof instructions === 'object' && !Array.isArray(instructions)
    ? (instructions as Record<string, unknown>)['general']
    : undefined
  return {
    triggerId: row.id,
    agentId: row.agentId,
    mode: mode.success ? mode.data : 'suggest',
    installedByUserId: typeof installed === 'string' ? installed : '',
    instructions: typeof general === 'string' && general.trim() ? { general } : null,
  }
}

/**
 * The agent holding an endpoint's one live trigger of a catalogue event —
 * `clients.customer_message` for the responding agent, `social.page_comment`
 * for the comment agent — or null. Both events' `mode` is `suggest` or
 * `automatic`, so either reads as a role.
 */
export const findLiveChannelTrigger = async (
  client: Reader,
  input: { event: string; endpointId: string },
): Promise<CommsChannelRole | null> => {
  const row = await client.agentTrigger.findFirst({
    where: liveOn([input.endpointId], undefined, input.event),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: ROLE_SELECT,
  })
  return row ? commsChannelRoleOf(row) : null
}

/** The channel's responding agent — its one live trigger — or null. The one reader of `mode`. */
export const findChannelResponder = (client: Reader, endpointId: string): Promise<CommsChannelRole | null> =>
  findLiveChannelTrigger(client, { event: EVENT, endpointId })

/** This agent's live trigger on this channel, or null when it does not answer it. */
export const agentRespondsOnEndpoint = async (
  client: Reader,
  input: { endpointId: string; agentId: string },
): Promise<CommsChannelRole | null> => {
  const row = await client.agentTrigger.findFirst({
    where: liveOn([input.endpointId], input.agentId),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: ROLE_SELECT,
  })
  return row ? commsChannelRoleOf(row) : null
}

/** How many of these channels have a responding agent — only this agent's, when one is named. */
export const countChannelResponders = async (
  client: Reader,
  input: { endpointIds: readonly string[]; agentId?: string },
): Promise<number> => {
  if (input.endpointIds.length === 0) return 0
  const rows = await client.agentTrigger.findMany({
    where: liveOn(input.endpointIds, input.agentId),
    select: { scopeRef: true },
  })
  return new Set(rows.map((row) => row.scopeRef)).size
}

/** The responders of several channels with their agents' names, in one query — for a page of conversations. */
export const listChannelResponders = async (
  client: Reader,
  endpointIds: readonly string[],
): Promise<Array<CommsChannelRole & { endpointId: string; agentName: string }>> => {
  if (endpointIds.length === 0) return []
  const rows = await client.agentTrigger.findMany({
    where: liveOn(endpointIds),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { ...ROLE_SELECT, agent: { select: { name: true } } },
  })
  return rows.flatMap((row) => {
    const role = commsChannelRoleOf(row)
    return role && row.scopeRef ? [{ ...role, endpointId: row.scopeRef, agentName: row.agent?.name ?? '' }] : []
  })
}

/**
 * Which of an endpoint's triggers is "its agent" when none is live: the one
 * chosen, stopped or switched off last — every such write goes through
 * Prisma's `updatedAt`, and a health stop leaves it as it was, so the stopped
 * trigger stays the channel's. The one ordering, for the channel page and the
 * Inbox's agent line alike.
 */
export const CURRENT_CLIENTS_TRIGGER_ORDER: Prisma.AgentTriggerOrderByWithRelationInput[] = [
  { updatedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' },
]

/**
 * The channels among these with no live responder whose current trigger its
 * health stopped: the agent line's `trigger_paused`, with the reason it reads as.
 */
export const listStoppedChannelResponders = async (
  client: Reader,
  endpointIds: readonly string[],
): Promise<Array<{ endpointId: string; agentId: string; agentName: string; healthReason: string | null
  healthDetail: string | null }>> => {
  if (endpointIds.length === 0) return []
  const rows = await client.agentTrigger.findMany({
    where: {
      eventName: EVENT, scopeKind: 'comms_endpoint', scopeRef: { in: [...new Set(endpointIds)] }, agentId: { not: null },
    },
    orderBy: CURRENT_CLIENTS_TRIGGER_ORDER,
    select: {
      scopeRef: true, agentId: true, enabled: true, status: true, healthReason: true, healthDetail: true,
      agent: { select: { name: true } },
    },
  })
  const current = new Map<string, (typeof rows)[number]>()
  for (const row of rows) {
    if (!row.scopeRef) continue
    const seen = current.get(row.scopeRef)
    // A live trigger is the channel's whatever the order; else the first in it.
    if (!seen || (row.enabled && row.status === 'active' && !(seen.enabled && seen.status === 'active'))) {
      current.set(row.scopeRef, row)
    }
  }
  return [...current.values()].flatMap((row) => row.scopeRef && row.agentId
    && (row.status === 'error' || row.status === 'needs_reauthorization')
    ? [{
        endpointId: row.scopeRef, agentId: row.agentId, agentName: row.agent?.name ?? '',
        healthReason: row.healthReason, healthDetail: row.healthDetail,
      }]
    : [])
}

type AuthorityReader = Pick<Prisma.TransactionClient, 'commsEndpointGrant' | 'organizationMember'>

/**
 * Whether a responding agent's installer still stands: an active member of
 * the organisation who holds a `manager` grant on the endpoint, or who is an
 * organisation owner or admin (they connect and disconnect channels, so they
 * may put an agent on one — event-triggers.md §12, "Decided"). Choosing the
 * agent again re-stamps the installer, which is how a manager turns a stopped
 * trigger back on.
 */
export const commsAgentRoleAuthorized = async (
  client: AuthorityReader,
  input: { endpointId: string; grantedByUserId: string; organizationId: string },
): Promise<boolean> => {
  if (!input.grantedByUserId) return false
  const [grant, member] = await Promise.all([
    client.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: input.endpointId, userId: input.grantedByUserId } },
      select: { role: true },
    }),
    client.organizationMember.findFirst({
      where: { organizationId: input.organizationId, userId: input.grantedByUserId, deactivatedAt: null },
      select: { role: true },
    }),
  ])
  if (!member) return false
  return grant?.role === 'manager' || member.role === 'owner' || member.role === 'admin'
}

/**
 * Whether an agent may still send a reply on a channel, asked again right
 * before Meta is called. Without an approval, only as the channel's live
 * responder in `automatic` mode whose installer still stands — the send gate
 * lets nothing else through unapproved. With one, only while the person who
 * approved this send holds a `responder` or `manager` grant on the channel
 * and is an active member: "Helps when asked" is a person's reach, not a record.
 */
export const commsAgentAuthorStillSends = async (
  client: Reader & AuthorityReader,
  input: { endpointId: string; organizationId: string; agentId: string; approvedByUserId: string | null },
): Promise<boolean> => {
  if (input.approvedByUserId) {
    const [grant, active] = await Promise.all([
      client.commsEndpointGrant.findUnique({
        where: { endpointId_userId: { endpointId: input.endpointId, userId: input.approvedByUserId } },
        select: { role: true },
      }),
      client.organizationMember.count({
        where: { organizationId: input.organizationId, userId: input.approvedByUserId, deactivatedAt: null },
      }),
    ])
    return grant !== null && active > 0
  }
  const role = await agentRespondsOnEndpoint(client, { endpointId: input.endpointId, agentId: input.agentId })
  return role !== null && role.mode === 'automatic' && await commsAgentRoleAuthorized(client, {
    endpointId: input.endpointId, grantedByUserId: role.installedByUserId, organizationId: input.organizationId,
  })
}

/**
 * Whose reach a run's Clients tools use: a customer's wake reaches its own
 * channel; a person who asked reaches the channels they hold a `responder` or
 * `manager` grant on. A run with neither reaches nothing.
 */
export type ClientsReach =
  | { kind: 'wake'; endpointId: string }
  | { kind: 'person'; userId: string }

/** One channel a run reaches, as every Clients tool call resolves it first. */
export type AgentClientChannel = {
  endpointId: string
  organizationId: string
  teamId: string
  provider: 'facebook' | 'instagram'
  label: string
  status: 'active' | 'read_only'
  /** The agent's own live trigger here; null when it answers a person on a channel it does not respond on. */
  role: CommsChannelRole | null
  roomChannelId: string | null
  monitorUserId: string | null
}

const ENDPOINT_SELECT = {
  id: true, organizationId: true, teamId: true, provider: true, label: true, status: true,
  roomChannelId: true, monitorUserId: true,
} as const

/** The run's connected Clients channels by its reach: Facebook or Instagram, not disconnected. */
export const listAgentClientChannels = async (
  client: Reader,
  input: { organizationId: string; agentId: string; reach: ClientsReach | null },
): Promise<AgentClientChannel[]> => {
  const { reach } = input
  if (!reach) return []
  const endpoints = await client.commsEndpoint.findMany({
    where: {
      organizationId: input.organizationId,
      provider: { in: ['facebook', 'instagram'] },
      status: { not: 'disconnected' },
      ...(reach.kind === 'wake'
        ? { id: reach.endpointId }
        : { grants: { some: { userId: reach.userId, role: { in: ['responder', 'manager'] } } } }),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: ENDPOINT_SELECT,
  })
  const roles = endpoints.length === 0 ? [] : await client.agentTrigger.findMany({
    where: liveOn(endpoints.map((endpoint) => endpoint.id), input.agentId),
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: ROLE_SELECT,
  })
  const roleByEndpoint = new Map(roles.flatMap((row) => {
    const role = commsChannelRoleOf(row)
    return role && row.scopeRef ? [[row.scopeRef, role] as const] : []
  }))
  return endpoints.flatMap((endpoint) => {
    if ((endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram')
      || endpoint.status === 'disconnected') return []
    const role = roleByEndpoint.get(endpoint.id) ?? null
    // A customer's wake reaches its channel only while the agent still answers it.
    if (reach.kind === 'wake' && !role) return []
    return [{
      endpointId: endpoint.id,
      organizationId: endpoint.organizationId,
      teamId: endpoint.teamId,
      provider: endpoint.provider,
      label: endpoint.label,
      status: endpoint.status,
      role,
      roomChannelId: endpoint.roomChannelId,
      monitorUserId: endpoint.monitorUserId,
    }]
  })
}

/** Whether a run reaches any connected Clients channel; without one the Clients tools are withheld. */
export const hasClientsReach = async (
  client: Reader,
  input: { organizationId: string; agentId: string; reach: ClientsReach | null },
): Promise<boolean> => (await listAgentClientChannels(client, input)).length > 0
