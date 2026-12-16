import assert from 'node:assert/strict'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { loadConversationReturn } from '../../src/run/delegation/conversation-return.js'
import { runToolConfinement } from '../../src/run/execute/run-tool-confinement.js'
import { admitDelegationRun } from '../../src/run/delegation/admission.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { returnDelegationResults } from '../../src/run/delegation/return.js'
import { extendGenericWorkerAssignment } from '../../src/run/generic-worker-continuation.js'
import { researchFixture } from './research-return-fixture.js'
import { runDatabaseTest } from './support.js'

for (const revoke of ['source', 'after enqueue', 'before write', 'conversation', 'needs_capability']) {
  runDatabaseTest(`a shared agent with delegation off withholds research after revocation (${revoke})`, async t => {
    const { prisma, f, root, seeded, calendar, child, question, secret, cleanup,
      userId, threadId, organizationId, channelId } = await researchFixture(revoke === 'needs_capability')
    t.after(cleanup)
    const events: string[] = []
    const realtimeTransport = { publishWs: async (_: unknown, event: { event: string }) => {
      if (event.event !== 'message.reply') return
      assert.equal(await prisma.message.count({ where: { threadId, role: 'assistant' } }), 1)
      events.push(event.event)
    } } as never
    const sweep = () => sweepAgentDelegations(prisma, 32, undefined, realtimeTransport)
    const pages = await prisma.knowledgePage.count({ where: { space: { organizationId } } })
    const enqueued = revoke === 'after enqueue' || revoke === 'before write'
    if (enqueued) await sweep()
    await prisma.channelMember.deleteMany({ where: {
      userId, channelId: revoke === 'conversation' ? channelId : calendar.id,
    } })
    await Promise.all([sweep(), sweep()])
    await sweep()
    const continuation = await prisma.run.findFirst({ where: { continuationOfRunId: root.id } })
    if (enqueued) {
      assert(continuation)
      const queued = await prisma.queueJob.findUniqueOrThrow({ where: { idempotencyKey: `specialist-return:${root.id}` } })
      const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
      assert.equal(payload.interactive, false)
      if (revoke === 'before write') {
        const returning = await loadConversationReturn(prisma, continuation)
        assert(returning)
        const context = f.context.runContext!
        context.conversationReturn = returning
        context.consumedSources = child.consumedSources!
        const actorContext = seeded.payload.actorContext
        for (const toolName of ['kb_document_edit', 'ticket_update', 'outcome_job_start']) {
          assert.equal((await runToolConfinement(prisma, { context, actorContext, toolName, args: {} }))?.source,
            'conversation_return')
        }
      }
      for (let retry = 0; retry < 2; retry++) {
        assert.equal(await admitDelegationRun(prisma, continuation.id, payload, { realtimeTransport }), false)
      }
      assert.equal(await prisma.toolCall.count({ where: { runId: continuation.id } }), 0)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: continuation.id } })).status, 'cancelled')
    } else assert.equal(continuation, null, 'no project action can start without a coordinator run')
    const messages = await prisma.message.findMany({ where: { threadId, role: { in: ['assistant', 'user'] } } })
    assert.equal(messages.find(m => m.id === seeded.messageId)?.content, question)
    const replies = messages.filter(m => m.role === 'assistant')
    assert.equal(replies.length, revoke === 'conversation' ? 0 : 1)
    if (replies.length) {
      assert.equal(replies[0]?.rootMessageId, seeded.messageId)
      assert.match(replies[0]!.content, /access changed/)
    }
    assert(!JSON.stringify(messages).includes(secret))
    assert.equal(await prisma.queueJob.count({ where: { topic: 'push.dispatch',
      payload: { path: ['threadId'], equals: threadId } } }), 0)
    assert.equal(await prisma.knowledgePage.count({ where: { space: { organizationId } } }), pages)
    assert.deepEqual(events, revoke === 'conversation' ? [] : ['message.reply'])
  })
}

runDatabaseTest('a transient result preflight failure leaves research undelivered until retry', async t => {
  const { prisma, assignment, root, cleanup, threadId } = await researchFixture()
  t.after(cleanup)
  const ready = await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { status: 'completed' } })
  const interrupted = prisma.$extends({ query: { run: { async findUniqueOrThrow({ args, query }) {
    if (args.where.id === root.id && args.include?.thread === true) throw new Error('synthetic read outage')
    return query(args)
  } } } })
  await assert.rejects(returnDelegationResults(interrupted as never, ready), /synthetic read outage/)
  assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: ready.id } })).deliveredAt, null)
  assert.equal(await prisma.message.count({ where: { threadId, role: 'assistant' } }), 0)
  await returnDelegationResults(prisma, ready)
  assert.equal(await prisma.run.count({ where: { continuationOfRunId: root.id } }), 1)
})

runDatabaseTest('extending a parked worker preserves its original human question, grant and return address', async t => {
  const { prisma, assignment, root, cleanup, f, seeded, userId, threadId, brief } = await researchFixture(true)
  t.after(cleanup)
  await sweepAgentDelegations(prisma)
  const coordinator = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: root.id } })
  Object.assign(f.context.run, { id: coordinator.id, messageId: coordinator.triggerMessageId })
  Object.assign(f.context.runContext!.run, coordinator)
  await prisma.run.update({ where: { id: coordinator.id }, data: { status: 'running' } })
  await extendGenericWorkerAssignment(f.context, { assignmentId: assignment.id, capabilityIds: ['knowledge'] })
  const extended = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
  assert.equal(extended.parentRunId, coordinator.id)
  assert.equal((extended.workerAssignment as { task: string }).task, brief)
  await f.complete(f.context, 'Checking the new source.')
  await f.complete(await f.childContext(extended), 'Research with a citation.')
  await sweepAgentDelegations(prisma)
  const final = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: coordinator.id } })
  const returning = await loadConversationReturn(prisma, final)
  assert(returning)
  assert.equal(returning.target.userId, userId)
  assert.equal(returning.target.rootRunId, root.id)
  assert.equal(returning.target.rootMessageId, seeded.messageId)
  assert.equal(returning.target.threadId, threadId)
})

runDatabaseTest('manual child cancellation without revocation reports an interruption', async t => {
  const { prisma, assignment, root, cleanup } = await researchFixture()
  t.after(cleanup)
  await prisma.agentDelegation.update({ where: { id: assignment.id }, data: { status: 'cancelled' } })
  await sweepAgentDelegations(prisma)
  const message = await prisma.message.findUniqueOrThrow({ where: { id: root.id } })
  assert.match(message.content, /couldn’t finish/)
  assert(!message.content.includes('access changed'))
})
