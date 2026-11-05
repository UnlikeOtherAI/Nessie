import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import type { PreparedSavedActorAuthority } from '@nessie/runtime'
import { OUTREACH_SEND_TOPIC, type AuthorizedActionContext, type OutreachSendJob } from '@nessie/schemas'
import {
  admitOutreachBatch,
  beginOutreachAudience,
  commitOutreachAudienceStep,
  createOutreachBatch,
  nextOutreachAudienceStep,
  outreachAudienceProgress,
  prepareOutreachRenderings,
  resumeOutreachBatch,
  type OutreachAuthorityCapture,
  type OutreachBatchInput,
  type OutreachScope,
} from '@nessie/team-admin'

import type { PrepareOutreachAuthority } from '../../src/control/outreach/authority.js'
import type {
  OutreachChannelAnswer,
  OutreachChannelMessage,
  OutreachChannelSend,
} from '../../src/control/outreach/channel-send.js'
import { sendOutreachBatch } from '../../src/control/outreach/send-batch.js'
import type { OutreachConsentReader } from '../../src/control/outreach/consent.js'

/**
 * One local organisation and team with a person granted on an SMS channel,
 * removed after. Two seams are replaced, as the core suites replace them:
 * the UOA capture and re-admission of the presser's authority (what UOA
 * decides is not under test), and the channel's provider (no text leaves).
 * The fake provider writes the message a real sender writes under the send
 * key, in the state the scenario names, so the worker reads back the same
 * structural facts it reads in production.
 */

export type ProviderAnswer =
  | { kind: 'sent' }
  | { kind: 'unknown' }
  | { kind: 'refused'; code: string; message?: 'failed' | 'none'; errorCode?: string }

export type Provider = (to: string, turn: number) => ProviderAnswer | Promise<ProviderAnswer>

export const ACCEPT = (): ProviderAnswer => ({ kind: 'sent' })

