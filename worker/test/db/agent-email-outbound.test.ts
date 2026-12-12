import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createFileService, getStorage } from '@nessie/runtime'
import { parseInboundEmail } from '@nessie/agent-mail'

import { PrismaClient } from '@prisma/client'
import type { AgentMailConfig, AgentMailTransport } from '@nessie/agent-mail'

import { sweepStuckSends } from '../../src/control/agent-email/delivery-events.js'
import {
  SendRateLimitedError,
  SuppressedRecipientError,
  queueOutboundEmail,
  dispatchQueuedEmail,
} from '../../src/control/agent-email/outbound.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('hosted email resumes partial file preparation and dispatches its accounted snapshots once', async () => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-outbound-files-'))
  const seeded = await seedMailbox(prisma)
  const files = createFileService({ prisma, storage: getStorage({ provider: 'filesystem', localPath: directory }),
    maxUploadBytes: 25 * 1024 * 1024 })
  const attachmentInputs = [
    { id: randomUUID(), filename: 'žluťoučký.pdf', mime: 'application/pdf', bytes: Buffer.from([0, 255, 1, 254]) },
    { id: randomUUID(), filename: 'data.csv', mime: 'text/csv', bytes: Buffer.from('a,b\n1,2') },
  ]
  let failSecond = true
  const flakyFiles = { ...files, store: async (input: Parameters<typeof files.store>[0]) => {
    if (input.filename === 'data.csv' && failSecond) { failSecond = false; throw new Error('storage interrupted') }
    return files.store(input)
  } }
  const input = { ...seeded, sendKey: `snapshot:${randomUUID()}`, to: ['recipient@example.test'], text: 'Files attached',
    subject: 'Exports', attachments: attachmentInputs }
  let raw = ''
  let sends = 0
  const sending = { ...transport, sendRaw: async (send: { rawMessage: string }) => {
    sends += 1; raw = send.rawMessage; return { sesMessageId: 'snapshot-send' }
  } }
  try {
    for (const file of attachmentInputs) {
      const stored = await files.store({ organizationId: seeded.organizationId, uploaderId: null,
        filename: file.filename, mime: file.mime, body: Readable.from(file.bytes), attribution: {
          organizationId: seeded.organizationId, actorId: 'test', actorType: 'service', systemComponent: 'test',
        } })
      file.id = stored.attachment.id
    }
    await assert.rejects(queueOutboundEmail({ prisma, config, transport: sending, files: flakyFiles }, input), /interrupted/)
    const preparing = await prisma.emailMessage.findUniqueOrThrow({ where: { sendKey: input.sendKey } })
    assert.equal(preparing.deliveryState, null)
    assert.equal(sends, 0)
    // The first file has already been snapshotted; losing its original must
    // not prevent the surviving job from completing the second file.
    await files.delete(attachmentInputs[0]!.id, seeded.organizationId,
      { organizationId: seeded.organizationId, actorId: 'test', actorType: 'service', systemComponent: 'test' })
    assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `agent-email:send:${preparing.id}` } }), 1)
    const recovered = await Promise.all([1, 2].map(() =>
      dispatchQueuedEmail({ prisma, config, transport: sending, files }, preparing.id)))
    assert.equal(recovered.filter((result) => result.status === 'sent').length, 1)
    const queued = await queueOutboundEmail({ prisma, config, transport: sending, files }, input)
    assert.equal(queued.id, preparing.id)
    const snapshots = await prisma.attachment.findMany({ where: { emailMessageId: queued.id } })
    assert.equal(snapshots.length, 2)
    assert.equal(await prisma.storageUsageEvent.count({ where: { organizationId: seeded.organizationId, operation: 'store' } }), 4)
    await dispatchQueuedEmail({ prisma, config, transport: sending, files }, queued.id)
    assert.equal(sends, 1)
    const parsed = await parseInboundEmail(Buffer.from(raw))
    assert.deepEqual(parsed.attachments.map((file) => file.content), attachmentInputs.map((file) => file.bytes))
    assert.deepEqual(parsed.attachments.map((file) => file.filename), attachmentInputs.map((file) => file.filename))
    for (const snapshot of snapshots) await files.delete(snapshot.id, seeded.organizationId,
      { organizationId: seeded.organizationId, actorId: 'test', actorType: 'service', systemComponent: 'test' })
    for (const file of attachmentInputs) await files.delete(file.id, seeded.organizationId,
      { organizationId: seeded.organizationId, actorId: 'test', actorType: 'service', systemComponent: 'test' })
  } finally {
    await cleanup(prisma, seeded.organizationId)
    await prisma.$disconnect()
    await rm(directory, { recursive: true, force: true })
  }
})

