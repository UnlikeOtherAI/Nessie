import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_ATTENTION_ALERT_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
  NESSIE_SUPPORT_CRM_CAPTURE_TOPIC,
  NESSIE_SUPPORT_NAME,
  NessieSupportCrmCaptureJobPayloadSchema,
  type NessieSupportProvenance,
} from '@nessie/schemas'

import { resolveContactIdentity } from './comms-contact-identity.js'
import { storeInboundCommsMessage } from './comms-inbound-store.js'
import { COMMS_WEB_CLOSED_STATES } from './comms-web-intake.js'

/*
 * A reporter's message, filed with Nessie Support (docs/standards/nessie-support.md).
 *
 * The support team is the Nessie team `NESSIE_SUPPORT_TEAM_ID` names; its one
 * `nessie` channel is created on first use and every member of that team can
 * answer it. One stream per reporter per team, keyed by the reporter's ids, so
 * each of their teams has its own thread; one contact per person, keyed by
 * their UnlikeOtherAI subject. A reporter's direct message holds the whole
 * history while our side opens a new conversation after the last one was
 * resolved. Takes the endpoint's lock, then the identity's, the stream's and
 * the conversation's, the order every Clients writer takes.
 */

const SUPPORT_ACCOUNT_ID = 'nessie-support'

type Tx = Prisma.TransactionClient

/** The Nessie team that answers Nessie Support, or null on an install that does not. */
export const nessieSupportTeamId = (): string | null => {
  const value = process.env.NESSIE_SUPPORT_TEAM_ID?.trim()
  return value && /^[0-9a-f-]{36}$/i.test(value) ? value.toLowerCase() : null
}

export type NessieSupportEndpoint = { id: string; organizationId: string; teamId: string; externalAccountId: string }

