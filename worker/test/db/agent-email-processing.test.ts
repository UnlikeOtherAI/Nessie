import assert from 'node:assert/strict'
import { Prisma, PrismaClient, type Attachment } from '@prisma/client'
import { agentMailSourceHash, canReadAgentMailbox, searchAgentMailboxes } from '@nessie/runtime'
import { canAccessEmailAttachment } from '@nessie/dashboard'
import { admitAttachmentRead, type AttachmentReadContext } from '../../src/run/pa-tools/attachment-read-access.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { authorizeEmailSourceReceipt } from '../../src/run/execute/email-source-receipt.js'
import { buildInboundEmailActorContext } from '../../src/control/agent-email/actor.js'
import { resolveExternalConversationTarget } from '../../src/run/external-conversation-target.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { processInboundReceipt } from '../../src/control/agent-email/inbound.js'
import { sweepEmailProcessing } from '../../src/control/agent-email/processing.js'
import { drainPendingThreadMessages } from '../../src/run/thread-serialization.js'
import { sweepSpamRetention } from '../../src/control/agent-email/spam-retention.js'
import { applyMailboxMessageAction } from '../../../api/src/services/agent-mail-folders.js'
import { runDatabaseTest, assertGlobalQueuesQuiet } from './support.js'
import { answer, barrier, cleanupProcessingSeed, jev, processingDeps, receipt,
  seedProcessingMailbox } from './agent-email-processing-fixture.js'

/** One admitted mailbox through the shared search, as the mailbox page and `email_search` ask it. */
const searchMailbox = (prisma: PrismaClient, input: { mailboxId: string; query: string;
  viewer: { organizationId: string; teamId: string; userId: string }
  embeddingModel?: string; queryEmbedding?: number[] }) => searchAgentMailboxes(prisma, {
  viewer: input.viewer, query: input.query, limit: 30,
  reach: { readableMailboxIds: async () => await canReadAgentMailbox(prisma, { ...input.viewer,
    mailboxId: input.mailboxId }) ? [input.mailboxId] : [] },
  embedQuery: async () => input.queryEmbedding ?? null, embeddingModel: input.embeddingModel ?? null,
})

