import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import {
  CLIENTS_CUSTOMER_MESSAGE_EVENT,
  type AuthorizedActionContext,
  type ClientsRespondingAgent,
  type ClientsRespondingAgentRecord,
  type ClientsResponseMode,
  type CommsEndpointAgentCandidates,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import {
  clientsAgentEligible,
  clientsAgentEndpoint,
  clientsCustomerMessageInstallHooks,
} from './comms-channel-agent-hooks.js'
import {
  commsAgentRoleAuthorized,
  commsChannelRoleOf,
  CURRENT_CLIENTS_TRIGGER_ORDER,
  findLiveChannelTrigger,
} from './comms-channel-responder.js'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import type { InternalEventInstallHooks } from './internal-event-install-hooks.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { createAgentTrigger } from './trigger-create.js'
import { isInternalEventOneLiveViolation } from './trigger-internal-event-write.js'
import { updateAgentTrigger } from './trigger-lifecycle.js'

/*
 * The Clients channel page's own doorways to its agents
 * (docs/plans/2026-09-28-comms/event-triggers.md §7–§8, C§4.2): the responding
 * agent (`clients.customer_message`) and the comment agent
 * (`social.page_comment`). Each is a second caller of the same trigger create
 * and update the Triggers page uses — never a second implementation — under
 * the endpoint's advisory lock, in one transaction, so the channel never
 * shows two agents answering the same thing. What differs between the two is
 * a `ChannelAgentDoorway`.
 */

export { clientsCustomerMessageInstallHooks }

export type ClientsAgentErrorCode =
  | 'NOT_FOUND' | 'AGENT_ACCESS_UNAVAILABLE' | 'AGENT_NOT_ELIGIBLE' | 'RESPONDER_EXISTS' | 'RECONNECT_FOR_COMMENTS'

const STATUS: Readonly<Record<ClientsAgentErrorCode, number>> = {
  NOT_FOUND: 404,
  AGENT_ACCESS_UNAVAILABLE: 409,
  AGENT_NOT_ELIGIBLE: 409,
  RESPONDER_EXISTS: 409,
  RECONNECT_FOR_COMMENTS: 409,
}

export class ClientsAgentError extends Error {
  readonly status: number

  constructor(
    readonly code: ClientsAgentErrorCode,
    message: string,
    readonly details?: { agentName: string },
  ) {
    super(message)
    this.name = 'ClientsAgentError'
    this.status = STATUS[code]
  }
}

type Client = PrismaClient | Prisma.TransactionClient

/** What differs between a channel's responding agent and its comment agent. */
export type ChannelAgentDoorway = {
  /** The catalogue event whose one live trigger on the endpoint is the channel's agent. */
  event: string
  /** The event's install hooks: whose `readableBy` decides who is given the trigger's page. */
  hooks: InternalEventInstallHooks
  /** The trigger's name when the doorway creates it. */
  triggerName: (endpointLabel: string) => string
  /**
   * Whether choosing another agent pauses the one answering (the responding
   * agent), or is refused while it answers (the comment agent: its people
   * stop it first, so a public voice is never swapped in passing).
   */
  replacesAnother: boolean
  /** What the refusal of a second agent says. */
  alreadyAnswers: (agentName: string) => string
  /** A refusal beyond "this channel takes agents", asked under the lock before anything is written. */
  endpointRefusal?: (client: Client, input: { organizationId: string; endpointId: string })
    => Promise<ClientsAgentError | null>
  /** What every change moves beside the trigger, in its transaction. */
  afterChange?: (tx: Prisma.TransactionClient, endpointId: string) => Promise<unknown>
  /** What the `agent_access_changed` row names beside `from` and `to`: nothing for the responding agent. */
  activityDetail?: Readonly<Record<string, string>>
}

const RESPONDING: ChannelAgentDoorway = {
  event: CLIENTS_CUSTOMER_MESSAGE_EVENT.name,
  hooks: clientsCustomerMessageInstallHooks,
  triggerName: (label) => `Clients: ${label}`,
  replacesAnother: true,
  alreadyAnswers: (name) => `${name} already answers this channel`,
  // A reply admitted under the old settings is refused.
  afterChange: advanceCommsEndpointFences,
}

/** Every trigger of the event on the endpoint, whatever its state. */
const onEndpoint = (event: string, endpointId: string): Prisma.AgentTriggerWhereInput => ({
  eventName: event, scopeKind: 'comms_endpoint', scopeRef: endpointId, agentId: { not: null },
})

const TRIGGER_SELECT = {
  id: true, agentId: true, config: true, scopeRef: true, enabled: true, status: true,
  healthReason: true, healthDetail: true, agent: { select: { name: true, visibility: true } },
} as const

/**
 * The endpoint's trigger of the event: its live one; else the one chosen or
 * stopped last — the one a person turns back on.
 */
const currentTrigger = async (client: Client, doorway: ChannelAgentDoorway, endpointId: string) => {
  const live = await findLiveChannelTrigger(client, { event: doorway.event, endpointId })
  return client.agentTrigger.findFirst({
    where: live ? { id: live.triggerId } : onEndpoint(doorway.event, endpointId),
    orderBy: CURRENT_CLIENTS_TRIGGER_ORDER,
    select: TRIGGER_SELECT,
  })
}

const triggerPathFor = (triggerId: string): string => `/admin/automations/triggers/${triggerId}`

const asRecord = async (
  client: Client,
  input: { organizationId: string; endpointId: string; viewerMayRead: boolean },
  trigger: NonNullable<Awaited<ReturnType<typeof currentTrigger>>>,
): Promise<ClientsRespondingAgent | null> => {
  const role = commsChannelRoleOf(trigger)
  if (!role || !trigger.agent) return null
  return {
    triggerId: trigger.id,
    agentId: role.agentId,
    name: trigger.agent.name,
    visibility: trigger.agent.visibility,
    mode: role.mode,
    instructions: role.instructions,
    state: trigger.enabled && trigger.status === 'active'
      ? 'live'
      : trigger.status === 'error' || trigger.status === 'needs_reauthorization' ? 'stopped' : 'paused',
    healthReason: trigger.healthReason,
    healthDetail: trigger.healthDetail,
    installedBy: {
      userId: role.installedByUserId,
      authorized: await commsAgentRoleAuthorized(client, {
        endpointId: input.endpointId, grantedByUserId: role.installedByUserId, organizationId: input.organizationId,
      }),
    },
    triggerPath: input.viewerMayRead ? triggerPathFor(trigger.id) : null,
  }
}

/** The channel's agent for this doorway, with its trigger's state, and the channel's activity room. */
export const readChannelAgent = async (
  prisma: PrismaClient,
  doorway: ChannelAgentDoorway,
  input: { organizationId: string; endpointId: string; viewer: AuthorizedActionContext },
): Promise<ClientsRespondingAgentRecord> => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: { roomChannelId: true },
  })
  if (!endpoint) return { agent: null, roomChannelId: null }
  const trigger = await currentTrigger(prisma, doorway, input.endpointId)
  // Whether the viewer may open the trigger's page: the event's reader, which admits every owner and admin too.
  const viewerMayRead = (await doorway.hooks.readableBy?.(prisma, { actor: input.viewer, scopeRef: input.endpointId }))
    === true
  return {
    agent: trigger ? await asRecord(prisma, { ...input, viewerMayRead }, trigger) : null,
    roomChannelId: endpoint.roomChannelId,
  }
}

