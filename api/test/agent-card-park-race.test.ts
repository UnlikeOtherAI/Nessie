import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ResumeRollback } from '@nessie/team-admin'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { admitReplyCheckpoint } from '../../worker/src/run/execute/reply-checkpoint-admission.js'
import { loadClaimedNarrativeCheckpoint } from '../../worker/src/run/execute/checkpoint.js'
import { AgentCardSpecSchema, RunExecuteJobPayloadSchema, parseOrganizationId } from '@nessie/schemas'
import { postAgentCard } from '../../worker/src/run/pa-tools/agent-card-post.js'
import { prepareCardSuspend, suspendRunForCard } from '../../worker/src/run/execute/card-suspend.js'
import { createConsumedSourceSink } from '../../worker/src/run/execute/disclosure-basis.js'
import type { ExecutionDependencies, RunContext } from '../../worker/src/run/execute/types.js'
import { reconcileParkedCard, reconcileParkedCards } from '@nessie/worker/parked-card'
import { cancelAgentCardsForRun, settleLapsedAgentCard } from '../src/services/agent-card-sweep.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import {
  appFor, CHOICE_SPEC, cleanupWaitingCard, recordParkedChatAdmission, seedWaitingCard,
} from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const setup = async (t: test.TestContext, legacy = false, audience?: 'another respondent' | 'member joins') => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, { otherPerson: Boolean(audience) })
  if (seed.other) {
    await prisma.channelMember.delete({ where: {
      channelId_userId: { channelId: seed.channel.id, userId: seed.other.id },
    } })
  }
  const thread = await prisma.thread.create({ data: { channelId: seed.channel.id } })
  const trigger = await prisma.message.create({ data: {
    role: 'user', content: 'Classify the receipt', threadId: thread.id, userId: seed.user.id,
  } })
  const run = await prisma.run.create({ data: {
    agentId: seed.agent.id, threadId: thread.id, triggerMessageId: trigger.id, status: 'running',
    authorizationOrigin: seed.actorContext, authorityCapturePending: false,
  } })
  const task = await prisma.task.create({ data: { agentId: seed.agent.id, organizationId: seed.organization.id,
    projectId: seed.channel.projectId!, runId: run.id, title: 'Receipt' } })
  const context = { agent: seed.agent, boundAgentIds: [], channel: seed.channel, task, run,
    consumedSources: createConsumedSourceSink() } as unknown as RunContext
  const deps = {
    prisma, realtimeTransport: { publishWs: async () => {}, publishSse: async () => {} },
  } as unknown as ExecutionDependencies
  const payload = RunExecuteJobPayloadSchema.parse({ actorContext: seed.actorContext, agentId: seed.agent.id,
    threadId: thread.id, channelId: seed.channel.id, runId: run.id, taskId: task.id, messageId: trigger.id,
    interactive: true })
  await recordParkedChatAdmission(
    prisma, run, seed.channel.id, trigger.id, seed.actorContext, legacy ? payload : undefined,
  )
  const app = appFor(prisma, seed, [])
  t.after(async () => {
    await app.close()
    await cleanupWaitingCard(prisma, { ...seed, thread })
    await prisma.$disconnect()
  })
  const posted = await postAgentCard({ ...deps, run, agentId: seed.agent.id,
    channel: { ...seed.channel, organizationId: parseOrganizationId(seed.organization.id) } }, context, {
    card: AgentCardSpecSchema.parse(CHOICE_SPEC), expiresAt: null, wait: !legacy,
    respondentUserIds: audience === 'another respondent' ? [seed.other!.id] : [],
  })
  const cardId = posted.cardId
  const press = (expense = 'ink') => app.inject({ method: 'POST', url: `/api/v1/agents/agent-cards/${cardId}/respond`,
    payload: { actionKey: 'send', values: { expenses: [expense] } } })
  const checkpoint = async (whileWritingNote?: () => Promise<void>) => {
    const inference = { runUtility: async () => {
      await whileWritingNote?.()
      return { outputText: 'Classifying the receipts.', invocations: [] }
    } } as unknown as Parameters<typeof prepareCardSuspend>[2]['inference']
    const plan = await prepareCardSuspend(deps, context, { cardId, goal: 'Classify the receipt', inference,
      invocationSink: [], lastAssistantText: '', messages: [], priorGeneration: 0 })
    return plan.checkpointId
  }
  const park = (checkpointId: string, responseText = '') => suspendRunForCard(deps, payload, context, { cardId, checkpointId,
    responseText, invocations: [] })
  const recover = () => reconcileParkedCard(prisma, cardId)
  const sweep = () => settleLapsedAgentCard({
    buildChannelRealtimeScopes: createRequestHelpers(prisma).buildChannelRealtimeScopes,
    prisma, realtimeHub: { publishWs: async () => {} },
  }, cardId, new Date())
  const assertOnce = async () => {
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })
    assert.equal(card.status, 'resolved')
    assert.equal(card.waitRunId, run.id)
    assert.ok(card.responseMessageId && card.resumedByRunId)
    assert.equal(await prisma.message.count({ where: { rootMessageId: posted.messageId } }), 1)
    assert.equal(await prisma.run.count({ where: { continuationOfRunId: run.id } }), 1)
    assert.deepEqual(card.resumeState, { actorContext: seed.actorContext, interactive: true, messageId: trigger.id })
    const checkpoint = await prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: run.id } })
    assert.equal(checkpoint.consumedByRunId, card.resumedByRunId)
    assert.equal(await prisma.queueJob.count({ where: { runId: card.resumedByRunId, topic: 'run.execute' } }), 1)
    assert.equal(await prisma.runThreadPendingMessage.count({ where: { messageId: card.responseMessageId } }), 0)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status, 'completed')
  }
  const send = (payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `/api/v1/messaging/threads/${thread.id}/messages`, payload })
  return { prisma, seed, posted, press, park, recover, checkpoint, assertOnce, run, sweep, send, app }
}