export const outreachWorkerFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Outreach worker ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Outreach', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Front desk', projectId: project.id } })
  const user = await prisma.user.create({ data: { displayName: 'Sender', email: `${randomUUID()}@example.test` } })
  const sms = await prisma.commsEndpoint.create({ data: { address: '+447700900100', externalAccountId: randomUUID(),
    label: 'Front desk SMS', organizationId: organization.id, provider: 'sms', status: 'active', teamId: team.id } })
  await prisma.commsEndpointGrant.create({ data: { endpointId: sms.id, grantedByUserId: user.id, role: 'responder',
    userId: user.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const scope: OutreachScope = { organizationId: organization.id, teamId: team.id, userId: user.id }
  t.after(async () => {
    const batches = await prisma.outreachBatch.findMany({ where: { organizationId: organization.id },
      select: { id: true } })
    for (const batch of batches) {
      await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE topic = ${OUTREACH_SEND_TOPIC}
        AND payload->>'batchId' = ${batch.id}`)
    }
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const capture: OutreachAuthorityCapture = async () =>
    ({ decision: { status: 'allowed' }, origin: { fixture: 'origin' } }) as Awaited<ReturnType<OutreachAuthorityCapture>>
  const actorContext = { fixture: 'actor' } as unknown as AuthorizedActionContext

  /** The presser's standing as the scenario sets it; consumed afresh as each message is stamped. */
  const standing = { status: 'allowed' as 'allowed' | 'denied' | 'unavailable' }
  const prepareAuthority: PrepareOutreachAuthority = async () => ({
    get decision() { return { entitlements: { kind: 'local' }, status: standing.status } },
    consume: async () => ({ status: standing.status }),
  }) as unknown as PreparedSavedActorAuthority

  /** A batch to `addresses`, read, rendered and admitted as the fixture's person: sending, with its first epoch. */
  const sendingBatch = async (addresses: string[], input: Partial<OutreachBatchInput> = {}) => {
    const created = await createOutreachBatch(prisma, scope, {
      audience: { items: addresses.map((to, index) => ({ name: `Jana Nováková ${index}`, to })), kind: 'addresses' },
      body: 'Ahoj {{first_name}}, v sobotu máme zavřeno.', endpointId: sms.id,
      name: `Saturday ${randomUUID().slice(0, 6)}`, purpose: 'service', ...input,
    }, { status: 'draft' })
    let batch = await beginOutreachAudience(prisma, scope, created.id, null)
    for (;;) {
      const progress = outreachAudienceProgress(batch)!
      const step = await nextOutreachAudienceStep(prisma, batch, progress, 50)
      if (step.kind !== 'direct') {
        batch = await commitOutreachAudienceStep(prisma, scope, batch.id, { ...progress, revision: batch.revision },
          { candidates: [], looked: 0, next: null, noAddress: 0, restricted: 0 })
        break
      }
      batch = await commitOutreachAudienceStep(prisma, scope, batch.id, { ...progress, revision: batch.revision },
        { candidates: step.candidates, looked: step.candidates.length, next: step.next, noAddress: 0, restricted: 0 })
    }
    await prepareOutreachRenderings(prisma, scope, batch.id, {})
    const admitted = await admitOutreachBatch(prisma, scope, { actorContext, batchId: batch.id }, new Date(),
      { capture })
    // Rows are claimed in id order, so that is the order the provider is asked in.
    const order = (await prisma.outreachRecipient.findMany({ where: { batchId: admitted.id }, orderBy: { id: 'asc' },
      select: { address: true } })).map((row) => row.address)
    return { epochId: admitted.currentAuthorityId!, id: admitted.id, order }
  }

  /** What the fake provider was asked, in order: one entry per message offered. */
  const offered: string[] = []
  const conversation = await prisma.commsConversation.create({ data: { organizationId: organization.id,
    topic: 'Outreach' } })
  const fakeSend = (provider: Provider) => async (message: OutreachChannelMessage): Promise<OutreachChannelAnswer> => {
    offered.push(message.to)
    const turn = offered.filter((to) => to === message.to).length
    const answer = await provider(message.to, turn)
    if (answer.kind === 'refused' && answer.message !== 'failed') return { code: answer.code, kind: 'refused' }
    await prisma.commsMessage.create({ data: { body: message.body, clientRequestId: message.sendKey,
      conversationId: conversation.id, deliveryErrorCode: answer.kind === 'refused' ? answer.errorCode ?? null : null,
      deliveryState: answer.kind === 'sent' ? 'sent' : answer.kind === 'unknown' ? 'delivery_unknown' : 'failed',
      kind: 'outbound', occurredAt: new Date() } })
    return answer.kind === 'sent' ? { kind: 'sent' }
      : { code: answer.kind === 'unknown' ? 'DELIVERY_UNKNOWN' : answer.code, kind: 'refused' }
  }

  // Consent outcomes are supplied at the CRM read boundary; its signed transport has its own coverage.
  const consentReader = { read: (async () => new Map()) as OutreachConsentReader }
  const readConsent: OutreachConsentReader = (input) => consentReader.read(input)
  const send = (job: OutreachSendJob, provider: Provider = ACCEPT, signal = new AbortController().signal) =>
    sendOutreachBatch({ prepareAuthority, prisma, readConsent, send: fakeSend(provider) }, job, { signal })

  /** The worker's own channel sender, down to the mailbox's SMTP hand-over, which is the one seam replaced. */
  const sendThrough = (job: OutreachSendJob, channelSend: OutreachChannelSend) =>
    sendOutreachBatch({ prepareAuthority, prisma, readConsent, send: channelSend },
      job, { signal: new AbortController().signal })

  /** The team's mailbox as an email channel, with the person managing it and its sign-in stored. */
  const emailChannel = async (encryptionSecret: string) => {
    const mailbox = await prisma.mailboxConnection.create({ data: { address: `desk-${randomUUID()}@example.test`,
      imapHost: 'imap.example.test', imapPort: 993, label: 'Desk', organizationId: organization.id,
      smtpHost: 'smtp.example.test', smtpPort: 587, status: 'active', teamId: team.id,
      username: 'desk@example.test' } })
    await prisma.mailboxConnectionCredential.create({ data: { connectionId: mailbox.id, secretCiphertext:
      sealSecret(encryptionSecret, 'fixture-only-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } })
    const endpoint = await prisma.commsEndpoint.create({ data: { address: mailbox.address,
      createdAt: new Date(Date.now() - 86_400_000), externalAccountId: mailbox.id, label: 'Desk',
      mailboxConnectionId: mailbox.id, monitorUserId: user.id, organizationId: organization.id, provider: 'email',
      status: 'active', teamId: team.id } })
    await prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, grantedByUserId: user.id,
      role: 'manager', userId: user.id } })
    return endpoint
  }

  const states = async (batchId: string): Promise<Record<string, string>> => Object.fromEntries(
    (await prisma.outreachRecipient.findMany({ where: { batchId }, orderBy: { id: 'asc' } }))
      .map((row) => [row.address, row.skipReason ? `${row.state}:${row.skipReason}` : row.state]))

  const batchOf = (id: string) => prisma.outreachBatch.findUniqueOrThrow({ where: { id } })

  const queued = (batchId: string) => prisma.$queryRaw<Array<{ key: string; dueInMs: number }>>(Prisma.sql`
    SELECT idempotency_key AS key, (extract(epoch FROM enqueued_at - now()) * 1000)::float8 AS "dueInMs"
      FROM queue_jobs WHERE topic = ${OUTREACH_SEND_TOPIC} AND payload->>'batchId' = ${batchId}
       AND status = 'pending' ORDER BY enqueued_at, idempotency_key
  `)

  const resume = (batchId: string) => resumeOutreachBatch(prisma, scope, { actorContext, batchId }, { capture })

  /** Fresh numbers each call: another batch's message in the last day would hold a number back (`too_recent`). */
  let issued = 0
  const numbers = (count: number) => Array.from({ length: count }, () => {
    issued += 1
    return `+44770090${String(1000 + issued)}`
  })

  return { batchOf, consentReader, emailChannel, numbers, offered, organization,
    prepareAuthority, prisma, queued, resume, scope,
    send, sendThrough, sendingBatch, sms, standing, states, team, user }
}
