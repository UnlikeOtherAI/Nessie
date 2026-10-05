import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  claimThreadRunOrPend, drainPendingThreadMessages, enqueueRunExecution, inheritedRunFinancialBoundary,
} from '@nessie/db'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { deliverGlobalAgentBrief, writeAgentFinancialBoundary } from '@nessie/team-admin'

import { dispatchNextMailboxMessage } from '../../src/control/mailbox.js'
import { startDelegationRun } from '../../src/run/delegation/dispatch.js'
import { returnDelegationResults } from '../../src/run/delegation/return.js'
import { startAutoContinuation } from '../../src/run/execute/continuation.js'
import { resolveRunFinancialBoundary } from '../../src/run/execute/financial-boundary.js'
import { wakeConversationAgent } from '../../src/run/pa-tools/agent-conversation-delivery.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { actorFor, runFor, seedBoundary, seedSecondAgent, type BoundarySeed } from './financial-boundary-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

/**
 * Every path that starts a run for another run writes the stricter of its
 * parent's effective boundary and its own agent's
 * (docs/standards/financial-boundary.md → "Inheritance"). The parent here is
 * a run of an UNCONFINED agent that was itself started by a drafts-only run
 * (its own column says `drafts_only`), and every child is a run of another
 * unconfined agent — so each assertion holds only because the boundary was
 * carried, never because an agent was confined.
 */

const realtime = { publishSse: async () => undefined, publishWs: async () => undefined } as unknown as
  PgRealtimeTransport

const boundaryOf = async (prisma: PrismaClient, runId: string) =>
  (await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { financialBoundary: true } }))
    .financialBoundary

const effectiveOf = async (prisma: PrismaClient, runId: string, messageIds: string[] = []) => {
  const run = await prisma.run.findUniqueOrThrow({
    where: { id: runId }, select: { agent: { select: { financialBoundary: true, id: true } }, financialBoundary: true },
  })
  return resolveRunFinancialBoundary(prisma, {
    agentBoundary: run.agent.financialBoundary, agentId: run.agent.id, messageIds,
    runBoundary: run.financialBoundary, runId,
  })
}

/** Frees the thread slot a child took, so the next path can start its own run there. */
const finish = (prisma: PrismaClient, runId: string) =>
  prisma.run.update({ where: { id: runId }, data: { finishedAt: new Date(), status: 'completed' } })

runDatabaseTest('a run\'s effective boundary is the stricter of its own column and its agent\'s', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const confined = await seedBoundary(prisma, t, { draftsOnly: true })
  // A run written by a replica from before the column: null resolves to its agent's.
  assert.equal(await effectiveOf(prisma, (await runFor(prisma, confined)).id), 'drafts_only')

  const free = await seedBoundary(prisma, t, { draftsOnly: false })
  assert.equal(await effectiveOf(prisma, (await runFor(prisma, free)).id), 'none')
  assert.equal(await effectiveOf(prisma, (await runFor(prisma, free, { financialBoundary: 'drafts_only' })).id),
    'drafts_only', 'a run a drafts-only parent started')
  // A run written `none` before its agent was confined cannot lift the agent's.
  const early = await runFor(prisma, free, { financialBoundary: 'none' })
  await writeAgentFinancialBoundary(prisma, { agentId: free.agentId, boundary: 'drafts_only' })
  assert.equal(await effectiveOf(prisma, early.id), 'drafts_only')
})

const parentPayload = (s: BoundarySeed, run: { id: string; messageId: string }) => RunExecuteJobPayloadSchema.parse({
  actorContext: actorFor(s), agentId: s.agentId, interactive: false, messageId: run.messageId, runId: run.id,
  taskId: randomUUID(), threadId: s.threadId,
})

