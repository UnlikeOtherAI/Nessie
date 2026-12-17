import type { PrismaClient } from '@prisma/client'
import { channelRoomTeamId } from '@nessie/db'
import { authorizeMailEvents, commsMailSyncEnabled, mailAutomationAgentAuthorized } from '@nessie/team-admin'
import { z } from 'zod'
import { mailArrivalRoutingAllowsTrigger, readMailArrivalRouting } from './mail-automation-routing.js'
import { readScopedEmailWatch, emailArrivalSenderFacts, type EmailArrivalReadDeps } from './email-trigger-arrival-matching.js'
import { loadSlackArrivalOwner } from './slack-arrival-triggers.js'
import { EmailTriggerSourceSchema } from '@nessie/schemas'
import { isJsonRecord } from '@nessie/runtime'
import {
  extractTriggerEffectiveUserId,
  extractTriggerLaunchOrigin,
  soleReaderOfChannel,
} from '@nessie/runtime'

/**
 * Recheck the personal source when its queued arrival reaches the dispatcher:
 * its owner, and the team the account belongs to — an arrival wakes only that
 * team's triggers (docs/standards/team-model.md).
 */
export const loadEmailArrivalOwner = async (
  prisma: PrismaClient,
  input: { connectionId: unknown; organizationId: string; ownerUserId: string;
    source?: unknown; teamId?: unknown; ownershipRevision?: unknown },
  deps: { humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission } = {},
): Promise<{ ownerUserId: string; teamId: string } | null> => {
  const { connectionId } = input
  const parsedId = z.string().uuid().safeParse(connectionId)
  if (!parsedId.success) return null
  if (input.source === 'mailbox') {
    // A private SMTP/IMAP account has no ambient team. Its explicit watcher
    // supplies the immutable team captured when that person's trigger was saved.
    const team = z.string().uuid().safeParse(input.teamId)
    const revision = z.number().int().min(0).safeParse(input.ownershipRevision)
    if (!team.success || !revision.success) return null
    const mailbox = await prisma.mailboxConnection.findFirst({ where: {
      id: parsedId.data, organizationId: input.organizationId,
      OR: [{ ownerUserId: input.ownerUserId, teamId: null }, { ownerUserId: null, teamId: team.data }], status: 'active',
      ownershipRevision: revision.data,
    }, select: { ownerUserId: true, authorizationOrigin: true } })
    if (!mailbox) return null
    const decision = await authorizeMailEvents(prisma, {
      organizationId: input.organizationId, userId: input.ownerUserId,
      teamId: mailbox.ownerUserId === null ? team.data : null,
      requireManager: mailbox.ownerUserId === null, sourceOrigin: mailbox.authorizationOrigin,
    }, undefined, { humanAuthority: deps.humanAuthorityAdmission })
    if (decision === 'unavailable') throw new Error('Mail arrival authority unavailable')
    return decision === 'allowed' ? { ownerUserId: input.ownerUserId, teamId: team.data } : null
  }
  if (input.source !== undefined && input.source !== 'provider') return null
  const connection = await prisma.commsConnection.findFirst({
    where: {
      id: parsedId.data,
      organizationId: input.organizationId,
      ownerUserId: input.ownerUserId,
      status: 'active',
      provider: { in: ['google', 'microsoft'] },
    },
    select: { ownerUserId: true, organizationId: true, teamId: true,
      authorizationOrigin: true, provider: true, grantedScopes: true, disabledCapabilities: true },
  })
  if (!connection || !commsMailSyncEnabled(connection)) return null
  const decision = await authorizeMailEvents(prisma, {
    organizationId: connection.organizationId, userId: connection.ownerUserId, teamId: connection.teamId,
    sourceOrigin: connection.authorizationOrigin,
  }, undefined, { humanAuthority: deps.humanAuthorityAdmission })
  if (decision === 'unavailable') throw new Error('Mail arrival authority unavailable')
  return decision === 'allowed' ? { ownerUserId: connection.ownerUserId, teamId: connection.teamId } : null
}