dbTest('a typed answer during checkpoint generation resumes once and keeps other messages on their own routes', async t => {
  const f = await setup(t)
  const { cardId } = f.posted
  const card = () => f.prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })
  const ordinaryJobs = (id: string) => f.prisma.queueJob.count({ where: { idempotencyKey: 'orchestrate:' + id } })
  const writing = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const note = f.checkpoint(async () => { writing.resolve(); await finish.promise })
  await writing.promise
  let answerId: string
  let checkpointId: string
  try {
    const ticket = await f.prisma.task.create({ data: { title: 'Expense audit', organizationId: f.seed.organization.id,
      teamId: f.seed.team.id } })
    const url = 'https://example.org/expenses'
    const source = await f.prisma.message.create({ data: { threadId: f.run.threadId, agentId: f.seed.agent.id,
      role: 'assistant', content: 'Expense audit', metadata: {
        taskListPresentation: { schemaVersion: 1, taskIds: [ticket.id] },
        webSearch: { schemaVersion: 1, provider: 'fixture', query: 'expenses', page: 1, count: 1, hasMore: false,
          results: [{ title: 'Expenses', position: 1, url }] },
      } } })
    const scoped = [
      { content: 'Unrelated follow-up' },
      { content: 'Explain the ticket', ticketReference: { action: 'explain', messageId: source.id, taskIds: [ticket.id] } },
      { content: 'Explain the result', investigation: { kind: 'search', messageId: source.id, query: 'expenses', page: 1, url } },
    ]
    for (const request of scoped) {
      const response = await f.send({ ...request, rootMessageId: source.id, clientMessageId: randomUUID() })
      assert.equal(response.statusCode, 201, response.body)
      const { message } = response.json().data
      assert.equal(message.rootMessageId, source.id)
      assert.equal(await ordinaryJobs(message.id), 1)
      assert.equal((await card()).status, 'open')
    }
    const request = {
      content: 'Only the printer ink.', clientMessageId: randomUUID(), nativeBrowserClientId: randomUUID(),
    }
    const typed = await f.send(request)
    assert.equal(typed.statusCode, 201, typed.body)
    answerId = typed.json().data.message.id
    const replay = await f.send(request)
    assert.equal(replay.statusCode, 200, replay.body)
    assert.equal(replay.json().data.message.id, answerId)
    assert.equal((await f.press()).statusCode, 409)
    const stored = await card()
    assert.equal(stored.status, 'resolved')
    assert.equal(stored.responseMessageId, answerId)
    assert.equal(stored.resolvedByUserId, f.seed.user.id)
    assert.equal(stored.resolvedActionKey, null)
    assert.equal(stored.resumeState, null)
    assert.equal(stored.resumedByRunId, null)
    assert.equal(await f.prisma.runCheckpoint.count({ where: { runId: f.run.id } }), 0)
    assert.equal(await ordinaryJobs(answerId), 0)
    assert.equal(await f.prisma.runThreadPendingMessage.count({ where: { messageId: answerId } }), 0)
    const next = await f.send({ content: 'One more receipt arrived.' })
    assert.equal(next.statusCode, 201, next.body)
    assert.equal(await ordinaryJobs(next.json().data.message.id), 1)
  } finally {
    finish.resolve()
    checkpointId = await note
  }
  await f.park(checkpointId)
  await Promise.all([f.recover(), f.recover()])
  const stored = await card()
  assert.ok(stored.resumedByRunId)
  assert.equal(stored.responseMessageId, answerId)
  assert.equal(await ordinaryJobs(answerId), 0)
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 1)
  assert.equal(await f.prisma.queueJob.count({ where: { runId: stored.resumedByRunId, topic: 'run.execute' } }), 1)
  const checkpoint = await f.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: f.run.id } })
  assert.equal(checkpoint.consumedByRunId, stored.resumedByRunId)
})