runDatabaseTest('every run another run starts inherits a drafts-only parent', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  await assertGlobalQueuesQuiet(prisma)
  const s = await seedBoundary(prisma, t, { draftsOnly: false, name: 'Coordinator' })
  const target = await seedSecondAgent(prisma, s, { draftsOnly: false, name: 'Payables' })
  const parent = await runFor(prisma, s, { financialBoundary: 'drafts_only' })
  assert.equal(await inheritedRunFinancialBoundary(prisma, { agentId: target.agentId, parentRunId: parent.id }),
    'drafts_only')

  await t.test('a specialist assignment (and an outcome job\'s branches, which take the same start)', async () => {
    const record = await prisma.agentDelegation.create({ data: {
      actorContext: actorFor(s) as unknown as Prisma.InputJsonValue, brief: 'Find last quarter\'s unpaid bills.',
      coordinatorAgentId: s.agentId, correlationKey: `delegation:${parent.id}:${randomUUID()}`, depth: 1,
      kind: 'specialist', organizationId: s.organizationId, parentRunId: parent.id, requestingUserId: s.ownerId,
      returnThreadId: s.threadId, rootRunId: parent.id, status: 'queued', targetAgentId: target.agentId,
    } })
    await prisma.$transaction((tx) => startDelegationRun(tx, record, []))
    const started = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: record.id } })
    assert.ok(started.targetRunId)
    assert.equal(await boundaryOf(prisma, started.targetRunId), 'drafts_only')

    // The coordinator's own continuation, once its assignment settles.
    await finish(prisma, started.targetRunId)
    await prisma.agentDelegation.update({ where: { id: record.id }, data: {
      error: 'Stopped for the test.', finishedAt: new Date(), status: 'failed',
    } })
    await finish(prisma, parent.id)
    await returnDelegationResults(prisma, await prisma.agentDelegation.findUniqueOrThrow({ where: { id: record.id } }))
    const returned = await prisma.run.findFirstOrThrow({
      where: { continuationOfRunId: parent.id, delegationRootRunId: parent.id },
    })
    assert.equal(returned.financialBoundary, 'drafts_only')
    await finish(prisma, returned.id)
  })

  await t.test('the worker\'s automatic continuation', async () => {
    const checkpoint = await prisma.runCheckpoint.create({ data: {
      agentId: s.agentId, note: 'Carry on with the remaining bills.', organizationId: s.organizationId,
      reason: 'max_iterations', runId: parent.id, threadId: s.threadId,
    } })
    const runId = await startAutoContinuation(prisma, {
      attempt: 1, checkpointId: checkpoint.id, source: parentPayload(s, parent),
      stoppedRun: {
        agentId: s.agentId, channelId: s.homeId, id: parent.id, organizationId: s.organizationId,
        principalUserId: null, replyPlacement: null, threadId: s.threadId,
      },
    })
    assert.ok(runId)
    assert.equal(await boundaryOf(prisma, runId), 'drafts_only')
    await finish(prisma, runId)
  })

  const destination = {
    id: target.homeId, members: [{ userId: s.ownerId }], organizationId: s.organizationId,
    projectId: s.projectId, systemChannelType: null, team: { project: { channelRoot: false } },
    teamId: s.teamId, type: 'private',
  }
  const member = {
    actorContext: actorFor(s), isOrganizationAdmin: true, organizationId: s.organizationId, role: 'owner',
    teamId: s.teamId, userId: s.ownerId,
  }
  const wakeContext = {
    actorContext: actorFor(s), run: { id: parent.id }, toolCallId: `call-${randomUUID()}`,
  } as unknown as BuiltinToolRuntimeContext
  const say = (content: string) => prisma.message.create({
    data: { agentId: s.agentId, content, role: 'assistant', threadId: target.threadId },
  })

  await t.test('a conversation an agent starts or sends into, claimed and pended', async () => {
    const opener = await say('Could you check these three bills?')
    assert.equal(await prisma.$transaction((tx) => wakeConversationAgent(tx, wakeContext, {
      agentId: target.agentId, destination, member, message: opener.content, messageId: opener.id,
      threadId: target.threadId,
    })), 'claimed')
    const woken = await prisma.run.findFirstOrThrow({ where: { agentId: target.agentId, triggerMessageId: opener.id } })
    assert.equal(woken.financialBoundary, 'drafts_only')

    // The target is busy now: the next message pends, and the drain carries it.
    const followUp = await say('And the fourth one.')
    assert.equal(await prisma.$transaction((tx) => wakeConversationAgent(tx,
      { ...wakeContext, toolCallId: `call-${randomUUID()}` } as BuiltinToolRuntimeContext, {
        agentId: target.agentId, destination, member, message: followUp.content, messageId: followUp.id,
        threadId: target.threadId,
      })), 'pended')
    const pending = await prisma.runThreadPendingMessage.findFirstOrThrow({ where: { messageId: followUp.id } })
    assert.equal(pending.financialBoundary, 'drafts_only')
    await finish(prisma, woken.id)
    const drained = await drainPendingThreadMessages(prisma, { agentId: target.agentId, threadId: target.threadId })
    assert.ok(drained)
    assert.equal(await boundaryOf(prisma, drained), 'drafts_only')
    await finish(prisma, drained)
  })

  await t.test('a hand-off brief', async () => {
    const brief = await prisma.$transaction(async (tx) => deliverGlobalAgentBrief(
      tx, { claimThreadRunOrPend, enqueueRunExecution }, {
        agentId: target.agentId, content: 'Take over the supplier reconciliation.', destinationChannelId: target.homeId,
        financialBoundary: await inheritedRunFinancialBoundary(tx, { agentId: target.agentId, parentRunId: parent.id }),
        idempotencyKey: `handoff:${parent.id}:${randomUUID()}`, metadata: {}, organizationId: s.organizationId,
        requesterActorContext: actorFor(s), threadId: target.threadId,
      }))
    assert.equal(brief.started, true)
    const run = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: brief.briefMessageId } })
    assert.equal(run.financialBoundary, 'drafts_only')
    await finish(prisma, run.id)
  })

  await t.test('a peer delegation\'s mail, delivered and pended', async () => {
    const mail = (body: string) => prisma.agentMailboxMessage.create({ data: {
      actorId: s.ownerId, actorType: 'user', body, channelId: target.homeId, correlationId: `peer:${randomUUID()}`,
      financialBoundary: 'drafts_only', fromAgentId: s.agentId, organizationId: s.organizationId,
      peerDelegationDepth: 1, threadId: target.threadId, toAgentId: target.agentId,
      visibleAt: new Date(Date.now() - 60_000),
    } })
    await mail('Review the payables register.')
    assert.equal(await dispatchNextMailboxMessage(prisma, realtime), true)
    const delivered = await prisma.run.findFirstOrThrow({
      where: { agentId: target.agentId, status: 'pending' }, orderBy: { createdAt: 'desc' },
    })
    assert.equal(delivered.financialBoundary, 'drafts_only')

    await mail('And reconcile the bank feed.')
    assert.equal(await dispatchNextMailboxMessage(prisma, realtime), true)
    const pended = await prisma.runThreadPendingMessage.findFirstOrThrow({
      where: { agentId: target.agentId, mailboxMessageId: { not: null } },
    })
    assert.equal(pended.financialBoundary, 'drafts_only')
    await finish(prisma, delivered.id)
    const drained = await drainPendingThreadMessages(prisma, { agentId: target.agentId, threadId: target.threadId })
    assert.ok(drained)
    assert.equal(await boundaryOf(prisma, drained), 'drafts_only')
    await finish(prisma, drained)
  })

  await t.test('a run answering a card a drafts-only run posted, whose prepared call it may execute', async () => {
    const cardMessage = await prisma.message.create({
      data: { agentId: s.agentId, content: 'Pay these now?', role: 'assistant', threadId: s.threadId },
    })
    const answer = await prisma.message.create({
      data: { content: 'Yes', role: 'user', threadId: s.threadId, userId: s.ownerId },
    })
    await prisma.agentCard.create({ data: {
      agentId: s.agentId, channelId: s.homeId, messageId: cardMessage.id, organizationId: s.organizationId,
      preparedActions: { pay: { arguments: { method: 'POST', url: 'https://pay.example.test/v1/charges' },
        tool: 'http_fetch' } },
      resolvedActionKey: 'pay', resolvedAt: new Date(), resolvedByUserId: s.ownerId, respondentUserIds: [],
      responseMessageId: answer.id, runId: parent.id,
      spec: { actions: [{ key: 'pay', label: 'Pay', style: 'primary', submits: false }], blocks: [],
        schemaVersion: 1, title: 'Pay these now?' },
      status: 'resolved', threadId: s.threadId,
    } })
    const answering = await prisma.run.create({
      data: { agentId: s.agentId, status: 'pending', threadId: s.threadId, triggerMessageId: answer.id },
    })
    assert.equal(await effectiveOf(prisma, answering.id, [answer.id]), 'drafts_only')
    assert.equal(await boundaryOf(prisma, answering.id), 'drafts_only',
      'written on the row, so what the answering run starts inherits it too')
  })
})