runDatabaseTest('Spam skips provider costs; restore allows this sender and screens before indexing', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    let embeds = 0, decisions = 0, screens = 0
    const deps = processingDeps(prisma, seed)
    deps.modelClient.embedMany = async () => { embeds++; return [Array(EMBEDDING_DIMENSIONS).fill(0.1) as number[]] }
    deps.decisionClient = jev(() => { decisions++; return answer('ignore') }, 'safe', () => { screens++ })
    const spam = receipt(seed)
    spam.verdicts.spam = 'FAIL'
    await processInboundReceipt(deps, spam)
    const message = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    assert.equal(message.folder, 'spam')
    assert.equal(message.spamReason, 'provider_spam')
    assert.equal(await prisma.emailMessageProcessing.count({ where: { messageId: message.id } }), 0)
    await sweepEmailProcessing(deps)
    assert.equal(embeds, 0)
    assert.equal(decisions + screens, 0)
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: message.id, action: 'restore' })
    assert.equal((await prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })).folder, 'screening',
      'nothing screened restored Spam on the way in')
    await sweepEmailProcessing(deps)
    assert.equal(screens, 1)
    assert.equal(embeds, 1)
    assert.equal(decisions, 1, 'restored mail is offered to the agent under its instructions; sending still needs Send')
    assert.equal(await prisma.operationReceipt.count({
      where: { scopeKind: 'email_sender_rule', scopeId: seed.mailbox.id, operationKey: seed.sender, status: 'trusted' } }), 1)
    const stored = await prisma.emailMessage.findUniqueOrThrow({ where: { id: message.id } })
    assert.equal(stored.textBody, message.textBody)
    assert.equal(stored.spamExpiresAt, null)
    const future = receipt(seed)
    future.verdicts.spam = 'FAIL'
    await processInboundReceipt(deps, future)
    await sweepEmailProcessing(deps)
    const admitted = await prisma.emailMessage.findFirstOrThrow({
      where: { receiptId: `${future.sesMessageId}:${seed.mailbox.id}` } })
    assert.equal(admitted.folder, 'inbox')
    const forged = receipt(seed)
    forged.verdicts.spam = 'FAIL'; forged.verdicts.dmarc = 'FAIL'
    await processInboundReceipt(deps, forged)
    const rejected = await prisma.emailMessage.findFirstOrThrow({
      where: { receiptId: `${forged.sesMessageId}:${seed.mailbox.id}` } })
    assert.equal(rejected.folder, 'spam')
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: admitted.id, action: 'spam' })
    assert.equal(await prisma.operationReceipt.count({
      where: { scopeKind: 'email_sender_rule', scopeId: seed.mailbox.id, status: 'trusted' } }), 0)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('a vector already in flight cannot resurrect a message moved to Spam', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  const held = barrier()
  try {
    const deps = processingDeps(prisma, seed)
    deps.modelClient.embedMany = async () => { held.enter(); await held.released
      return [Array(EMBEDDING_DIMENSIONS).fill(0.1) as number[]] }
    await processInboundReceipt(deps, receipt(seed))
    const message = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    const indexing = sweepEmailProcessing(deps, 1)
    await held.arrived
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: message.id, action: 'spam' })
    held.release()
    await indexing
    assert.equal(await prisma.emailMessageProcessing.count({ where: { messageId: message.id } }), 0)
    assert.equal(await prisma.run.count({ where: { agentId: seed.agent.id } }), 0)
  } finally { held.release(); await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('Jev receives instructions and multilingual mail; no-reply indexes without a main run', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    let judged = 0
    let screened = 0
    deps.decisionClient = jev((input) => {
      judged++
      assert.equal(input.state.authorizedInstructions, seed.agent.systemPrompt)
      assert.match(JSON.stringify(input.state.incomingUntrustedEmail), /Prosím|m8/)
      assert.deepEqual(input.state.mailbox, { receiving: true, canWriteEmailsForReview: true })
      return answer('ignore')
    }, 'safe', (input) => {
      screened++
      assert.match(JSON.stringify(input.state.incomingUntrustedEmail), /Prosím|m8/)
    })
    await processInboundReceipt(deps, receipt(seed))
    await sweepEmailProcessing(deps)
    const source = await prisma.emailMessage.findFirstOrThrow({
      where: { mailboxId: seed.mailbox.id }, include: { processing: true },
    })
    assert.equal(source.processing?.indexState, 'indexed')
    assert.equal(source.processing?.admissionState, 'declined')
    assert.equal(judged, 1)
    assert.equal(screened, 1)
    assert.equal(source.folder, 'inbox')
    assert.equal(source.processing?.screenState, 'safe')
    assert.equal(await prisma.run.count({ where: { agentId: seed.agent.id } }), 0)
    await sweepEmailProcessing(deps)
    assert.equal(judged, 1, 'completed decisions are durable')
    assert.equal(screened, 1)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

for (const executionMode of ['inference', 'external_mcp'] as const) {
  runDatabaseTest(`a positive ${executionMode} receipt wakes once; a mailbox not receiving spends no Jev calls`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const seed = await seedProcessingMailbox(prisma, executionMode === 'external_mcp')
    try {
      const deps = processingDeps(prisma, seed)
      let judged = 0
      deps.decisionClient = jev(() => { judged++; return answer('act') })
      const incoming = receipt(seed)
      await processInboundReceipt(deps, incoming)
      if (executionMode === 'external_mcp') {
        await prisma.emailMessageProcessing.updateMany({ where: { message: { mailboxId: seed.mailbox.id } },
          data: { admissionState: 'unavailable' } })
      }
      await sweepEmailProcessing(deps)
      if (executionMode === 'external_mcp') {
        // The first sweep screens it into the Inbox; recovery re-offers the bridge-unavailable admission next.
        await sweepEmailProcessing(deps)
        const run = await prisma.run.findFirstOrThrow({ where: { agentId: seed.agent.id } })
        const actorContext = buildInboundEmailActorContext({ agentId: seed.agent.id, channelId: seed.channel.id,
          organizationId: seed.org.id, teamId: seed.team.id, principalUserId: seed.user.id,
          authorizerUserId: seed.user.id, threadId: run.threadId })
        const target = await resolveExternalConversationTarget({ prisma } as ExecutionDependencies,
          { actorContext } as RunExecuteJobPayload, { channel: seed.channel, run } as unknown as RunContext,
          { resolve: async () => null })
        assert.equal(target?.kind, 'ready', target?.kind === 'needs_setup' ? target.summary : undefined)
        if (target?.kind === 'ready') assert.equal(target.target.instanceId, seed.externalInstance?.id)
        assert.equal(run.principalUserId, seed.user.id)
      }
      const run = await prisma.run.findFirstOrThrow({ where: { agentId: seed.agent.id },
        include: { trigger: true, triggerDelivery: true } })
      assert.equal(run.trigger?.admittedMailboxId, seed.mailbox.id)
      assert.equal(run.triggerDelivery?.triggerId, run.triggerId)
      assert.equal(run.triggerDelivery?.status, 'delivered')
      const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
      assert.equal(run.triggerDelivery?.dedupeKey, source.id)
      assert.deepEqual(run.triggerDelivery?.payload, { messageId: source.id })
      await processInboundReceipt(deps, incoming)
      await sweepEmailProcessing(deps)
      assert.equal(await prisma.run.count({ where: { agentId: seed.agent.id } }), 1)
      assert.equal(judged, 1)
      await prisma.agentMailbox.update({ where: { id: seed.mailbox.id }, data: { enabled: false, canSend: false } })
      assert.deepEqual(await processInboundReceipt(deps, receipt(seed)), [{ status: 'no_mailbox' }])
      await sweepEmailProcessing(deps)
      assert.equal(judged, 1)
    } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
  })
}

runDatabaseTest('busy agent email keeps its delivery through drain and disable discards a later wake', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const receive = async (replyTo?: string) => {
      const deps = processingDeps(prisma, seed, 'Please review this proposal.', replyTo)
      deps.decisionClient = jev(() => answer('act'))
      await processInboundReceipt(deps, receipt(seed))
      await sweepEmailProcessing(deps)
    }
    await receive()
    const first = await prisma.run.findFirstOrThrow({ where: { agentId: seed.agent.id } })
    const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    const key = { agentId: seed.agent.id, threadId: first.threadId,
      principalUserId: first.principalUserId ?? undefined }
    await receive(source.rfcMessageId)
    const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: key })
    assert.equal(pending.triggerId, first.triggerId)
    assert.ok(pending.triggerDeliveryId)
    await prisma.run.update({ where: { id: first.id }, data: { status: 'completed' } })
    const drained = await drainPendingThreadMessages(prisma, key)
    assert.ok(drained)
    const followup = await prisma.run.findUniqueOrThrow({ where: { id: drained }, include: { triggerDelivery: true } })
    assert.equal(followup.triggerDeliveryId, pending.triggerDeliveryId)
    assert.equal(followup.triggerDelivery?.status, 'delivered')
    await receive(source.rfcMessageId)
    const later = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: key })
    assert.ok(later.triggerDeliveryId)
    await prisma.agentMailbox.update({ where: { id: seed.mailbox.id }, data: { enabled: false, canSend: false } })
    assert.equal(await prisma.runThreadPendingMessage.count({ where: key }), 0)
    const skipped = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: later.triggerDeliveryId } })
    assert.equal(skipped.status, 'skipped')
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('Spam cleanup preserves young mail and shared staging; a committed restore wins', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    const incoming = receipt(seed)
    incoming.verdicts.spam = 'FAIL'
    await processInboundReceipt(deps, incoming)
    const expired = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    await prisma.emailMessage.update({ where: { id: expired.id },
      data: { spamExpiresAt: new Date(Date.now() - 1_000) } })
    const other = receipt(seed)
    other.s3ObjectKey = incoming.s3ObjectKey
    await processInboundReceipt(deps, other)
    let deletedRaw = 0, purgedFiles = 0
    deps.transport.deleteInboundObject = async () => { deletedRaw++ }
    deps.files.purgeEmailMessageFiles = async () => { purgedFiles++ }
    await sweepSpamRetention(deps)
    assert.equal(await prisma.emailMessage.count({ where: { id: expired.id } }), 0)
    assert.equal(deletedRaw, 0, 'another live receipt copy still owns the shared raw source')
    assert.equal(purgedFiles, 1)
    const restoredReceipt = receipt(seed); restoredReceipt.verdicts.spam = 'FAIL'
    await processInboundReceipt(deps, restoredReceipt)
    const restored = await prisma.emailMessage.findFirstOrThrow({
      where: { receiptId: `${restoredReceipt.sesMessageId}:${seed.mailbox.id}` } })
    await prisma.emailMessage.update({ where: { id: restored.id },
      data: { spamExpiresAt: new Date(Date.now() - 1_000) } })
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: restored.id, action: 'restore' })
    await sweepSpamRetention(deps)
    assert.equal(await prisma.emailMessage.count({ where: { id: restored.id, folder: 'screening', deletedAt: null } }), 1)
    assert.equal(purgedFiles, 1)
    const recentReceipt = receipt(seed); recentReceipt.verdicts.spam = 'FAIL'; recentReceipt.verdicts.dmarc = 'FAIL'
    await processInboundReceipt(deps, recentReceipt)
    await sweepSpamRetention(deps)
    assert.equal(await prisma.emailMessage.count({
      where: { receiptId: `${recentReceipt.sesMessageId}:${seed.mailbox.id}` } }), 1)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('worker death and exhausted retries retain failed state until mailbox consent renewal', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    deps.decisionClient = jev(() => { throw new Error('Jev outage') })
    deps.modelClient.embedMany = async () => { throw new Error('provider outage') }
    await processInboundReceipt(deps, receipt(seed))
    const message = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    await sweepEmailProcessing(deps)
    let state = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: message.id } })
    assert.equal(state.indexState, 'pending')
    assert.equal(state.admissionState, 'pending')
    assert.ok(state.nextAttemptAt.getTime() > Date.now())
    await prisma.emailMessageProcessing.update({ where: { messageId: message.id }, data: {
      indexAttempts: 5, admissionAttempts: 5, leaseToken: null, leaseUntil: null,
    } })
    await sweepEmailProcessing(deps)
    state = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: message.id } })
    assert.equal(state.indexState, 'failed')
    assert.equal(state.admissionState, 'failed')
    await prisma.agentMailbox.update({ where: { id: seed.mailbox.id }, data: {
      inferenceOrigin: { consentId: 'renewed', userId: seed.user.id },
    } })
    await sweepEmailProcessing(deps)
    state = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: message.id } })
    assert.equal(state.indexAttempts, 1)
    assert.equal(state.admissionAttempts, 1)
    assert.equal(await prisma.run.count({ where: { agentId: seed.agent.id } }), 0)
    const vectors = await prisma.$queryRaw<{ vector: string | null }[]>(Prisma.sql`
      SELECT embedding::text AS vector FROM email_message_processing WHERE message_id = ${message.id}::uuid
    `)
    assert.equal(vectors[0].vector, null)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('turning receiving off or renewing consent while Jev is in flight cannot publish a wake', async () => {
  for (const transition of ['revoke', 'renew'] as const) {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const seed = await seedProcessingMailbox(prisma)
    const held = barrier()
    try {
      const deps = processingDeps(prisma, seed)
      deps.decisionClient = jev(async () => { held.enter(); await held.released; return answer('act') })
      await processInboundReceipt(deps, receipt(seed))
      const deciding = sweepEmailProcessing(deps, 1)
      await held.arrived
      await prisma.agentMailbox.update({ where: { id: seed.mailbox.id }, data: transition === 'revoke'
        ? { enabled: false, canSend: false } : { inferenceOrigin: { userId: seed.user.id, consentId: 'renewed-during-request' } } })
      held.release()
      await deciding
      assert.equal(await prisma.run.count({ where: { agentId: seed.agent.id } }), 0)
      const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id },
        include: { processing: true } })
      assert.equal(source.processing?.admissionState, 'pending')
    } finally { held.release(); await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
  }
})