type Change = { agentId: string; mode: ClientsResponseMode } | null

const recordChange = (
  tx: Prisma.TransactionClient,
  doorway: ChannelAgentDoorway,
  input: { organizationId: string; endpointId: string; actorUserId: string; from: Change; to: Change },
) => tx.commsActivity.create({ data: {
  organizationId: input.organizationId,
  endpointId: input.endpointId,
  actorUserId: input.actorUserId,
  kind: 'agent_access_changed',
  detail: { ...doorway.activityDetail, from: input.from, to: input.to },
} })

const responderExists = async (client: Client, doorway: ChannelAgentDoorway, endpointId: string, agentId: string) => {
  const holder = await findLiveChannelTrigger(client, { event: doorway.event, endpointId })
  const agent = holder && holder.agentId !== agentId
    ? await client.agent.findUnique({ where: { id: holder.agentId }, select: { name: true } })
    : null
  const name = agent?.name ?? 'Another agent'
  return new ClientsAgentError('RESPONDER_EXISTS', doorway.alreadyAnswers(name), { agentName: name })
}

export type ChannelAgentChoice = {
  organizationId: string
  endpointId: string
  agentId: string
  mode: ClientsResponseMode
  /** Null clears them; absent keeps what the trigger has. */
  instructions?: { general: string } | null
  actor: { userId: string; uoaIdentity?: UoaSessionIdentity }
}

