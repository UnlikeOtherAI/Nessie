import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { SUPPORT_EVENT, SUPPORT_INTAKE, SupportReportSchema, TaskEventOriginSchema } from '@nessie/schemas'
import { withMetaFixture } from '../../../api/test/comms-meta-fixture.js'
import { supportFixture } from '../../../api/test/support-triage-fixture.js'
import { decideTicketTrigger, type TicketTriggerFacts } from '../../src/control/ticket-trigger-decision.js'
import { internalEventRunHolds } from '../../src/run/execute/internal-event-run-setup.js'
import { clientsReplyRunHolds } from '../../src/run/execute/clients-reply-setup.js'

const db = process.env.DATABASE_URL ? test : test.skip
db('customer commands cannot start coding, reply, edit CRM, grant access or select priority', async () => {
  await withMetaFixture(async f => {
    const { prisma, organizationId } = f
    const s = await supportFixture(f)
    const contactCount = () => prisma.commsContactRecordLink.count({ where: { contact: { organizationId } } })
    const before = await contactCount()
    assert.ok(!clientsReplyRunHolds(SUPPORT_INTAKE))
    for (const tool of ['coding_session_start', 'dev_thread_start', 'clients_reply', 'clients_record',
      'clients_crm_record_write', 'ticket_assign', 'ticket_move', 'ticket_update', 'agent_update', SUPPORT_INTAKE]) {
      assert.equal(internalEventRunHolds(SUPPORT_EVENT, tool), false, tool)
    }
    assert.ok(internalEventRunHolds(SUPPORT_EVENT, 'ticket_read'))
    assert.ok(internalEventRunHolds(SUPPORT_EVENT, 'event_result_submit'))
    assert.equal(SupportReportSchema.safeParse({ ...s.first, priority: 'urgent' }).success, false)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId, eventType: 'created' } })
    const origin = TaskEventOriginSchema.parse((event.payload as Record<string, unknown>)['origin'])
    const columnId = randomUUID()
    const rule = { agentId: s.agent.id, config: { typeIds: [],
      pickup: { columnIds: [columnId], assignOnPickup: true } },
      columns: [] } as unknown as TicketTriggerFacts
    const decide = (source: typeof origin) => decideTicketTrigger({ eventType: 'created', origin: source,
      authorCanEditBoard: true, toColumnId: columnId, fromColumnId: null }, rule, null)
    assert.equal(decide(origin).kind, 'skip')
    assert.equal(decide({ kind: 'session' }).kind, 'pickup')
    assert.equal(await contactCount(), before)
    assert.equal(await prisma.commsMessage.count({ where: { conversation: { organizationId }, kind: 'outbound' } }), 0)
    assert.equal(await prisma.agentTicketWork.count({ where: { taskId } }), 0)
    assert.equal(await prisma.task.count({ where: { id: taskId, priority: 'medium', assigneeAgentId: null } }), 1)
  })
})
