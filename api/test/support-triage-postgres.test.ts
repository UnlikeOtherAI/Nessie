import assert from 'node:assert/strict'
import test from 'node:test'
import { withMetaFixture } from './comms-meta-fixture.js'
import { supportFixture } from './support-triage-fixture.js'
import { listConversationTickets, withClientConversation } from '../src/services/comms/conversation-tickets.js'

const db = process.env.DATABASE_URL ? test : test.skip
db('same inbound event replays once and an agent explicitly links a second channel', async () => {
  await withMetaFixture(async fixture => {
    const { prisma } = fixture
    const s = await supportFixture(fixture)
    const [first, retry] = await Promise.all([s.submit(s.first), s.submit(s.first)])
    assert.ok(first.taskId)
    assert.equal(first.taskId, retry.taskId)
    const taskId = first.taskId
    const compare = await s.submit({ ...s.second, action: 'compare' })
    assert.equal(compare.candidates?.[0]?.id, taskId)
    const attach = { ...s.second, action: 'attach' as const, taskId, reason: 'Second channel confirms the symptom',
      evidence: [{ provider: 'sentry' as const, reference: '456' },
        { provider: 'posthog' as const, reference: 'evt-1' }] }
    await s.submit(attach)
    await s.submit(attach)
    assert.equal(await prisma.task.count({ where: { projectId: s.projectId } }), 1)
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
    assert.equal(task.boardId, s.board.id)
    assert.equal(task.priority, 'medium')
    assert.equal(task.status, 'inbox')
    assert.equal(task.assigneeAgentId, null)
    assert.equal(task.detail?.split('sentry 456').length, 2)
    assert.match(task.detail!, /posthog evt-1/)
    assert.doesNotMatch(JSON.stringify(task), /NOW|réponds/)
    const detail = await withClientConversation(prisma, s.person, task)
    assert.ok('supportSources' in detail)
    assert.equal(detail.supportSources.sources.length, 2)
    for (const report of [s.first, s.second]) {
      const result = await listConversationTickets(prisma, s.person, report.conversationId)
      assert.equal(result.tickets[0]?.triage, 'pending')
      assert.equal(result.tickets[0]?.taskId, taskId)
    }
    assert.equal(await prisma.agentTicketWork.count({ where: { taskId } }), 0)
  })
})

db('dismissal is a single internal note without a ticket', async () => {
  await withMetaFixture(async fixture => {
    const s = await supportFixture(fixture)
    const body = { ...s.second, action: 'dismiss' as const, reason: 'Expected behaviour' }
    await s.submit(body)
    await s.submit(body)
    const notes = await fixture.prisma.commsMessage.findMany({
      where: { conversationId: body.conversationId, kind: 'note' } })
    assert.equal(notes.length, 1)
    assert.match(notes[0]!.body, /Expected behaviour/)
    assert.deepEqual(await listConversationTickets(fixture.prisma, s.person, body.conversationId),
      { tickets: [], hidden: 0 })
  })
})