/** Private PA watches retain their home; explicit shared readers retain their authorized team channel. */
export const canReceiveEmailArrival = async (
  prisma: PrismaClient,
  input: {
    ownerUserId: string
    agentId: string | null
    connectionId: unknown
    source: unknown
    organizationId: string
    config: unknown
    targetChannelId: string | null
    /** The team of the account the mail arrived in: the target room must be in it. */
    teamId: string
    workflow: boolean
  },
): Promise<boolean> => {
  if (input.workflow || !input.targetChannelId) return false
  const origin = extractTriggerLaunchOrigin(input.config)
  if (extractTriggerEffectiveUserId(input.config) !== input.ownerUserId
    || origin?.userId !== input.ownerUserId
    || origin.organizationId !== input.organizationId || origin.teamId !== input.teamId) return false
  const channel = await prisma.channel.findFirst({
    where: {
      id: input.targetChannelId,
      organizationId: input.organizationId,
      deletedAt: null,
    },
    select: {
      dmKey: true,
      type: true, visibility: true, archivedAt: true,
      organizationId: true,
      systemChannelType: true,
      members: { select: { userId: true }, take: 2 },
      project: { select: { teamId: true } },
      teamId: true,
    },
  })
  const route = isJsonRecord(input.config) && isJsonRecord(input.config['mailboxRouting'])
    ? input.config['mailboxRouting'] : null
  if (channel && input.agentId && channel.type === 'standard' && !channel.systemChannelType
    && !channel.archivedAt && channelRoomTeamId(channel) === input.teamId
    && route && route['accountId'] === input.connectionId && route['teamId'] === input.teamId
    && route['source'] === input.source && (input.source === 'mailbox' || input.source === 'provider')
    && isJsonRecord(input.config) && input.config['emailReplyBehavior'] !== 'automatic') {
    const [agent, binding, readable] = await Promise.all([
      prisma.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId,
        teamId: input.teamId, deletedAt: null, agentKind: 'shared', visibility: 'team', systemSlug: null }, select: { id: true } }),
      prisma.agentBinding.findFirst({ where: { agentId: input.agentId, channelId: input.targetChannelId },
        select: { id: true } }),
      prisma.channel.findFirst({ where: { id: input.targetChannelId,
        OR: [{ visibility: 'public' }, { members: { some: { userId: input.ownerUserId } } }] }, select: { id: true } }),
    ])
    return Boolean(agent && binding && readable && await mailAutomationAgentAuthorized(prisma, {
      accountId: String(input.connectionId), source: input.source, organizationId: input.organizationId,
      teamId: input.teamId, ownerUserId: input.ownerUserId, agentId: input.agentId,
    }))
  }
  return channel !== null
    && channelRoomTeamId(channel) === input.teamId
    && soleReaderOfChannel(channel) === input.ownerUserId
}

/**
 * A person's own arrival that is not mail (Slack) reaches only that person's
 * private trigger whose room nobody else reads: the same private-home branch
 * as mail, with no shared-reader routing (docs/standards/arrival-watches.md).
 */
export const canReceivePersonalArrival = (
  prisma: PrismaClient,
  input: { ownerUserId: string; agentId: string | null; organizationId: string; config: unknown;
    targetChannelId: string | null; teamId: string; workflow: boolean },
): Promise<boolean> => canReceiveEmailArrival(prisma, { ...input, connectionId: undefined, source: undefined })

/** The same owner and private-home checks apply to a queued delivery retry. */
export const resolveEmailArrivalRunOwner = async (
  prisma: PrismaClient,
  input: { payload: Record<string, unknown>; config: unknown; targetChannelId: string | null;
    triggerId: string; agentId: string },
  deps: EmailArrivalReadDeps = {},
): Promise<string | null> => {
  const origin = extractTriggerLaunchOrigin(input.config)
  if (!origin) return null
  const mail = await loadEmailArrivalOwner(prisma, {
    connectionId: input.payload['connectionId'], source: input.payload['source'],
    ownershipRevision: input.payload['ownershipRevision'], teamId: origin.teamId,
    organizationId: origin.organizationId, ownerUserId: origin.userId,
  }, deps)
  if (!mail || !(await canReceiveEmailArrival(prisma, {
    ownerUserId: mail.ownerUserId, organizationId: origin.organizationId,
    agentId: input.agentId, connectionId: input.payload['connectionId'], source: input.payload['source'],
    config: input.config, targetChannelId: input.targetChannelId, teamId: mail.teamId, workflow: false,
  }))) return null
  const route = await readMailArrivalRouting(prisma, { organizationId: origin.organizationId,
    ownerUserId: mail.ownerUserId, teamId: mail.teamId, payload: input.payload })
  if (!mailArrivalRoutingAllowsTrigger(route, { id: input.triggerId, agentId: input.agentId,
    config: input.config })) return null
  const source = EmailTriggerSourceSchema.safeParse(isJsonRecord(input.config) ? input.config['emailSource'] : null)
  if (source.success && source.data.senderAccount) {
    const watch = await readScopedEmailWatch(prisma, { id: input.triggerId, config: input.config }, input.payload)
    if (!watch || isJsonRecord(input.config) && input.config['emailReplyBehavior'] === 'automatic'
      && (!watch.approved || input.payload['emailReplyScopeHash'] !== watch.scopeHash)) return null
    const facts = await emailArrivalSenderFacts(prisma, { organizationId: origin.organizationId,
      teamId: origin.teamId, userId: origin.userId, payload: input.payload }, deps)
    if (facts.length !== 1 || !facts[0]?.normal || facts[0].from !== watch.address) return null
  }
  return mail.ownerUserId
}

/** A queued Slack delivery rechecks its connection, owner and private home, as mail does. */
export const resolveSlackArrivalRunOwner = async (
  prisma: PrismaClient,
  input: { payload: Record<string, unknown>; config: unknown; targetChannelId: string | null; agentId: string },
  deps: EmailArrivalReadDeps = {},
): Promise<string | null> => {
  const origin = extractTriggerLaunchOrigin(input.config)
  if (!origin) return null
  const owner = await loadSlackArrivalOwner(prisma, { connectionId: input.payload['connectionId'],
    organizationId: origin.organizationId, ownerUserId: origin.userId }, deps)
  if (!owner || owner.teamId !== origin.teamId || !(await canReceivePersonalArrival(prisma, {
    ownerUserId: owner.ownerUserId, organizationId: origin.organizationId, agentId: input.agentId,
    config: input.config, targetChannelId: input.targetChannelId, teamId: owner.teamId, workflow: false,
  }))) return null
  return owner.ownerUserId
}