runDatabaseTest('two replicas claim different messages while both embedding requests are held', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  const held = barrier()
  try {
    const deps = processingDeps(prisma, seed)
    let calls = 0
    deps.modelClient.embedMany = async (texts) => {
      if (++calls === 2) held.enter()
      await held.released
      return texts.map(() => Array(EMBEDDING_DIMENSIONS).fill(0.1) as number[])
    }
    await processInboundReceipt(deps, receipt(seed))
    await processInboundReceipt(deps, receipt(seed))
    const first = sweepEmailProcessing(deps, 1)
    const second = sweepEmailProcessing(deps, 1)
    await held.arrived
    assert.equal(calls, 2, 'both replicas reached the provider before either completed')
    held.release()
    await Promise.all([first, second])
    const rows = await prisma.emailMessageProcessing.findMany({ where: { message: { mailboxId: seed.mailbox.id } } })
    assert.equal(rows.length, 2)
    assert.ok(rows.every((row) => row.indexState === 'indexed' && row.admissionState === 'declined'))
  } finally { held.release(); await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('provider recovery automatically resumes an exhausted cycle without renewed consent', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    const goodEmbed = deps.modelClient.embedMany
    deps.modelClient.embedMany = async () => { throw new Error('provider outage') }
    await processInboundReceipt(deps, receipt(seed))
    await sweepEmailProcessing(deps, 1)
    const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    await prisma.emailMessageProcessing.update({ where: { messageId: source.id }, data: {
      indexState: 'failed', indexAttempts: 5, nextAttemptAt: new Date(Date.now() - 1_000),
    } })
    deps.modelClient.embedMany = goodEmbed
    await sweepEmailProcessing(deps, 1)
    const state = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: source.id } })
    assert.equal(state.indexState, 'indexed')
    assert.equal(state.indexAttempts, 0)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('semantic mail retrieval keeps identical vectors inside the live selected mailbox', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const first = await seedProcessingMailbox(prisma)
  const second = await seedProcessingMailbox(prisma)
  try {
    for (const seed of [first, second]) {
      const deps = processingDeps(prisma, seed)
      await processInboundReceipt(deps, receipt(seed))
      await sweepEmailProcessing(deps)
    }
    const viewer = { organizationId: first.org.id, teamId: first.team.id, userId: first.user.id }
    const result = await searchMailbox(prisma, { mailboxId: first.mailbox.id, viewer,
      query: 'a semantic paraphrase not present in the original', embeddingModel: 'test-mail-embedding',
      queryEmbedding: Array(EMBEDDING_DIMENSIONS).fill(0.1) as number[] })
    assert.equal(result.length, 1)
    const source = await prisma.emailMessage.findUniqueOrThrow({ where: { id: result[0]!.card.ref.id } })
    assert.equal(source.mailboxId, first.mailbox.id)
    assert.deepEqual(await searchMailbox(prisma, { mailboxId: second.mailbox.id, viewer,
      query: 'proposal', embeddingModel: 'test-mail-embedding',
      queryEmbedding: Array(EMBEDDING_DIMENSIONS).fill(0.1) as number[] }), [])
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId: first.team.id, userId: first.user.id } } })
    assert.deepEqual(await searchMailbox(prisma, { mailboxId: first.mailbox.id, viewer,
      query: 'proposal' }), [])
  } finally {
    await cleanupProcessingSeed(prisma, first); await cleanupProcessingSeed(prisma, second); await prisma.$disconnect()
  }
})

