import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { withMetaFixture } from '../../../api/test/comms-meta-fixture.js'
import { listConversationTickets } from '../../../api/src/services/comms/conversation-tickets.js'
import { supportFixture } from '../../../api/test/support-triage-fixture.js'
import { dispatchSupportReport, supportImpact } from '../../src/control/support-triage.js'
import { runEventResultSubmitTool } from '../../src/run/pa-tools/event-result-tool.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { supportRefusal } from '../../src/run/execute/support-triage-scope.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runTicketReadTool } from '../../src/run/pa-tools/ticket-reads.js'
import { runJobOf } from './internal-event-fixture.js'

const db = process.env.DATABASE_URL ? test : test.skip
db('a report wakes one confined agent, which returns an assessment and an unchecked Eval', async () => {
  await withMetaFixture(async f => {
    const { prisma, organizationId, teamId } = f
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    await s.submit({ ...s.second, action: 'attach', taskId, reason: 'Same export failure on mobile' })
    assert.deepEqual(await supportImpact(prisma, taskId, teamId), { distinctContacts: 1, unlinkedReports: 0 })
    const previous = await prisma.commsConversationTicket.findUniqueOrThrow({
      where: { reportMessageId: s.first.messageId } })
    await dispatchSupportReport(prisma, { organizationId, supportReportId: previous.id })
    assert.equal(await prisma.run.count({ where: { agentId: s.agent.id } }), 0)
    const report = await prisma.commsConversationTicket.findUniqueOrThrow({
      where: { reportMessageId: s.second.messageId } })
    const job = { organizationId, supportReportId: report.id }
    const fired = await dispatchSupportReport(prisma, job)
    assert.ok(fired?.kind === 'fired')
    const delivery = fired.deliveries[0]!
    assert.equal(delivery.outcome, 'started')
    await dispatchSupportReport(prisma, job)
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: report.triggerId! } }), 1)
    const run = await prisma.run.findFirstOrThrow({ where: { triggerDeliveryId: delivery.deliveryId } })
    const queued = await runJobOf(prisma, run.id)
    const context: BuiltinToolRuntimeContext = {
      prisma, actorContext: queued.actorContext as unknown as RunExecuteJobPayload['actorContext'],
      agentId: s.agent.id, agentKind: 'shared',
      run: { id: run.id, threadId: run.threadId, messageId: queued.messageId },
      channel: { id: s.channel.id, organizationId, projectId: s.projectId, owningTeamId: teamId },
      ledgerIdentity: null, toolCallId: randomUUID(), realtimeTransport: {} as never,
      consumedSources: createConsumedSourceSink(),
    }
    const check = (toolName: string, ticketId = taskId) => supportRefusal(prisma, {
      actorContext: context.actorContext, toolName, args: { ticketId },
      context: { agent: s.agent, channel: context.channel, run: context.run } as RunContext,
    })
    assert.equal(await check('ticket_read'), null)
    assert.ok(await check('ticket_read', randomUUID()))
    assert.ok(await check('coding_session_start'))
    assert.ok(await check('clients_reply'))
    assert.ok(await check('clients_crm_record_write'))
    const read = await runTicketReadTool(context, { ticketId: taskId })
    assert.match(read.outputPreview, /Invoice download blocked/)
    assert.doesNotMatch(read.outputPreview, /NOW|réponds/)
    const result = { disposition: 'assessed', reproduction: 'Export a 12 MB invoice file',
      impact: 'One known contact', unknowns: 'Browser version', recommendation: 'Check size limit',
      acceptance: 'A 12 MB export finishes successfully' }
    await assert.rejects(runEventResultSubmitTool(context, { result: { ...result, priority: 'urgent' } }))
    await prisma.commsEndpoint.update({ where: { id: f.instagramEndpointId }, data: { status: 'disconnected' } })
    assert.ok(await check('ticket_read'))
    await assert.rejects(runEventResultSubmitTool(context, { result }))
    await prisma.commsEndpoint.update({ where: { id: f.instagramEndpointId }, data: { status: 'active' } })
    await runEventResultSubmitTool(context, { result })
    await assert.rejects(runEventResultSubmitTool(context, { result }))
    const receipt = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: delivery.deliveryId } })
    assert.deepEqual(receipt.result, { disposition: 'assessed' })
    const saved = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
    for (const value of Object.values(result).slice(1)) assert.ok(saved.detail?.includes(value))
    assert.equal(await prisma.taskEval.count({ where: { taskId, checkedAt: null, title: result.acceptance } }), 1)
    assert.equal(await prisma.commsConversationTicket.count({ where: { taskId, triage: 'assessed' } }), 2)
    for (const { conversationId } of [s.first, s.second]) {
      const signal = await listConversationTickets(prisma, s.person, conversationId)
      assert.deepEqual(signal, { hidden: 0, tickets: [{
        taskId, title: s.first.title, projectId: s.projectId, status: 'inbox', triage: 'assessed',
      }] })
    }
    assert.equal(saved.status, 'inbox')
    assert.equal(saved.priority, 'medium')
    assert.equal(await prisma.agentTicketWork.count({ where: { taskId } }), 0)
  })
})
