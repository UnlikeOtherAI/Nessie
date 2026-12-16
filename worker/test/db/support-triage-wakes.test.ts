import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { SupportDispatch, TRIGGER_TICKET_DISPATCH_TOPIC, TASK_EVAL_LIMIT, type RunExecuteJobPayload } from '@nessie/schemas'
import { withMetaFixture, type MetaFixture } from '../../../api/test/comms-meta-fixture.js'
import { supportFixture } from '../../../api/test/support-triage-fixture.js'
import { dispatchSupportReport, supportImpact } from '../../src/control/support-triage.js'
import { recoverLostTicketJobs } from '../../src/control/ticket-work-sweep.js'
import { drainPendingThreadMessages } from '../../src/run/thread-serialization.js'
import { supportRefusal } from '../../src/run/execute/support-triage-scope.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runJobOf } from './internal-event-fixture.js'

const db = process.env.DATABASE_URL ? test : test.skip
const reportJob = async (f: MetaFixture, messageId: string) => {
  const link = await f.prisma.commsConversationTicket.findUniqueOrThrow({ where: { reportMessageId: messageId } })
  return { organizationId: f.organizationId, supportReportId: link.id }
}

db('folded Support wake drains with the last report and records its receipt despite a full Eval list', async () => {
  await withMetaFixture(async f => {
    const { prisma, organizationId, teamId } = f
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    const fire = async (messageId: string) => {
      const result = await dispatchSupportReport(prisma, await reportJob(f, messageId))
      assert.ok(result?.kind === 'fired')
      return result.deliveries[0]!
    }
    const initial = await fire(s.first.messageId)
    assert.equal(initial.outcome, 'started')
    const first = await prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: initial.deliveryId } })
    await prisma.run.update({ where: { id: first.id }, data: { status: 'running' } })
    const source = await prisma.commsMessage.findUniqueOrThrow({ where: { id: s.first.messageId } })
    const next = async (reason: string) => {
      const message = await prisma.commsMessage.create({ data: { streamId: source.streamId,
        conversationId: s.first.conversationId, occurredAt: new Date(), body: reason, kind: 'inbound' } })
      await s.submit({ action: 'attach', taskId, messageId: message.id, conversationId: s.first.conversationId,
        reason })
      return fire(message.id)
    }
    const second = await next('Reproduced after refresh')
    const third = await next('Fails on mobile too')
    assert.equal(second.outcome, 'pended')
    assert.equal(third.outcome, 'folded')
    await prisma.run.update({ where: { id: first.id }, data: { status: 'completed' } })
    const agentId = s.agent.id
    const threadId = first.threadId
    const id = await drainPendingThreadMessages(prisma, { agentId, threadId })
    assert.ok(id)
    const job = await runJobOf(prisma, id)
    assert.equal(job.actorContext.actionContext.internalEventDeliveryId, second.deliveryId)
    const context: BuiltinToolRuntimeContext = {
      prisma, actorContext: job.actorContext as unknown as RunExecuteJobPayload['actorContext'], agentId,
      agentKind: 'shared', run: { id, threadId, messageId: job.messageId },
      channel: { id: s.channel.id, organizationId, projectId: s.projectId, owningTeamId: teamId },
      ledgerIdentity: null, toolCallId: randomUUID(), realtimeTransport: {} as never,
      consumedSources: createConsumedSourceSink(),
    }
    const check = (toolName: string, deliveryId = second.deliveryId) => supportRefusal(prisma, {
      actorContext: { ...context.actorContext, actionContext: { ...context.actorContext.actionContext,
        internalEventDeliveryId: deliveryId } }, toolName, args: { ticketId: taskId },
      context: { agent: s.agent, channel: context.channel, run: context.run } as RunContext,
    })
    assert.ok(await check('ticket_read', initial.deliveryId))
    assert.equal(await check('ticket_read'), null, 'folded read must be admitted')
    const read = await executeBuiltinTool('ticket_read', { ticketId: taskId }, context)
    assert.match(read.output, /Fails on mobile too/)
    assert.equal(await check('event_result_submit'), null)
    await prisma.taskEval.createMany({ data: Array.from({ length: TASK_EVAL_LIMIT }, (_, i) =>
      ({ organizationId, taskId, title: 'Case ' + i, sequence: i + 1 })) })
    const result = { disposition: 'assessed', reproduction: 'Export on mobile', impact: 'One known contact',
      unknowns: 'Browser version', recommendation: 'Check size limit', acceptance: 'Export finishes on mobile' }
    const saved = await executeBuiltinTool('event_result_submit', { result }, context)
    assert.ok(saved.success, saved.output)
    const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: third.deliveryId } })
    assert.deepEqual(receipt.result, { disposition: result.disposition })
    assert.equal(await prisma.taskEval.count({ where: { taskId } }), TASK_EVAL_LIMIT)
    assert.match((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).detail!, /Export finishes on mobile/)
  })
})