/** The support team's `nessie` channel, locked; created the first time anyone writes. */
export const ensureNessieSupportEndpointInTransaction = async (tx: Tx): Promise<NessieSupportEndpoint | null> => {
  const teamId = nessieSupportTeamId()
  if (!teamId) return null
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${teamId}), hashtext('nessie_support_endpoint'))`
  const team = await tx.team.findUnique({
    where: { id: teamId }, select: { project: { select: { organizationId: true } } },
  })
  if (!team) return null
  const organizationId = team.project.organizationId
  const select = { id: true, organizationId: true, teamId: true, externalAccountId: true } as const
  const endpoint = await tx.commsEndpoint.findFirst({
    where: { organizationId, teamId, provider: 'nessie', externalAccountId: SUPPORT_ACCOUNT_ID },
    select,
  }) ?? await tx.commsEndpoint.create({
    data: {
      organizationId, teamId, provider: 'nessie', externalAccountId: SUPPORT_ACCOUNT_ID,
      label: NESSIE_SUPPORT_NAME, address: '', audience: 'team',
      // Nothing to connect: Nessie carries the messages both ways.
      status: 'active', syncHealthCode: 'healthy',
    },
    select,
  })
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
  return endpoint
}

export type NessieSupportReporterFacts = {
  organizationId: string
  teamId: string
  userId: string
  /** The reporter's Nessie Support direct message, where replies go. */
  supportChannelId: string
  uoaSubject: string | null
  name: string | null
  email: string | null
  teamName: string | null
  organizationName: string | null
}

export type NessieSupportIntakeInput = {
  /** The reporter's message in their direct message: one message is filed once. */
  sourceMessageId: string
  text: string
  occurredAt: Date
  reporter: NessieSupportReporterFacts
  /** Sent with a report from an agent's card; absent for a plain message. */
  provenance: NessieSupportProvenance | null
}

export type NessieSupportIntakeResult =
  | { outcome: 'unconfigured' }
  | {
    outcome: 'stored' | 'replayed'
    organizationId: string; teamId: string; endpointId: string
    conversationId: string; messageId: string; linkId: string
  }

const openStream = async (tx: Tx, endpoint: NessieSupportEndpoint, reporter: NessieSupportReporterFacts, now: Date) => {
  const identity = await resolveContactIdentity(tx, endpoint, {
    provider: 'nessie', personKey: reporter.uoaSubject ?? `user:${reporter.userId}`, name: reporter.name,
    email: reporter.email,
  }, now)
  const externalStreamId = `${reporter.organizationId}:${reporter.teamId}:${reporter.userId}`
  const customerAddress = reporter.email ?? `nessie:${reporter.userId}`
  const select = { id: true, identityId: true, customerAddress: true, customerDisplayName: true } as const
  const stream = await tx.commsStream.findUnique({
    where: { endpointId_externalStreamId: { endpointId: endpoint.id, externalStreamId } }, select,
  }) ?? await tx.commsStream.create({
    data: {
      endpointId: endpoint.id, externalStreamId, customerAddress, customerDisplayName: reporter.name,
      identityId: identity?.id ?? null, subject: null,
    },
    select,
  })
  const changes = {
    ...(!stream.identityId && identity ? { identityId: identity.id } : {}),
    ...(stream.customerAddress !== customerAddress ? { customerAddress } : {}),
    ...(reporter.name && stream.customerDisplayName !== reporter.name ? { customerDisplayName: reporter.name } : {}),
  }
  if (Object.keys(changes).length > 0) await tx.commsStream.update({ where: { id: stream.id }, data: changes })
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
  return stream.id
}

const saveLink = async (tx: Tx, endpointId: string, streamId: string, input: NessieSupportIntakeInput) => {
  const { reporter } = input
  // A known value is never blanked by a later message that lacks it.
  const facts = {
    streamId,
    supportChannelId: reporter.supportChannelId,
    sourceOrganizationId: reporter.organizationId,
    ...(reporter.uoaSubject ? { uoaSubject: reporter.uoaSubject } : {}),
    ...(reporter.name ? { name: reporter.name } : {}),
    ...(reporter.email ? { email: reporter.email } : {}),
    ...(reporter.teamName ? { teamName: reporter.teamName } : {}),
    ...(reporter.organizationName ? { organizationName: reporter.organizationName } : {}),
    ...(input.provenance ? { provenance: input.provenance } : {}),
  }
  return tx.commsNessieSupportLink.upsert({
    where: {
      endpointId_sourceUserId_sourceTeamId: {
        endpointId, sourceUserId: reporter.userId, sourceTeamId: reporter.teamId,
      },
    },
    create: { endpointId, sourceUserId: reporter.userId, sourceTeamId: reporter.teamId, ...facts },
    update: facts,
    select: { id: true, crmCapturedAt: true, crmIdentityUserId: true },
  })
}

/**
 * Write a reporter to the support team's CRM, by a job, as the support person
 * who first answered them (`crmIdentityUserId`): Nessie never writes to a CRM
 * as nobody. Until someone has answered there is nobody to act as, and the
 * first answer queues it (comms-nessie-support-reply.ts). One job per message,
 * because the capture itself is idempotent and a dead earlier job must not
 * block a later one.
 */
export const enqueueNessieSupportCrmCapture = async (
  tx: Tx,
  link: { id: string; crmCapturedAt: Date | null; crmIdentityUserId: string | null },
  messageId: string,
): Promise<void> => {
  if (link.crmCapturedAt || !link.crmIdentityUserId) return
  await enqueueQueueJob(tx, {
    topic: NESSIE_SUPPORT_CRM_CAPTURE_TOPIC,
    payload: NessieSupportCrmCaptureJobPayloadSchema.parse({ linkId: link.id }),
    idempotencyKey: `nessie-support-crm-capture:${link.id}:${messageId}`,
    maxAttempts: 12,
  })
}

const openConversation = async (tx: Tx, organizationId: string, streamId: string): Promise<string> => {
  const open = await tx.commsConversationStream.findFirst({
    where: { streamId, conversation: { state: { notIn: [...COMMS_WEB_CLOSED_STATES] } } },
    orderBy: { conversation: { createdAt: 'desc' } },
    select: { conversationId: true },
  })
  const conversationId = open?.conversationId ?? (await tx.commsConversation.create({
    data: { organizationId, topic: NESSIE_SUPPORT_NAME, streams: { create: { streamId } } },
    select: { id: true },
  })).id
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
  return conversationId
}

/**
 * File one message from a reporter's Nessie Support direct message. Replaying
 * the same message stores nothing.
 */
export const intakeNessieSupportMessage = async (
  prisma: PrismaClient,
  input: NessieSupportIntakeInput,
): Promise<NessieSupportIntakeResult> => prisma.$transaction(async (tx) => {
  const endpoint = await ensureNessieSupportEndpointInTransaction(tx)
  if (!endpoint) return { outcome: 'unconfigured' as const }
  const streamId = await openStream(tx, endpoint, input.reporter, input.occurredAt)
  const link = await saveLink(tx, endpoint.id, streamId, input)
  const base = {
    organizationId: endpoint.organizationId, teamId: endpoint.teamId, endpointId: endpoint.id, linkId: link.id,
  }
  const stored = await tx.commsMessage.findUnique({
    where: { streamId_providerMessageId: { streamId, providerMessageId: input.sourceMessageId } },
    select: { id: true, conversationId: true },
  })
  if (stored) return { ...base, outcome: 'replayed' as const, conversationId: stored.conversationId, messageId: stored.id }
  const conversationId = await openConversation(tx, endpoint.organizationId, streamId)
  const { messageId } = await storeInboundCommsMessage(tx, endpoint, {
    conversationId, streamId, providerMessageId: input.sourceMessageId, text: input.text,
    authorLabel: input.reporter.name, now: input.occurredAt,
  })
  await enqueueNessieSupportCrmCapture(tx, link, messageId)
  // A report from an agent's card rings whoever answers the channel; a reporter's
  // later message waits in Needs reply like any customer's.
  if (input.provenance) {
    await enqueueQueueJob(tx, {
      topic: COMMS_ATTENTION_ALERT_TOPIC,
      payload: CommsAttentionAlertJobPayloadSchema.parse({
        reason: 'nessie_support_report', conversationId, eventKey: `nessie-support-report:${messageId}`, agentId: null,
      }),
      idempotencyKey: `clients-attention:nessie-support-report:${messageId}`,
    })
  }
  return { ...base, outcome: 'stored' as const, conversationId, messageId }
})