const sendAfterCardRead = async (
  t: test.TestContext, f: Awaited<ReturnType<typeof setup>>, afterRead: () => Promise<void>,
) => {
  const observed = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<void>()
  const db = f.prisma.$extends({ query: { agentCard: { async findFirst({ args, query }) {
    const card = await query(args)
    if (card?.id === f.posted.cardId) { observed.resolve(); await proceed.promise }
    return card
  } } } })
  const app = appFor(db as unknown as PrismaClient, f.seed, [])
  t.after(() => app.close())
  const sending = app.inject({ method: 'POST', url: `/api/v1/messaging/threads/${f.run.threadId}/messages`,
    payload: { content: 'Printer ink only.' } }).then(result => result)
  try {
    await Promise.race([observed.promise, sending.then(result => assert.fail('Send missed the reserved card: ' + result.body))])
    await afterRead()
  } finally { proceed.resolve() }
  const typed = await sending
  assert.equal(typed.statusCode, 201, typed.body)
  return typed.json().data.message.id as string
}

dbTest('parking between the typed send’s card read and its claim still wakes the run', async t => {
  const f = await setup(t)
  const checkpointId = await f.checkpoint()
  const messageId = await sendAfterCardRead(t, f, async () => {
    await f.park(checkpointId)
    assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'waiting_input')
  })
  const card = await f.prisma.agentCard.findUniqueOrThrow({ where: { id: f.posted.cardId } })
  assert.equal(card.responseMessageId, messageId)
  assert.ok(card.resumedByRunId)
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 1)
  assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: 'orchestrate:' + messageId } }), 0)
})

dbTest('another person joining after card lookup keeps a typed send on its ordinary route', async t => {
  const f = await setup(t, false, 'member joins')
  const messageId = await sendAfterCardRead(t, f, async () => {
    await f.prisma.channelMember.create({ data: { channelId: f.seed.channel.id, userId: f.seed.other!.id } })
  })
  const card = await f.prisma.agentCard.findUniqueOrThrow({ where: { id: f.posted.cardId } })
  assert.equal(card.status, 'open')
  assert.equal(card.responseMessageId, null)
  assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: 'orchestrate:' + messageId } }), 1)
})

for (const kind of ['non-waiting', 'another respondent'] as const) {
  dbTest(`a top-level reply stays ordinary during an active run for a card marked ${kind}`, async t => {
    const f = kind === 'non-waiting' ? await setup(t, true) : await setup(t, false, kind)
    const response = await f.send({ content: 'Printer ink only.' })
    assert.equal(response.statusCode, 201, response.body)
    const card = await f.prisma.agentCard.findUniqueOrThrow({ where: { id: f.posted.cardId } })
    assert.equal(card.status, 'open')
    assert.equal(card.responseMessageId, null)
    const messageId = response.json().data.message.id
    assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: 'orchestrate:' + messageId } }), 1)
    assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 0)
  })
}