/**
 * Choose the channel's agent for this doorway, or change its mode or
 * instructions. Under the endpoint's advisory lock, in one transaction: the
 * live trigger of another agent is paused (or, where the doorway does not
 * replace, the choice is refused naming it); the chosen agent's own trigger on
 * this channel is switched on again with these settings — or created — through
 * the Triggers page's own create and update, which resolve it as any install
 * is resolved (the installer re-stamped, so choosing again re-authorizes it);
 * the doorway's `afterChange` runs; and `agent_access_changed` is recorded.
 */
export const setChannelAgent = async (
  prisma: PrismaClient,
  doorway: ChannelAgentDoorway,
  input: ChannelAgentChoice,
): Promise<ClientsRespondingAgent> => {
  const editor = {
    userId: input.actor.userId, ...(input.actor.uoaIdentity ? { uoaIdentity: input.actor.uoaIdentity } : {}),
  }
  const scope = (triggerId: string) => ({ organizationId: input.organizationId, triggerId })
  const config = {
    event: doorway.event,
    endpointId: input.endpointId,
    mode: input.mode,
    ...(input.instructions === undefined ? {} : { instructions: input.instructions ?? undefined }),
  }
  try {
    const triggerId = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
      const found = await clientsAgentEndpoint(tx, input)
      if (found.kind === 'missing') throw new ClientsAgentError('NOT_FOUND', 'Endpoint not found')
      if (found.kind === 'unavailable') {
        throw new ClientsAgentError('AGENT_ACCESS_UNAVAILABLE', 'Agents cannot answer this channel')
      }
      const refusal = await doorway.endpointRefusal?.(tx, input)
      if (refusal) throw refusal
      if (!await clientsAgentEligible(tx, input)) {
        throw new ClientsAgentError('AGENT_NOT_ELIGIBLE', 'This agent cannot answer a Clients channel')
      }
      const live = await findLiveChannelTrigger(tx, { event: doorway.event, endpointId: input.endpointId })
      if (live && live.agentId !== input.agentId) {
        if (!doorway.replacesAnother) throw await responderExists(tx, doorway, input.endpointId, input.agentId)
        await updateAgentTrigger(prisma, scope(live.triggerId), { enabled: false, status: 'paused' },
          { editor, transaction: tx })
      }
      const own = await tx.agentTrigger.findFirst({
        where: { ...onEndpoint(doorway.event, input.endpointId), agentId: input.agentId },
        orderBy: CURRENT_CLIENTS_TRIGGER_ORDER,
        select: { id: true },
      })
      const written = own
        ? await updateAgentTrigger(prisma, scope(own.id), { config, enabled: true, status: 'active' },
          { editor, transaction: tx })
        : await createAgentTrigger(prisma, input.agentId, {
            type: 'event',
            name: doorway.triggerName(found.endpoint.label),
            config,
            enabled: true,
          }, {
            authorUserId: input.actor.userId,
            ...(input.actor.uoaIdentity ? { authorUoaIdentity: input.actor.uoaIdentity } : {}),
            transaction: tx,
          })
      if (!written) throw new ClientsAgentError('AGENT_NOT_ELIGIBLE', 'This agent cannot answer a Clients channel')
      await doorway.afterChange?.(tx, input.endpointId)
      await recordChange(tx, doorway, {
        organizationId: input.organizationId,
        endpointId: input.endpointId,
        actorUserId: input.actor.userId,
        from: live ? { agentId: live.agentId, mode: live.mode } : null,
        to: { agentId: input.agentId, mode: input.mode },
      })
      return written.id
    })
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId }, select: TRIGGER_SELECT })
    const record = await asRecord(prisma, { ...input, viewerMayRead: true }, trigger)
    if (!record) throw new ClientsAgentError('NOT_FOUND', 'Endpoint not found')
    return record
  } catch (error) {
    // The partial unique index is the backstop behind the locked check: a
    // second live trigger on the channel is refused by the database.
    const secondLive = isInternalEventOneLiveViolation(error)
      || (error instanceof TriggerConfigRefusalError && error.refusals.some((refusal) => refusal.triggerId))
    if (secondLive) throw await responderExists(prisma, doorway, input.endpointId, input.agentId)
    throw error
  }
}

