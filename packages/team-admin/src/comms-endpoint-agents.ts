import { personalSmsOwnerHome } from './personal-sms-scope.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere } from '@nessie/db'
import { COMMS_AGENT_INSTRUCTIONS_MAX_CHARS } from '@nessie/schemas'
import type {
  AuthorizedActionContext,
  CommsAgentMode,
  CommsEndpointAgentCandidates,
  CommsEndpointAgents,
} from '@nessie/schemas'

import { prepareCommsAgentEndpointAuthority, type CommsAgentEndpointAuthorityInput } from './comms-agent-endpoint-authority.js'
import { readCommsEndpointAuthorityBinding } from './comms-endpoint-authority-binding.js'
import { captureCommsSourceAuthority, CommsSourceAuthorityError, type CommsSourceAuthorityDeps } from './comms-source-authority.js'
import { authorizeCommsEndpointReader, sharedMailboxIsActive } from './comms-endpoint-monitor.js'
import { isChannelBindableAgent } from './agent-record.js'
import {
  COMMS_RESPONDER_MODES, isCommsResponderMode, listAgentClientChannels, type AgentClientChannel,
} from './comms-channel-responder.js'
import { bindCommsRoomAgent, ensureCommsEndpointRoom, unbindCommsRoomAgents } from './comms-endpoint-room.js'
import { ensureManagedMailTrigger, pauseManagedClientsResponder } from './managed-mail-trigger.js'
import { advanceCommsEndpointFences } from './comms-reply-admission.js'
import { listCommsQuestionChannels } from './comms-question-target.js'
import { normalizeToolPolicy } from './agent-tool-policy-core.js'

/*
 * Which agent may work on which Clients channel, and how far it may go alone
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §2). One decision gives
 * an agent a channel — its access row — and this module is its one writer:
 * `setCommsEndpointAgentAccess`, and the removal a disconnect makes. Every
 * other reader asks `comms-channel-responder.ts`, so every tool call, wake and
 * send resolves the record again through one seam.
 */

export type CommsEndpointAgentErrorCode =
  | 'NOT_FOUND' | 'AGENT_ACCESS_UNAVAILABLE' | 'AGENT_NOT_ELIGIBLE' | 'RESPONDER_EXISTS' | 'INSTRUCTIONS_TOO_LONG'