for (const order of ['answer first', 'park first', 'concurrent'] as const) {
  dbTest(`wait:true card resumes once when ${order}`, async t => {
    const f = await setup(t)
    let result
    if (order === 'answer first') {
      const started = Promise.withResolvers<void>()
      const finish = Promise.withResolvers<void>()
      const note = f.checkpoint(async () => { started.resolve(); await finish.promise })
      await started.promise
      try {
        assert.equal((await f.press('missing-choice')).statusCode, 422)
        const presses = await Promise.all([f.press(), f.press()])
        assert.deepEqual(presses.map(press => press.statusCode).sort(), [200, 409])
        result = presses.find(press => press.statusCode === 200)!
        assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: 'orchestrate:card:' + f.posted.cardId } }), 0)
        assert.equal(await f.prisma.runCheckpoint.count({ where: { runId: f.run.id } }), 0)
      } finally { finish.resolve() }
      const checkpointId = await note
      const text = 'Please choose the business receipts.'
      await f.park(checkpointId, text)
      await f.park(checkpointId, text)
      assert.equal(await f.prisma.message.count({ where: { threadId: f.run.threadId, content: text } }), 1)
    } else {
      const checkpointId = await f.checkpoint()
      if (order === 'park first') { await f.park(checkpointId); result = await f.press() }
      else [result] = await Promise.all([f.press(), f.park(checkpointId)])
    }
    assert.equal(result.statusCode, 200, result.body)
    await f.assertOnce()
    await Promise.all([f.recover(), f.recover()])
    assert.equal((await f.press()).statusCode, 409)
    await f.recover()
    await f.assertOnce()
  })
}

dbTest('legacy answered card adopts only its pending reply after the exact parked checkpoint exists', async t => {
  const f = await setup(t, true)
  const answer = await f.press()
  assert.equal(answer.statusCode, 200, answer.body)
  const { cardId } = f.posted
  const { responseMessageId } = answer.json().data
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'waiting_input' } })
  await f.recover()
  assert.equal((await f.prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })).waitRunId, null)
  await f.checkpoint()
  await f.recover()
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 0)
  const delivery = { actorContext: f.seed.actorContext, agentId: f.seed.agent.id, threadId: f.run.threadId,
    channelId: f.seed.channel.id }
  await f.prisma.runThreadPendingMessage.createMany({ data: [
    { ...delivery, messageId: responseMessageId }, { ...delivery, messageId: f.run.triggerMessageId! },
  ] })
  await f.prisma.queueJob.update({ where: { idempotencyKey: 'orchestrate:card:' + cardId }, data: { status: 'done' } })
  // Exercise the production scan without visiting another test's parked cards.
  const scoped = f.prisma.$extends({ query: { agentCard: { findMany({ args, query }) {
    return query({ ...args, where: { ...args.where, id: cardId } })
  } } } })
  await Promise.all([reconcileParkedCards(scoped as unknown as PrismaClient), f.recover()])
  await f.assertOnce()
  assert.equal(await f.prisma.runThreadPendingMessage.count({ where: { messageId: f.run.triggerMessageId! } }), 1)
})

for (const closed of ['cancelled', 'expired'] as const) {
  dbTest(`a card ${closed} before parking ends its run once without resuming it`, async t => {
    const f = await setup(t)
    const { cardId } = f.posted
    if (closed === 'cancelled') {
      const cancelled = await cancelAgentCardsForRun(f.prisma, f.run.id)
      assert.deepEqual(cancelled.map(card => card.id), [cardId])
    } else {
      await f.prisma.agentCard.update({ where: { id: cardId }, data: { expiresAt: new Date(Date.now() - 1000) } })
      assert.equal(await f.sweep(), true)
    }
    assert.equal((await f.press()).statusCode, 409)
    await f.park(await f.checkpoint())
    const outcomes = await Promise.all([f.sweep(), f.sweep()])
    assert.equal(outcomes.filter(Boolean).length, 1)
    const run = await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })
    assert.equal(run.status, closed === 'cancelled' ? 'cancelled' : 'failed')
    assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: run.id } }), 0)
    assert.equal(await f.prisma.taskEvent.count({ where: { task: { runId: run.id },
      eventType: closed === 'cancelled' ? 'run.card_cancelled' : 'run.card_expired' } }), 1)
    assert.equal((await f.prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })).responseMessageId, null)
  })
}