db('protected target cannot wake or post and disabled routes no longer count towards impact', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    await f.prisma.channel.update({ where: { id: s.channel.id }, data: { visibility: 'protected' } })
    await dispatchSupportReport(f.prisma, await reportJob(f, s.first.messageId))
    assert.equal(await f.prisma.run.count({ where: { agentId: s.agent.id } }), 0)
    assert.equal(await f.prisma.message.count({ where: { thread: { channelId: s.channel.id } } }), 0)
    await f.prisma.channel.update({ where: { id: s.channel.id }, data: { visibility: 'public' } })
    assert.equal((await supportImpact(f.prisma, taskId, f.teamId)).distinctContacts, 1)
    await f.prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { enabled: false } })
    assert.deepEqual(await supportImpact(f.prisma, taskId, f.teamId), { distinctContacts: 0, unlinkedReports: 0 })
  })
})

db('the ticket work sweep recovers a dead Support dispatch once', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    await s.submit(s.first)
    const job = await reportJob(f, s.first.messageId)
    const dead = await f.prisma.queueJob.updateMany({ where: { idempotencyKey: 'support:' + job.supportReportId },
      data: { status: 'dead' } })
    assert.equal(dead.count, 1)
    await recoverLostTicketJobs(f.prisma, new Date())
    await recoverLostTicketJobs(f.prisma, new Date())
    assert.equal(await f.prisma.run.count({ where: { agentId: s.agent.id } }), 1)
  })
})

for (const daily of [false, true]) db('wake cap queues one durable Support retry without a new report '
  + (daily ? '(daily and hourly)' : '(hourly)'), async () => {
  await withMetaFixture(async f => {
    const { prisma } = f
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    const job = await reportJob(f, s.first.messageId)
    const triggerId = s.triggerId
    // Both limits apply when the 20th wake is recent but the oldest one is two hours old.
    await prisma.agentTriggerDelivery.createMany({ data: Array.from({ length: daily ? 20 : 6 }, (_, i) => ({
      triggerId, subjectKey: taskId, source: 'internal_event', payload: { outcome: 'started' },
      status: 'delivered' as const, createdAt: new Date(Date.now() - (i < 6 ? 60_000 : 7200_000)),
    })) })
    const capped = await dispatchSupportReport(prisma, job)
    assert.ok(capped?.kind === 'fired')
    const skipped = capped.deliveries[0]!
    assert.equal(skipped.skipReason, 'wake_limit')
    await dispatchSupportReport(prisma, job)
    const runs = () => prisma.run.findMany({ where: { agentId: s.agent.id } })
    assert.equal((await runs()).length, 0)
    const retries = await prisma.queueJob.findMany({ where: {
      topic: TRIGGER_TICKET_DISPATCH_TOPIC, status: 'pending',
      idempotencyKey: { startsWith: 'support:' + job.supportReportId + ':' },
    } })
    assert.equal(retries.length, 1, 'one durable wake retry')
    const retry = retries[0]!
    const delay = retry.enqueuedAt.getTime() - Date.now()
    assert.ok(Math.abs(delay - (daily ? 22 * 3600_000 : 3540_000)) < 30_000, String(delay))
    assert.deepEqual(retry.payload, { ...job, retryOf: skipped.deliveryId })
    // Move the fixture clock past both windows, then consume the stored job.
    await prisma.agentTriggerDelivery.updateMany({ where: { triggerId, status: 'delivered' },
      data: { createdAt: new Date(Date.now() - 25 * 3600_000) } })
    await prisma.queueJob.update({ where: { id: retry.id }, data: { enqueuedAt: new Date(0) } })
    const due = await prisma.queueJob.findFirstOrThrow({
      where: { id: retry.id, status: 'pending', enqueuedAt: { lte: new Date() } },
    })
    const payload = SupportDispatch.parse(due.payload)
    const recovered = await dispatchSupportReport(prisma, payload)
    assert.ok(recovered?.kind === 'fired')
    assert.equal(recovered.deliveries[0]?.outcome, 'started')
    await dispatchSupportReport(prisma, payload)
    const started = await runs()
    assert.equal(started.length, 1)
    const run = started[0]!
    const queued = await runJobOf(prisma, run.id)
    assert.equal(await supportRefusal(prisma, {
      actorContext: queued.actorContext as unknown as RunExecuteJobPayload['actorContext'],
      toolName: 'ticket_read', args: { ticketId: taskId },
      context: { agent: s.agent, channel: s.channel, run } as unknown as RunContext,
    }), null)
    assert.equal(await prisma.commsConversationTicket.count({ where: { taskId } }), 1)
  })
})