const STATUS: Readonly<Record<CommsEndpointAgentErrorCode, number>> = {
  NOT_FOUND: 404,
  AGENT_ACCESS_UNAVAILABLE: 409,
  AGENT_NOT_ELIGIBLE: 409,
  RESPONDER_EXISTS: 409,
  INSTRUCTIONS_TOO_LONG: 400,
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

/** Stored instructions: trimmed, blank as none, never longer than the limit (also a database check). */
export const normalizeCommsAgentInstructions = (value: string | null): string | null => {
  const text = value?.trim() ?? ''
  if (text.length > COMMS_AGENT_INSTRUCTIONS_MAX_CHARS) {
    throw new CommsEndpointAgentError('INSTRUCTIONS_TOO_LONG',
      `Instructions are at most ${COMMS_AGENT_INSTRUCTIONS_MAX_CHARS} characters`)
  }
  return text === '' ? null : text
}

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
    sourceActor?: AuthorizedActionContext
    /** Omission preserves the saved target; null disables project questions. */
    questionChannelId?: string | null
    /** The team's instructions for this agent here. Omission keeps them; null or blank removes them. */
    instructions?: string | null
    /** A provider-specific manager proof, refreshed under the existing endpoint fence. */
    authorize?: (tx: Prisma.TransactionClient, endpoint: { id: string; teamId: string }) => Promise<boolean>
    readerAuthority?: Parameters<typeof authorizeCommsEndpointReader>[3]
    replaceResponder?: boolean
    beforeEndpointLock?: (tx: Prisma.TransactionClient) => Promise<void>
  },
): Promise<{ agentId: string; mode: CommsAgentMode | null }> => {
  const instructions = input.instructions !== undefined
    ? { instructions: normalizeCommsAgentInstructions(input.instructions) } : {}
  const channel = await prisma.commsEndpoint.findFirst({ where: { id: input.endpointId,
    organizationId: input.organizationId }, select: { provider: true, mailboxConnectionId: true,
      gmailConnectionId: true } })
  if (input.mode !== null && channel?.provider === 'email' && (channel.mailboxConnectionId || channel.gmailConnectionId)
    && await authorizeCommsEndpointReader(prisma, input.endpointId, input.actorUserId, input.readerAuthority) !== 'allowed') {
    throw new CommsEndpointAgentError('NOT_FOUND', 'Endpoint not found')
  }
  try {
    return await prisma.$transaction(async (tx) => {
      await input.beforeEndpointLock?.(tx)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
      const endpoint = await tx.commsEndpoint.findFirst({
        where: { id: input.endpointId, organizationId: input.organizationId },
        select: {
          id: true, organizationId: true, teamId: true, label: true,
          provider: true, status: true, roomChannelId: true, grantRequired: true, audience: true,
          monitorUserId: true, gmailProviderAccountId: true,
          gmailConnection: { select: { ownerUserId: true, providerAccountId: true, teamId: true, status: true } },
          mailboxConnection: { select: { teamId: true, status: true } },
        },
      })
      if (!endpoint) throw new CommsEndpointAgentError('NOT_FOUND', 'Endpoint not found')
      const channelManager = endpoint.provider === 'email' || endpoint.provider === 'whatsapp' ? await tx.commsEndpointGrant.findUnique({
        where: { endpointId_userId: { endpointId: endpoint.id, userId: input.actorUserId } }, select: { role: true },
      }) : null
      if (((endpoint.provider === 'email' || endpoint.provider === 'whatsapp') && channelManager?.role !== 'manager' && (!input.authorize || endpoint.audience !== 'team'))
        || (input.authorize && !await input.authorize(tx, endpoint))) {
        throw new CommsEndpointAgentError('NOT_FOUND', 'Endpoint not found')
      }
      if (endpoint.provider === 'sms' && input.replaceResponder) {
        const prior = await tx.commsEndpointAgentAccess.findMany({ where: {
          endpointId: endpoint.id, ...(input.mode === null ? {} : { agentId: { not: input.agentId } }),
        } })
        for (const row of prior) {
          await pauseManagedClientsResponder(tx, row.id)
          await tx.commsEndpointAgentAccess.delete({ where: { id: row.id } })
          await unbindCommsRoomAgents(tx, { roomChannelId: endpoint.roomChannelId, agentIds: [row.agentId] })
          await recordAccessChange(tx, { organizationId: input.organizationId, endpointId: endpoint.id,
            actorUserId: input.actorUserId, agentId: row.agentId, from: row.mode, to: null })
        }
        if (input.mode === null) {
          await advanceCommsEndpointFences(tx, endpoint.id)
          return { agentId: input.agentId, mode: null }
        }
      }
      const key = { endpointId_agentId: { endpointId: endpoint.id, agentId: input.agentId } }
      const existing = await tx.commsEndpointAgentAccess.findUnique({ where: key, select: { id: true, mode: true } })
      const change = {
        organizationId: input.organizationId, endpointId: endpoint.id,
        actorUserId: input.actorUserId, agentId: input.agentId, from: existing?.mode ?? null, to: input.mode,
      }
      if (input.mode === null) {
        if (!existing) return { agentId: input.agentId, mode: null }
        await pauseManagedClientsResponder(tx, existing.id)
        await tx.commsEndpointAgentAccess.delete({ where: key })
        await unbindCommsRoomAgents(tx, { roomChannelId: endpoint.roomChannelId, agentIds: [input.agentId] })
        await advanceCommsEndpointFences(tx, endpoint.id)
        await recordAccessChange(tx, change)
        return { agentId: input.agentId, mode: null }
      }
      if (endpoint.provider === 'apple_business' && !['on_request', 'read'].includes(input.mode)) {
        throw new CommsEndpointAgentError('AGENT_ACCESS_UNAVAILABLE', 'Apple business replies need a person to send them')
      }
      if ((endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram' && endpoint.provider !== 'sms'
        && endpoint.provider !== 'apple_business' && endpoint.provider !== 'email' && endpoint.provider !== 'web' && !(endpoint.provider === 'whatsapp' && endpoint.audience === 'team' && endpoint.status === 'active'))
        || endpoint.status === 'disconnected'
        || (endpoint.provider === 'email' && !sharedMailboxIsActive(endpoint))) {
        throw new CommsEndpointAgentError('AGENT_ACCESS_UNAVAILABLE', 'Agents cannot be added to this channel')
      }
      const agent = await tx.agent.findUnique({
        where: { id: input.agentId },
        select: {
          organizationId: true, systemManaged: true, deletedAt: true,
          visibility: true, agentKind: true, executionMode: true,
          teamId: true,
        },
      })
      const personalAllocation = endpoint.provider === 'sms' ? await tx.smsAllocation.findFirst({ where: {
        endpointId: endpoint.id, endedAt: null, messagingSharedAt: null, personalOwnerSub: { not: null },
      } }) : null
      const personalHome = personalAllocation?.personalOwnerSub ? await personalSmsOwnerHome(tx, {
        organizationId: input.organizationId, teamId: endpoint.teamId,
        ownerSubject: personalAllocation.personalOwnerSub,
      }) : null
      if (personalAllocation && !personalHome) {
        throw new CommsEndpointAgentError('AGENT_ACCESS_UNAVAILABLE',
          'The owner must have a private PA home in this team')
      }
      const personalAssistant = personalHome?.agentId === input.agentId
      if (!personalAssistant && !eligibleAgent(agent, input.organizationId)) {
        throw new CommsEndpointAgentError('AGENT_NOT_ELIGIBLE', 'This agent cannot answer a Clients channel')
      }
      if (!personalAssistant && (endpoint.provider === 'sms' || endpoint.provider === 'whatsapp' || endpoint.provider === 'email' || endpoint.provider === 'web' || endpoint.provider === 'apple_business')
        && agent?.teamId !== endpoint.teamId) {
        throw new CommsEndpointAgentError('AGENT_NOT_ELIGIBLE', 'This agent cannot answer a Clients channel')
      }
      if (isCommsResponderMode(input.mode)) {
        const holder = await responderHolder(tx, endpoint.id, input.agentId)
        if (holder && !(endpoint.provider === 'sms' && input.replaceResponder)) throw responderExists(holder.agent.name)
        if (holder) {
          const prior = await tx.commsEndpointAgentAccess.findMany({ where: {
            endpointId: endpoint.id, agentId: { not: input.agentId }, mode: { in: [...COMMS_RESPONDER_MODES] },
          } })
          for (const row of prior) {
            await pauseManagedClientsResponder(tx, row.id)
            await tx.commsEndpointAgentAccess.delete({ where: { id: row.id } })
            await unbindCommsRoomAgents(tx, { roomChannelId: endpoint.roomChannelId, agentIds: [row.agentId] })
            await recordAccessChange(tx, { ...change, agentId: row.agentId, from: row.mode, to: null })
          }
        }
      }
      const room = personalAllocation ? null : await ensureCommsEndpointRoom(tx, endpoint)
      if (input.questionChannelId && (endpoint.provider !== 'email' || endpoint.grantRequired
        || !(await listCommsQuestionChannels(tx, { organizationId: input.organizationId, teamId: endpoint.teamId,
          agentId: input.agentId, userId: input.actorUserId })).some(row => row.id === input.questionChannelId))) {
        throw new CommsEndpointAgentError('AGENT_NOT_ELIGIBLE', 'Choose a project channel this agent belongs to.')
      }
      const questionTarget = input.questionChannelId !== undefined ? { questionChannelId: input.questionChannelId } : {}
      const authorizationOrigin = await captureCommsSourceAuthority(tx, {
        organizationId: input.organizationId, teamId: endpoint.teamId, userId: input.actorUserId,
      }, input.sourceActor)
      const access = await tx.commsEndpointAgentAccess.upsert({
        where: key,
        create: {
          organizationId: input.organizationId, endpointId: endpoint.id, agentId: input.agentId,
          mode: input.mode, grantedByUserId: input.actorUserId, authorizationOrigin,
          ...questionTarget, ...instructions,
        },
        // Saving a role re-authorizes it: the grantor is whoever saved it last.
        update: { mode: input.mode, grantedByUserId: input.actorUserId, authorizationOrigin,
          questionRevision: { increment: 1 }, ...questionTarget, ...instructions },
      })
      if (personalAllocation) {
        const enabled = access.mode === 'auto'
        const state = { enabled, status: enabled ? 'active' as const : 'paused' as const }
        await tx.agentTrigger.upsert({
          where: { personalSmsAccessId: access.id },
          create: { type: 'event', agentId: access.agentId, personalSmsAccessId: access.id, ...state },
          update: state,
        })
      }
      if (room) await bindCommsRoomAgent(tx, { channelId: room.id, agentId: input.agentId })
      if (!isCommsResponderMode(input.mode)) await pauseManagedClientsResponder(tx, access.id)
      else if (room) await ensureManagedMailTrigger(tx, { source: 'clients.reply', sourceId: access.id,
        agentId: input.agentId, channelId: room.id, endpointId: endpoint.id }, true)
      // Every save, the instructions included, moves the fence: a reply prepared
      // under the old role or the old instructions is not sent.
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

/**
 * Whether an agent's role on a channel still holds the authority it was given
 * with: the one answer the channel's page, the agent's page and a hired
 * recruit's setup list all show. A denial is false; an unavailable authority
 * read is an error, never a quiet false.
 */
export const isCommsAgentRoleAuthorized = async (
  prisma: PrismaClient,
  input: CommsAgentEndpointAuthorityInput,
  deps: CommsSourceAuthorityDeps = {},
): Promise<boolean> => {
  try {
    const authority = await prepareCommsAgentEndpointAuthority(prisma, { ...input, access: 'read' }, deps)
    return await authority(prisma)
  } catch (error) {
    if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return false
    throw error
  }
}

/** The channel's agents, each with whether its role is still authorized. */
export const listCommsEndpointAgents = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; viewerUserId?: string },
  deps: CommsSourceAuthorityDeps = {},
): Promise<CommsEndpointAgents> => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: { roomChannelId: true, provider: true, teamId: true, grantRequired: true },
  })
  const rows = endpoint ? await prisma.commsEndpointAgentAccess.findMany({
    where: { endpointId: input.endpointId, organizationId: input.organizationId },
    orderBy: [{ createdAt: 'asc' }, { agentId: 'asc' }],
    select: {
      agentId: true, mode: true, grantedByUserId: true,
      questionChannelId: true, instructions: true,
      agent: { select: { name: true, visibility: true, toolPolicy: true } },
    },
  }) : []
  const agents = await Promise.all(rows.map(async (row) => ({
    agentId: row.agentId,
    name: row.agent.name,
    visibility: row.agent.visibility,
    mode: row.mode,
    instructions: row.instructions,
    questionChannelId: row.questionChannelId,
    questionToolPolicy: normalizeToolPolicy(row.agent.toolPolicy).clients_ask === false ? 'disabled' as const
      : normalizeToolPolicy(row.agent.toolPolicy).clients_ask === true ? 'enabled' as const : 'default' as const,
    questionChannels: endpoint?.provider === 'email' && !endpoint.grantRequired && input.viewerUserId
      ? await listCommsQuestionChannels(prisma, { organizationId: input.organizationId, teamId: endpoint.teamId,
        agentId: row.agentId, userId: input.viewerUserId }) : [],
    authorized: endpoint ? await isCommsAgentRoleAuthorized(prisma, { endpointId: input.endpointId,
      organizationId: input.organizationId, teamId: endpoint.teamId, agentId: row.agentId,
      ...(endpoint.grantRequired ? { expectedBinding: await readCommsEndpointAuthorityBinding(prisma, {
        endpointId: input.endpointId, agentId: row.agentId,
      }) } : {}),
    }, deps) : false,
  })))
  return { agents, roomChannelId: endpoint?.roomChannelId ?? null }
}

