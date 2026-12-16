import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { assertRunAdmission } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { loadConversationReturn, mayPublishReturn } from '../../src/run/delegation/conversation-return.js'
import { runToolConfinement } from '../../src/run/execute/run-tool-confinement.js'
import { admitDelegationRun } from '../../src/run/delegation/admission.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { runSpawnSubtaskTool } from '../../src/run/subtask-tools.js'
import { specialistFixture } from './specialist-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

for (const revoke of ['source', 'after enqueue', 'before write', 'conversation']) {
  runDatabaseTest(`a shared agent with delegation off withholds research after revocation (${revoke})`, async () => {
    const { seedRun } = await import('../../test-harness/pipeline.js')
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const f = await specialistFixture(prisma)
    const { agentId, teamId, projectId, channelId, threadId, organizationId, ownerId: userId } = f.team
    try {
      await prisma.agent.update({ where: { id: agentId }, data: { visibility: 'team', delegationMode: 'none' } })
      await prisma.teamMember.create({ data: { teamId, userId, role: 'owner' } })
      await prisma.projectMember.create({ data: { projectId, userId, role: 'owner' } })
      await prisma.run.update({ where: { id: f.team.runId }, data: { status: 'completed' } })
      const question = 'Porovnej možnosti pro duben. Kterou doporučuješ?'
      const brief = 'Compare the April dates against the internal calendar.'
      const secret = 'Private launch date 17 April.'
      const seeded = await seedRun(prisma, { ...f.team, userId }, question, 'owner', { threadId })
      await assertRunAdmission(prisma, seeded.payload)
      const root = await prisma.run.update({ where: { id: seeded.runId }, data: { status: 'running' } })
      Object.assign(f.context.run, { id: root.id, messageId: seeded.messageId })
      Object.assign(f.context.runContext!.run, root)
      f.context.actorContext = seeded.payload.actorContext
      f.context.toolCallId = randomUUID()
      const calendar = await prisma.channel.create({ data: { teamId, projectId, organizationId,
        visibility: 'private', slug: randomUUID(), label: 'Calendar', members: { create: [{ userId }] } } })
      await runSpawnSubtaskTool(f.context, { role: 'researcher', task: brief })
      const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: root.id } })
      assert.equal(assignment.requestingUserId, userId)
      assert.equal(assignment.returnThreadId, threadId)
      assert.equal((assignment.workerAssignment as { task: string }).task, brief)
      await f.complete(f.context, 'Checking sources.')
      await sweepAgentDelegations(prisma)
      const child = await f.childContext(assignment)
      child.consumedSources!.add({ scopeType: 'channel', scopeId: calendar.id })
      child.consumedSources!.addPrivateConversationSource({ sourceChannelId: calendar.id, sourceAuthorUserId: userId })
      await f.complete(child, secret)
      const pages = await prisma.knowledgePage.count({ where: { space: { organizationId } } })
      const enqueued = revoke === 'after enqueue' || revoke === 'before write'
      if (enqueued) await sweepAgentDelegations(prisma)
      await prisma.channelMember.deleteMany({ where: {
        userId, channelId: revoke === 'conversation' ? channelId : calendar.id,
      } })
      await Promise.all([sweepAgentDelegations(prisma), sweepAgentDelegations(prisma)])
      await sweepAgentDelegations(prisma)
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
          assert.equal(await prisma.$transaction(tx => mayPublishReturn(tx, returning, {
            basis: context.consumedSources.list(), privateSources: context.consumedSources.privateConversationSources(),
          }, { sourceActor: actorContext })), false)
        }
        for (let retry = 0; retry < 2; retry++) {
          assert.equal(await admitDelegationRun(prisma, continuation.id, payload), false)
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
    } finally {
      await f.cleanup()
      await prisma.$disconnect()
    }
  })
}