runDatabaseTest('Spam and revocation close retained mail at the provider boundary', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    await processInboundReceipt(deps, receipt(seed))
    await sweepEmailProcessing(deps)
    const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    const retained = { kind: 'email_message' as const, id: source.id, version: String(source.processingVersion),
      hash: agentMailSourceHash(source.subject, source.textBody) }
    const actorContext = buildInboundEmailActorContext({ agentId: seed.agent.id, channelId: seed.channel.id,
      organizationId: seed.org.id, teamId: seed.team.id, authorizerUserId: seed.user.id,
      threadId: (await prisma.emailConversation.findUniqueOrThrow({ where: { id: source.conversationId } })).threadId })
    const context = { channel: { organizationId: seed.org.id,
      owningTeamId: seed.team.id, teamId: seed.team.id } } as RunContext
    const payload = { actorContext } as RunExecuteJobPayload
    await authorizeEmailSourceReceipt(prisma, payload, context, retained)
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: source.id, action: 'spam' })
    await assert.rejects(authorizeEmailSourceReceipt(prisma, payload, context, retained), /email source was revoked/)
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: source.id, action: 'restore' })
    await assert.rejects(authorizeEmailSourceReceipt(prisma, payload, context, retained), /email source was revoked/)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('manual restoration trusts an address while future spoofing and malware still enter Spam', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    const uncertain = receipt(seed); uncertain.verdicts.dmarc = 'FAIL'
    await processInboundReceipt(deps, uncertain)
    const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: source.id, action: 'restore' })
    assert.equal(await prisma.operationReceipt.count({
      where: { scopeKind: 'email_sender_rule', scopeId: seed.mailbox.id, operationKey: source.fromAddress, status: 'trusted' } }), 1)
    for (const type of ['authenticated', 'spoofed', 'malware'] as const) {
      const next = receipt(seed); next.verdicts.spam = 'FAIL'
      if (type === 'spoofed') next.verdicts.dmarc = 'FAIL'
      if (type === 'malware') next.verdicts.virus = 'FAIL'
      await processInboundReceipt(deps, next)
      await sweepEmailProcessing(deps)
      const stored = await prisma.emailMessage.findFirstOrThrow({
        where: { receiptId: `${next.sesMessageId}:${seed.mailbox.id}` } })
      assert.equal(stored.folder, type === 'authenticated' ? 'inbox' : 'spam')
    }
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('large mail resumes bounded embedding batches and its last text remains searchable', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const seed = await seedProcessingMailbox(prisma)
  try {
    const body = `${'A complete useful paragraph about the proposal. '.repeat(4_000)}endmarkerzebra`
    const deps = processingDeps(prisma, seed, body)
    const batches: number[] = []
    deps.modelClient.embedMany = async (inputs) => {
      batches.push(inputs.length)
      return inputs.map(() => Array(EMBEDDING_DIMENSIONS).fill(0.1) as number[])
    }
    await processInboundReceipt(deps, receipt(seed))
    const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    await sweepEmailProcessing(deps, 1)
    const partial = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: source.id } })
    assert.equal(partial.indexState, 'pending')
    assert.equal(partial.indexCursor, 8)
    await sweepEmailProcessing(deps, 20)
    const completed = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: source.id } })
    assert.equal(completed.indexState, 'indexed')
    assert.ok(completed.indexCursor > 8)
    assert.ok(batches.every((size) => size <= 8))
    const matches = await searchMailbox(prisma, { mailboxId: seed.mailbox.id,
      viewer: { organizationId: seed.org.id, teamId: seed.team.id, userId: seed.user.id }, query: 'endmarkerzebra' })
    assert.equal(matches[0]?.card.ref.id, source.id)
    assert.match(matches[0]?.passage?.text ?? '', /endmarkerzebra/)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('mail attachment reads stamp exact sources and refuse Spam or retention tombstones', async () => {
  const prisma = new PrismaClient()
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    await processInboundReceipt(deps, receipt(seed))
    const unscreened = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    assert.equal(unscreened.folder, 'screening')
    await sweepEmailProcessing(deps)
    const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    const sink = createConsumedSourceSink()
    const context = { prisma, consumedSources: sink,
      channel: { id: seed.channel.id, organizationId: seed.org.id, owningTeamId: seed.team.id },
      actorContext: buildInboundEmailActorContext({ agentId: seed.agent.id, channelId: seed.channel.id,
        organizationId: seed.org.id, teamId: seed.team.id, authorizerUserId: seed.user.id,
        threadId: (await prisma.emailConversation.findUniqueOrThrow({
          where: { id: source.conversationId } })).threadId }),
    } as unknown as AttachmentReadContext
    const attachment = { id: source.id, emailMessageId: source.id,
      organizationId: seed.org.id } as Attachment
    const viewer = { emailMessageId: source.id, organizationId: seed.org.id,
      teamId: seed.team.id, userId: seed.user.id }
    await admitAttachmentRead(context, attachment)
    assert.ok(sink.admittedVersions?.().some((row) => row.kind === 'email_message' && row.id === source.id))
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: source.id, action: 'spam' })
    assert.equal(await canAccessEmailAttachment(prisma, viewer), true, 'the entitled human may inspect Spam')
    await assert.rejects(admitAttachmentRead(context, attachment), /Attachment not found/)
    await prisma.emailMessage.update({ where: { id: source.id }, data: { deletedAt: new Date() } })
    assert.equal(await canAccessEmailAttachment(prisma, viewer), false)
    await assert.rejects(admitAttachmentRead(context, attachment), /Attachment not found/)
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})