dbTest('Stop requested during the note keeps an early answer and starts no continuation', async t => {
  const f = await setup(t)
  const checkpointId = await f.checkpoint(async () => {
    assert.equal((await f.press()).statusCode, 200)
    const stop = await f.app.inject({ method: 'POST', url: `/api/v1/agents/runs/${f.run.id}/cancel` })
    assert.equal(stop.statusCode, 202)
  })
  await f.park(checkpointId)
  await f.recover()
  assert.equal(await f.sweep(), true)
  await f.recover()
  assert.equal(await f.sweep(), false)
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.run.id } })).status, 'cancelled')
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 0)
  assert.equal(await f.prisma.message.count({ where: { rootMessageId: f.posted.messageId } }), 1)
  assert.equal((await f.prisma.agentCard.findUniqueOrThrow({ where: { id: f.posted.cardId } })).status, 'resolved')
})

dbTest('Stop cancels a card that parks between reading the run and recording the cancellation', async t => {
  const f = await setup(t)
  const checkpointId = await f.checkpoint()
  let parked = false
  const concurrentClient = f.prisma.$extends({ query: { run: {
    async updateMany({ args, query }) {
      if (!parked && args.where?.id === f.run.id && args.where.status === 'running') {
        parked = true
        await f.park(checkpointId)
      }
      return query(args)
    },
  } } })
  const app = appFor(concurrentClient as unknown as PrismaClient, f.seed, [])
  t.after(() => app.close())
  const result = await app.inject({ method: 'POST', url: `/api/v1/agents/runs/${f.run.id}/cancel` })
  assert.equal(parked, true)
  assert.equal(result.statusCode, 200, result.body)
  assert.equal(result.json().data.status, 'cancelled')
  assert.equal((await f.prisma.agentCard.findUniqueOrThrow({ where: { id: f.posted.cardId } })).status, 'cancelled')
  await f.recover()
  assert.equal(await f.prisma.run.count({ where: { continuationOfRunId: f.run.id } }), 0)
})