/** Stop the channel's agent for this doorway: its live trigger is paused. Idempotent. */
export const stopChannelAgent = async (
  prisma: PrismaClient,
  doorway: ChannelAgentDoorway,
  input: { organizationId: string; endpointId: string; actor: { userId: string } },
): Promise<{ stopped: boolean }> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
  const live = await findLiveChannelTrigger(tx, { event: doorway.event, endpointId: input.endpointId })
  if (!live) return { stopped: false }
  await updateAgentTrigger(prisma, { organizationId: input.organizationId, triggerId: live.triggerId },
    { enabled: false, status: 'paused' }, { editor: { userId: input.actor.userId }, transaction: tx })
  await doorway.afterChange?.(tx, input.endpointId)
  await recordChange(tx, doorway, {
    organizationId: input.organizationId,
    endpointId: input.endpointId,
    actorUserId: input.actor.userId,
    from: { agentId: live.agentId, mode: live.mode },
    to: null,
  })
  return { stopped: true }
})

/**
 * Agents the viewer may see that could be this doorway's agent: team agents
 * only, never a system-managed, archived, private or external one, and not
 * the one answering now. Nothing is eligible on an email or a disconnected
 * channel, or where the doorway refuses the channel.
 */
export const listChannelAgentCandidates = async (
  prisma: PrismaClient,
  doorway: ChannelAgentDoorway,
  input: { organizationId: string; endpointId: string; viewerUserId: string },
): Promise<CommsEndpointAgentCandidates> => {
  const found = await clientsAgentEndpoint(prisma, input)
  if (found.kind !== 'available' || await doorway.endpointRefusal?.(prisma, input)) return { agents: [] }
  const live = await findLiveChannelTrigger(prisma, { event: doorway.event, endpointId: input.endpointId })
  const agents = await prisma.agent.findMany({
    where: {
      AND: [
        buildVisibleAgentWhere({ organizationId: input.organizationId, userId: input.viewerUserId }),
        {
          visibility: 'team',
          agentKind: 'shared',
          systemManaged: false,
          executionMode: { not: 'external_mcp' },
          ...(live ? { id: { not: live.agentId } } : {}),
        },
      ],
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, visibility: true },
  })
  return { agents: agents.map((agent) => ({ agentId: agent.id, name: agent.name, visibility: agent.visibility })) }
}

/** The channel's responding agent, with its trigger's state, and the channel's activity room. */
export const readClientsRespondingAgent = (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; viewer: AuthorizedActionContext },
): Promise<ClientsRespondingAgentRecord> => readChannelAgent(prisma, RESPONDING, input)

/**
 * Choose the channel's responding agent, or change its mode or instructions:
 * the one answering is paused when another is chosen, and every
 * conversation's send fence advances, so a reply admitted under the old
 * settings is refused.
 */
export const setClientsRespondingAgent = (
  prisma: PrismaClient,
  input: ChannelAgentChoice,
): Promise<ClientsRespondingAgent> => setChannelAgent(prisma, RESPONDING, input)

/** Stop the channel's responding agent: its live trigger is paused. Idempotent. */
export const stopClientsRespondingAgent = (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; actor: { userId: string } },
): Promise<{ stopped: boolean }> => stopChannelAgent(prisma, RESPONDING, input)

/** Agents the viewer may see that could answer the channel's customers. */
export const listClientsAgentCandidates = (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; viewerUserId: string },
): Promise<CommsEndpointAgentCandidates> => listChannelAgentCandidates(prisma, RESPONDING, input)