/**
 * Outbound sending against the real database.
 *
 * The property that matters here cannot be tested with a fake: a duplicate
 * email is the one failure in this feature nobody can take back, and what
 * prevents it is a unique index. These drive the real writes.
 */

const config: AgentMailConfig = {
  customDomains: false,
  domain: 'nessie.works',
  inboundBucket: 'mail',
  inboundPrefix: '',
  inboundRetentionDays: 30,
  maxInboundBytes: 25 * 1024 * 1024,
  maxSendsPerHour: 3,
  sesRegion: 'eu-west-1',
  snsTopicArn: 'arn:aws:sns:eu-west-1:1:mail',
}

const transport = {
  createDomainIdentity: async () => ({ dkimTokens: [] }),
  deleteInboundObject: async () => undefined,
  getDomainIdentity: async () => null,
  getInboundObject: async () => Buffer.from(''),
  headInboundObject: async () => ({ contentLength: 0 }),
  sendRaw: async () => ({ sesMessageId: 'ses-1' }),
} as AgentMailTransport

const seedMailbox = async (prisma: PrismaClient) => {
  const org = await prisma.organization.create({ data: { name: `out ${randomUUID()}` } })
  const user = await prisma.user.create({ data: {
    email: `${randomUUID()}@test.local`, displayName: 'Local mail manager' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await prisma.channel.create({
    data: {
      label: 'mail',
      organizationId: org.id,
      projectId: project.id,
      slug: `mail-${randomUUID()}`,
      systemChannelType: 'agent_email',
      teamId: team.id,
    },
  })
  const agent = await prisma.agent.create({
    data: { name: 'Support', organizationId: org.id, teamId: team.id, role: 'assistant' },
  })
  const mailbox = await prisma.agentMailbox.create({
    data: {
      address: `out-${randomUUID().slice(0, 8)}@nessie.works`,
      agentId: agent.id,
      channelId: channel.id,
      organizationId: org.id, teamId: team.id, createdByUserId: user.id,
      enabled: true, canSend: true, inferenceOrigin: { userId: user.id, consentId: randomUUID() },
    },
  })
  return { mailboxId: mailbox.id, organizationId: org.id }
}

const cleanup = async (prisma: PrismaClient, organizationId: string) => {
  const managers = await prisma.organizationMember.findMany({ where: { organizationId }, select: { userId: true } })
  await prisma.queueJob.deleteMany({ where: { topic: 'agent-email.send', payload: { path: ['organizationId'], equals: organizationId } } })
  const mailboxes = await prisma.agentMailbox.findMany({
    select: { channelId: true, id: true },
    where: { organizationId },
  })
  for (const mailbox of mailboxes) {
    await prisma.agentMailbox.delete({ where: { id: mailbox.id } })
    await prisma.channel.delete({ where: { id: mailbox.channelId } }).catch(() => undefined)
  }
  await prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined)
  await prisma.user.deleteMany({ where: { id: { in: managers.map((row) => row.userId) } } })
}

for (const scope of ['agent_send', 'external_draft', 'legacy'] as const) {
  runDatabaseTest(`SES refuses unreviewed ${scope} agent mail while a direct human send remains valid`, async () => {
    const prisma = new PrismaClient(), seed = await seedMailbox(prisma)
    let sends = 0
    const sending = { ...transport, sendRaw: async () => {
      sends += 1
      return { sesMessageId: 'human-send' }
    } }
    try {
      const mailbox = await prisma.agentMailbox.update({ where: { id: seed.mailboxId },
        data: { sendPolicy: 'auto_reply' } })
      const human = await queueOutboundEmail({ prisma, config, transport: sending }, {
        ...seed, sendKey: randomUUID(), to: ['recipient@example.test'], subject: 'Human send', text: 'Reviewed by me.',
      })
      assert.equal((await dispatchQueuedEmail({ prisma, config, transport: sending }, human.id)).status, 'sent')
      const unreviewed = await queueOutboundEmail({ prisma, config, transport: sending }, {
        ...seed, conversationId: human.conversationId, sendKey: randomUUID(), runId: randomUUID(),
        to: ['recipient@example.test'], subject: 'Agent reply', text: 'Not reviewed.',
        ...(scope === 'legacy' ? {} : { sendContext: { frozenEmailSend: {
          scope, version: 1, requireAdmission: false, mailboxId: seed.mailboxId,
          conversationId: human.conversationId, principalUserId: mailbox.createdByUserId!,
          sourceMessageId: null, sources: [],
        } } }),
      })
      assert.equal((await dispatchQueuedEmail({ prisma, config, transport: sending }, unreviewed.id)).status,
        'already_claimed')
      assert.equal(sends, 1, 'only the direct human send reached SES')
      assert.equal((await prisma.emailMessage.findUniqueOrThrow({ where: { id: unreviewed.id } })).deliveryState,
        'cancelled')
    } finally { await cleanup(prisma, seed.organizationId); await prisma.$disconnect() }
  })
}

runDatabaseTest('a replayed tool call adopts its queued send instead of minting a second', async () => {
  const prisma = new PrismaClient()
  const seed = await seedMailbox(prisma)
  try {
    const sendKey = `run-${randomUUID()}:call-1`
    const input = {
      mailboxId: seed.mailboxId,
      organizationId: seed.organizationId,
      sendKey,
      subject: 'Hello',
      text: 'first',
      to: ['petra@example.com'],
    }

    const first = await queueOutboundEmail({ config, prisma, transport }, input)
    // The same run replaying the same tool call — a different body, even.
    const replay = await queueOutboundEmail(
      { config, prisma, transport },
      { ...input, text: 'second' },
    )

    assert.equal(replay.id, first.id, 'the replay adopts the queued row')
    assert.equal(
      await prisma.emailMessage.count({
        where: { direction: 'outbound', mailboxId: seed.mailboxId },
      }),
      1,
      'exactly one message reaches the recipient',
    )
  } finally {
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})

runDatabaseTest('two concurrent sends cannot both pass the last slot of the hourly cap', async () => {
  const prisma = new PrismaClient()
  const seed = await seedMailbox(prisma)
  try {
    const send = (n: number) =>
      queueOutboundEmail(
        { config, prisma, transport },
        {
          mailboxId: seed.mailboxId,
          organizationId: seed.organizationId,
          sendKey: `run-${randomUUID()}:call-${n}`,
          subject: `n${n}`,
          text: 'x',
          to: ['petra@example.com'],
        },
      )

    // maxSendsPerHour is 3 here; fill it, then fire two at once.
    await send(1)
    await send(2)
    await send(3)
    const results = await Promise.allSettled([send(4), send(5)])

    assert.equal(
      results.every(
        (r) => r.status === 'rejected' && r.reason instanceof SendRateLimitedError,
      ),
      true,
      'the cap is enforced inside the write, so neither racer slips through',
    )
    assert.equal(
      await prisma.emailMessage.count({
        where: { direction: 'outbound', mailboxId: seed.mailboxId },
      }),
      3,
    )
  } finally {
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a suppressed recipient is refused by the write itself', async () => {
  const prisma = new PrismaClient()
  const seed = await seedMailbox(prisma)
  const address = `gone-${randomUUID().slice(0, 8)}@example.com`
  try {
    await prisma.operationReceipt.create({
      data: { scopeKind: 'email_suppression', scopeId: 'global', operationKey: address, expiresAt: new Date(), status: 'permanent_bounce' },
    })

    // Deliberately calling the write directly, with no gate in front of it:
    // the refusal has to live here, not only in the caller.
    await assert.rejects(
      queueOutboundEmail(
        { config, prisma, transport },
        {
          mailboxId: seed.mailboxId,
          organizationId: seed.organizationId,
          sendKey: `run-${randomUUID()}:call-1`,
          subject: 'Hi',
          text: 'x',
          to: [address],
        },
      ),
      (error: unknown) => error instanceof SuppressedRecipientError,
    )
    assert.equal(
      await prisma.emailMessage.count({ where: { mailboxId: seed.mailboxId } }),
      0,
      'a refused send leaves no queued row behind',
    )
  } finally {
    await prisma.operationReceipt.deleteMany({ where: { scopeKind: 'email_suppression', scopeId: 'global', operationKey: address } })
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a send whose worker died mid-claim resolves to delivery_unknown', async () => {
  const prisma = new PrismaClient()
  const seed = await seedMailbox(prisma)
  try {
    const queued = await queueOutboundEmail(
      { config, prisma, transport },
      {
        mailboxId: seed.mailboxId,
        organizationId: seed.organizationId,
        sendKey: `run-${randomUUID()}:call-1`,
        subject: 'Hi',
        text: 'x',
        to: ['petra@example.com'],
      },
    )
    // Exactly the state a killed worker leaves: claimed, never answered.
    await prisma.emailMessage.update({
      data: { deliveryState: 'sending', occurredAt: new Date(Date.now() - 60 * 60 * 1000) },
      where: { id: queued.id },
    })

    assert.equal(await sweepStuckSends(prisma), 1)
    const after = await prisma.emailMessage.findUniqueOrThrow({
      select: { deliveryState: true },
      where: { id: queued.id },
    })
    assert.equal(
      after.deliveryState,
      'delivery_unknown',
      'never back to queued — re-dispatching could duplicate a delivered message',
    )
  } finally {
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a send still inside its claim window is left alone', async () => {
  const prisma = new PrismaClient()
  const seed = await seedMailbox(prisma)
  try {
    const queued = await queueOutboundEmail(
      { config, prisma, transport },
      {
        mailboxId: seed.mailboxId,
        organizationId: seed.organizationId,
        sendKey: `run-${randomUUID()}:call-1`,
        subject: 'Hi',
        text: 'x',
        to: ['petra@example.com'],
      },
    )
    await prisma.emailMessage.update({
      data: { deliveryState: 'sending' },
      where: { id: queued.id },
    })

    assert.equal(await sweepStuckSends(prisma), 0, 'a live dispatch keeps its claim')
  } finally {
    await cleanup(prisma, seed.organizationId)
    await prisma.$disconnect()
  }
})

runDatabaseTest('frozen replies keep their original RFC source when newer mail arrives', async () => {
  const prisma = new PrismaClient()
  const seed = await seedMailbox(prisma)
  try {
    const first = await queueOutboundEmail({ config, prisma, transport }, { ...seed,
      sendKey: randomUUID(), to: ['petra@example.com'], text: 'Hello', subject: 'Original topic' })
    const mailbox = await prisma.agentMailbox.findUniqueOrThrow({ where: { id: seed.mailboxId } })
    const inbound = await prisma.emailMessage.create({ data: {
      organizationId: seed.organizationId, mailboxId: seed.mailboxId, conversationId: first.conversationId,
      direction: 'inbound', folder: 'inbox', fromAddress: 'petra@example.com', textBody: 'Original source',
      snippet: 'Original source', subject: 'Original topic', rfcMessageId: 'original@example.com',
      referencesIds: ['ancestor@example.com'],
      occurredAt: new Date(Date.now() - 10_000),
    } })
    for (const folder of ['inbox', 'spam']) await prisma.emailMessage.create({ data: {
      organizationId: seed.organizationId, mailboxId: seed.mailboxId, conversationId: first.conversationId,
      direction: 'inbound', folder, fromAddress: 'other@example.com', textBody: 'Newer source',
      snippet: 'Newer source', subject: 'Newer topic', rfcMessageId: `${folder}@example.com`, occurredAt: new Date(),
    } })
    const input = { ...seed, conversationId: first.conversationId, sendKey: randomUUID(),
      to: ['petra@example.com'], text: 'Reply', sendContext: { frozenEmailSend: {
        scope: 'agent_send', requireAdmission: false, version: 1, mailboxId: seed.mailboxId,
        conversationId: first.conversationId, principalUserId: mailbox.createdByUserId!,
        sourceMessageId: inbound.id, sources: [],
      } } }
    const queued = await queueOutboundEmail({ config, prisma, transport }, input)
    const sent = await prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
    assert.equal(sent.inReplyTo, inbound.rfcMessageId)
    assert.deepEqual(sent.referencesIds, ['ancestor@example.com', inbound.rfcMessageId])
    await prisma.emailMessage.update({ where: { id: inbound.id }, data: { folder: 'spam' } })
    await assert.rejects(queueOutboundEmail({ config, prisma, transport },
      { ...input, sendKey: randomUUID() }), /Frozen email reply source is unavailable/)
  } finally { await cleanup(prisma, seed.organizationId); await prisma.$disconnect() }
})