dbTest('mixed-era ordinary answer drains once as an independent turn after current access is confirmed', async t => {
  const f = await setup(t, true)
  const { prisma, run, seed } = f
  const response = await f.press()
  assert.equal(response.statusCode, 200, response.body)
  const cardId = f.posted.cardId
  const { responseMessageId } = response.json().data
  const checkpointId = await f.checkpoint()
  const checkpoint = { id: checkpointId }
  const legacySources = [{ title: 'Historical source', url: 'https://example.test/old' }]
  const oldNote = 'Never load this legacy note into the answer run.'
  await prisma.runCheckpoint.update({ where: checkpoint, data: { sources: legacySources, note: oldNote } })
  await prisma.run.update({ where: { id: run.id }, data: { status: 'waiting_input',
    contextView: { legacy: 'Private working state' }, goalBudgetRootRunId: run.id } })
  await prisma.queueJob.update({ where: { idempotencyKey: 'orchestrate:card:' + cardId }, data: { status: 'done' } })
  const marker = { actorContext: seed.actorContext, agentId: seed.agent.id, channelId: seed.channel.id,
    threadId: run.threadId, interactive: true }
  await prisma.runThreadPendingMessage.createMany({ data: [
    { ...marker, messageId: responseMessageId }, { ...marker, messageId: run.triggerMessageId! },
  ] })
  const remainsParked = async () => {
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })
    assert.equal(card.resumedByRunId, null)
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status, 'waiting_input')
    assert.equal(await prisma.runThreadPendingMessage.count({ where: { messageId: responseMessageId } }), 1)
  }

  const teamId = seed.team.id
  const userId = seed.user.id
  await prisma.teamMember.delete({ where: { teamId_userId: { teamId, userId } } })
  await f.recover()
  await remainsParked()
  await prisma.teamMember.create({ data: { teamId, userId } })
  const origin = { sourceAuthorUserId: userId, sourceChannelId: seed.channel.id, organizationId: seed.organization.id }
  const anonymous = await prisma.messageDisclosureSource.create({ data: {
    ...origin, sourceAuthorUserId: null, messageId: f.posted.messageId,
  } })
  await f.recover()
  await remainsParked()
  await prisma.messageDisclosureSource.delete({ where: { id: anonymous.id } })
  await prisma.messageDisclosureSource.create({ data: { ...origin, messageId: f.posted.messageId } })
  await prisma.runCheckpointDisclosureSource.create({ data: { ...origin, checkpointId } })
  const restricted = await prisma.messageBasisScope.create({ data: { organizationId: seed.organization.id,
    messageId: f.posted.messageId, scopeType: 'project', scopeId: seed.channel.projectId! } })
  await f.recover()
  await remainsParked()
  await prisma.messageBasisScope.delete({ where: { id: restricted.id } })
  const answer = await prisma.message.findUniqueOrThrow({ where: { id: responseMessageId } })
  await prisma.message.update({ where: { id: responseMessageId }, data: { userId: null } })
  await f.recover()
  await remainsParked()
  await prisma.message.update({ where: { id: responseMessageId }, data: { userId: answer.userId } })
  await prisma.runCheckpoint.update({ where: checkpoint, data: { sources: { version: 1, links: [],
    investigationReceipts: [{ questionId: seed.cardMessage.id, sourceMessageId: seed.trigger.id,
      evidenceHash: 'a'.repeat(64) }] } } })
  await assert.rejects(f.recover, (error: unknown) => error instanceof ResumeRollback
    && error.reason === 'invalid_resume_state')
  await remainsParked()
  await prisma.runCheckpoint.update({ where: checkpoint, data: { sources: legacySources } })

  await Promise.all([f.recover(), f.recover()])
  await f.recover()
  const closed = await prisma.agentCard.findUniqueOrThrow({ where: { id: cardId } })
  assert.ok(closed.resumedByRunId)
  const successor = await prisma.run.findUniqueOrThrow({ where: { id: closed.resumedByRunId } })
  assert.equal(successor.triggerMessageId, responseMessageId)
  assert.equal(successor.continuationOfRunId, null)
  assert.equal(successor.restartOfRunId, null)
  assert.equal(successor.contextView, null)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status, 'completed')
  assert.equal(await prisma.run.count({ where: { triggerMessageId: responseMessageId } }), 1)
  assert.equal(await prisma.queueJob.count({ where: { runId: successor.id } }), 1)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { messageId: responseMessageId } }), 0)
  assert.equal(await prisma.runThreadPendingMessage.count({ where: { messageId: run.triggerMessageId! } }), 1)
  assert.equal(await prisma.message.count({ where: { rootMessageId: f.posted.messageId } }), 1)
  const job = await prisma.queueJob.findFirstOrThrow({ where: { runId: successor.id, topic: 'run.execute' } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  const { actorContext } = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma), payload.actorContext)
  assert.ok(actorContext)
  const context = { run: successor, channel: seed.channel, agent: seed.agent } as unknown as RunContext
  const deps = { prisma } as ExecutionDependencies
  // A readable neighbor would normally be adopted by an interactive reply. Redelivery must skip it as well.
  const neighbor = await prisma.run.create({ data: { threadId: run.threadId, agentId: run.agentId, status: 'completed' } })
  await prisma.runCheckpoint.create({ data: { runId: neighbor.id, threadId: run.threadId, agentId: run.agentId,
    reason: 'paused', organizationId: seed.organization.id, note: 'Another note',
    sources: { version: 1, links: [], investigationReceipts: [] } } })
  await admitReplyCheckpoint(deps, { ...payload, actorContext }, context)
  await admitReplyCheckpoint(deps, { ...payload, actorContext }, context)
  assert.equal(await loadClaimedNarrativeCheckpoint(deps, payload, context), null)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: successor.id } })).continuationOfRunId, null)
  const untouched = await prisma.runCheckpoint.findUniqueOrThrow({ where: checkpoint })
  assert.equal(untouched.consumedByRunId, null)
  assert.equal(untouched.note, oldNote)
  assert.deepEqual(untouched.sources, legacySources)
})