/**
 * Agents the viewer may see that could be added and are not yet on the
 * channel: team agents only, never a system-managed, archived or private one.
 * Email and a website chat offer only their own team's agents; email requires
 * an enrolled, active shared mailbox; disconnected channels offer none.
 */
export const listCommsEndpointAgentCandidates = async (
  prisma: PrismaClient,
  input: { organizationId: string; endpointId: string; teamId: string | null; viewerUserId: string
    /**
     * UOA, not a local OrganizationMember row, proved the viewer active in this team. Without it a
     * UOA person's own team agents pass only through a channel binding, so in an organisation made
     * after the UOA membership cutover an unbound team agent was never offered.
     */
    uoaMembershipVerified: boolean },
): Promise<CommsEndpointAgentCandidates> => {
  const endpoint = await prisma.commsEndpoint.findFirst({
    where: { id: input.endpointId, organizationId: input.organizationId },
    select: { provider: true, status: true, teamId: true, audience: true, monitorUserId: true,
      gmailProviderAccountId: true,
      gmailConnection: { select: { ownerUserId: true, providerAccountId: true, teamId: true, status: true } },
      mailboxConnection: { select: { teamId: true, status: true } } },
  })
  if (!endpoint || (endpoint.provider !== 'facebook' && endpoint.provider !== 'instagram' &&
    endpoint.provider !== 'sms' && endpoint.provider !== 'apple_business' && endpoint.provider !== 'email' && endpoint.provider !== 'web'
    && !(endpoint.provider === 'whatsapp' && endpoint.audience === 'team' && endpoint.status === 'active'))
    || endpoint.status === 'disconnected'
    || (endpoint.provider === 'email' && !sharedMailboxIsActive(endpoint))) return { agents: [] }
  const agents = await prisma.agent.findMany({
    where: {
      AND: [
        buildVisibleAgentWhere({
          organizationId: input.organizationId,
          teamId: input.teamId,
          userId: input.viewerUserId,
          uoaMembershipVerified: input.uoaMembershipVerified,
        }),
        {
          visibility: 'team',
          ...(['email', 'web', 'whatsapp', 'sms', 'apple_business'].includes(endpoint.provider) ? { teamId: endpoint.teamId } : {}),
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

export type AgentCommsChannelRow = Pick<AgentClientChannel, 'endpointId' | 'label' | 'provider' | 'status' | 'mode'>
  & { authorized: boolean; hasInstructions: boolean }

/**
 * The connected Clients channels one agent is on in the selected team, as its
 * page lists them: `listAgentClientChannels`, the one reader of where an
 * agent works, plus whether the team gave it instructions there and whether
 * its role there is still authorized. The instructions themselves stay on the
 * channel's page.
 */
export const listAgentCommsChannels = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; agentId: string; viewerUserId?: string },
  deps: CommsSourceAuthorityDeps = {},
): Promise<AgentCommsChannelRow[]> => {
  const channels = await listAgentClientChannels(prisma, input)
  if (channels.length === 0) return []
  const instructed = new Set((await prisma.commsEndpointAgentAccess.findMany({
    where: { organizationId: input.organizationId, agentId: input.agentId,
      endpointId: { in: channels.map((row) => row.endpointId) },
      instructions: { not: null } },
    select: { endpointId: true },
  })).map((row) => row.endpointId))
  return Promise.all(channels.map(async ({ endpointId, label, provider, status, mode, teamId }) => ({
    endpointId, label, provider, status, mode, hasInstructions: instructed.has(endpointId),
    authorized: await isCommsAgentRoleAuthorized(prisma, {
      endpointId, organizationId: input.organizationId, teamId, agentId: input.agentId,
      ...(provider === 'email' && input.viewerUserId ? {
        expectedBinding: await readCommsEndpointAuthorityBinding(prisma, { endpointId, agentId: input.agentId }),
      } : {}),
    }, deps),
  })))
}

/**
 * A disconnect's share of the record, in its transaction: every agent leaves
 * the channel and its room together.
 */
export const removeCommsEndpointAgents = async (
  tx: Prisma.TransactionClient,
  input: { endpointId: string; roomChannelId: string | null },
): Promise<void> => {
  const agents = await tx.commsEndpointAgentAccess.findMany({
    where: { endpointId: input.endpointId }, select: { agentId: true },
  })
  await unbindCommsRoomAgents(tx, { roomChannelId: input.roomChannelId, agentIds: agents.map((row) => row.agentId) })
  await tx.commsEndpointAgentAccess.deleteMany({ where: { endpointId: input.endpointId } })
}