runDatabaseTest('restoring an oversized Spam placeholder screens its sender and makes no model calls', async () => {
  const prisma = new PrismaClient()
  const seed = await seedProcessingMailbox(prisma)
  try {
    const deps = processingDeps(prisma, seed)
    deps.transport.headInboundObject = async () => ({ contentLength: deps.config.maxInboundBytes + 1 })
    deps.modelClient.embedMany = async () => { throw new Error('placeholder must not embed') }
    deps.decisionClient!.evaluate = async () => { throw new Error('placeholder must not reach Jev') }
    const incoming = receipt(seed); incoming.verdicts.spam = 'FAIL'
    await processInboundReceipt(deps, incoming)
    const source = await prisma.emailMessage.findFirstOrThrow({ where: { mailboxId: seed.mailbox.id } })
    await applyMailboxMessageAction(prisma, { mailboxId: seed.mailbox.id, messageId: source.id, action: 'restore' })
    assert.equal(await sweepEmailProcessing(deps), 1, 'one screen of its sender')
    assert.equal(await sweepEmailProcessing(deps), 0)
    const state = await prisma.emailMessageProcessing.findUniqueOrThrow({ where: { messageId: source.id } })
    assert.equal(state.screenState, 'safe')
    assert.equal(state.indexState, 'skipped')
    assert.equal(state.admissionState, 'skipped')
    assert.equal((await prisma.emailMessage.findUniqueOrThrow({ where: { id: source.id } })).folder, 'inbox')
  } finally { await cleanupProcessingSeed(prisma, seed); await prisma.$disconnect() }
})
