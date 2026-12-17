import type { PrismaClient } from '@prisma/client'
import { teamOrOrganizationScope } from '@nessie/db'
import type { PgQueueProvider, PgRealtimeTransport } from '@nessie/runtime'
import {
  NESSIE_SUPPORT_RELAY_TOPIC,
  NessieSupportRelayJobPayloadSchema,
  parseNessieSupportHomeKey,
  type NessieSupportRelayJobPayload,
} from '@nessie/schemas'
import { intakeNessieSupportMessage, type NessieSupportIntakeResult } from '@nessie/team-admin'

/*
 * `nessie_support.relay` (docs/standards/nessie-support.md): a person's
 * message in their Nessie Support direct message, filed with the support
 * team's Inbox. The direct message is the reporter's record; this copies its
 * words across, once per message (the intake keys it by the message id), with
 * who wrote it and from which team. A report from a card carries the name and
 * email read with the reporter's own session at Send; a later message is filed
 * under what the first one recorded, or their user row where nothing was.
 */

export type NessieSupportRelayDeps = {
  prisma: PrismaClient
  realtime?: Pick<PgRealtimeTransport, 'publishWs'>
}

export type NessieSupportRelayOutcome =
  | { outcome: 'skipped'; reason: 'message_missing' | 'not_a_report' }
  | NessieSupportIntakeResult

export const relayNessieSupportMessage = async (
  deps: NessieSupportRelayDeps,
  payload: NessieSupportRelayJobPayload,
): Promise<NessieSupportRelayOutcome> => {
  const { prisma } = deps
  const message = await prisma.message.findUnique({
    where: { id: payload.messageId },
    select: {
      id: true, content: true, createdAt: true, deletedAt: true, role: true, userId: true,
      thread: { select: { channel: { select: { id: true, dmKey: true, systemChannelType: true } } } },
    },
  })
  if (!message || message.deletedAt) return { outcome: 'skipped', reason: 'message_missing' }
  const { channel } = message.thread
  const home = channel.dmKey ? parseNessieSupportHomeKey(channel.dmKey) : null
  if (channel.systemChannelType !== 'nessie_support' || message.role !== 'user' || !message.userId
    || !home || home.userId !== message.userId || !message.content.trim()) {
    return { outcome: 'skipped', reason: 'not_a_report' }
  }
  const [user, team, organization] = await Promise.all([
    prisma.user.findUnique({ where: { id: home.userId }, select: { displayName: true, email: true, uoaSub: true } }),
    prisma.team.findUnique({ where: { id: home.teamId }, select: { name: true } }),
    prisma.organization.findUnique({ where: { id: home.organizationId }, select: { name: true } }),
  ])
  const result = await intakeNessieSupportMessage(prisma, {
    sourceMessageId: message.id,
    text: message.content,
    occurredAt: message.createdAt,
    provenance: payload.provenance ?? null,
    reporter: {
      ...home,
      supportChannelId: channel.id,
      uoaSubject: user?.uoaSub ?? null,
      name: payload.reporter?.name ?? user?.displayName ?? null,
      email: payload.reporter?.email ?? user?.email ?? null,
      teamName: team?.name ?? null,
      organizationName: organization?.name ?? null,
    },
  })
  if (result.outcome === 'stored') {
    await deps.realtime?.publishWs([teamOrOrganizationScope({
      organizationId: result.organizationId, teamId: result.teamId,
    })], {
      event: 'comms.updated', data: { endpointId: result.endpointId, conversationId: result.conversationId },
      idempotencyKey: `nessie-support-relay:${message.id}:changed`,
    }).catch(() => undefined)
  }
  return result
}

/** An install with no support team settles the job: there is nowhere to file it, and retrying will not make one. */
export const registerNessieSupportRelaySubscription = (
  deps: NessieSupportRelayDeps & { subscribe: PgQueueProvider['subscribe']; abortSignal: AbortSignal },
): void => {
  deps.subscribe(NESSIE_SUPPORT_RELAY_TOPIC, async (job) => {
    const payload = NessieSupportRelayJobPayloadSchema.parse(job.payload)
    const outcome = await relayNessieSupportMessage(deps, payload)
    if (outcome.outcome !== 'stored' && outcome.outcome !== 'replayed') {
      console.warn(JSON.stringify({ event: 'nessie_support.relay.settled', messageId: payload.messageId, ...outcome }))
    }
  }, { signal: deps.abortSignal })
}
