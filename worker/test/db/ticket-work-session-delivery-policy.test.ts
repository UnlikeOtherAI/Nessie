import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { recordTicketWorkPullRequest } from '@nessie/executor-manage'
import { createTaskComment } from '@nessie/team-admin'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { runTicketMoveTool, runTicketTransitionTool } from '../../src/run/pa-tools/tickets.js'
import { admitTicketDeliveryPolicy, deliveryReceipt, publishedReviewerPolicy } from '../../src/run/ticket-work-delivery.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

for (const scenario of ['legacy', 'held legacy', 'removed', 'malformed', 'no PR']) {
  runDatabaseTest('Ordinary board Done with delivery policy ' + scenario, async t => {
    const prisma = new PrismaClient()
    const s = await seedTicketWork(prisma)
    t.after(async () => {
      try { await s.cleanup() } finally { await prisma.$disconnect() }
    })
    const task = await newTask(prisma, s)
    await move(prisma, s, task.id, s.columns.inProgress)
    await drainTicketJobs(prisma, s, new Set())
    const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
    const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
    await prisma.run.update({ where: { id: run.id }, data: { status: 'running' } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['runId'], equals: run.id } } })
    const context = ticketWorkToolContext(prisma, s, work)
    context.actorContext = RunExecuteJobPayloadSchema.parse(job.payload).actorContext
    context.run.id = run.id
    if (scenario !== 'no PR') await recordTicketWorkPullRequest(prisma, { workId: work.id, pullRequests: [
      { url: 'https://github.com/acme/project/pull/42', state: 'OPEN' }] })
    const versionId = randomUUID()
    const admit = (markdown: string) => admitTicketDeliveryPolicy(prisma, { workId: work.id, runId: run.id,
      agentId: s.agentId, organizationId: s.organizationId,
      reviewer: publishedReviewerPolicy([{ role: 'identity', markdown, versionId }]) })
    const declared = !scenario.includes('legacy')
    if (declared) await admit('Delivery reviewer: codex gpt-6.2-sol')
    await admit(scenario === 'malformed' ? 'Delivery reviewer: codex' : 'Run your normal review.')
    const current = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.equal(deliveryReceipt.parse(current.deliveryReceipt ?? {}).deliveryPolicy?.versionId,
      declared ? versionId : undefined)
    if (scenario === 'held legacy') {
      const hold = await createTaskComment(prisma, { organizationId: s.organizationId, teamId: s.teamId,
        userId: s.editorId, isOrganizationAdmin: false, origin: { kind: 'session' } },
      { taskId: task.id, body: 'Hold merge' }, { requesterContext: s.actorContext })
      assert.ok('comment' in hold)
    }
    await runTicketMoveTool(context, { ticketId: task.id, columnId: s.columns.review })
    if (scenario === 'legacy' || scenario === 'no PR') {
      await runTicketMoveTool(context, { ticketId: task.id, columnId: s.columns.done })
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'done')
    } else {
      await assert.rejects(runTicketMoveTool(context, { ticketId: task.id, columnId: s.columns.done }))
      await assert.rejects(runTicketTransitionTool(context, { ticketId: task.id, status: 'done' }))
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'review')
      if (scenario === 'held legacy') {
        const released = await createTaskComment(prisma, { organizationId: s.organizationId, teamId: s.teamId,
          userId: s.editorId, isOrganizationAdmin: false, origin: { kind: 'session' } },
        { taskId: task.id, body: 'Release merge hold' }, { requesterContext: s.actorContext })
        assert.ok('comment' in released)
        await runTicketMoveTool(context, { ticketId: task.id, columnId: s.columns.done })
        assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'done')
      }
    }
  })
}
