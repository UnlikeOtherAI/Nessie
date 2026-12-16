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
    const attach = { ...s.second, action: 'attach' as const, taskId, reason: 'Second channel confirms the symptom' }
    for (const provider of ['sentry', 'posthog'] as const) {
      await assert.rejects(s.submit({ ...attach, evidence: [{ provider, reference: '456' }] }))
    }
    await s.submit(attach)
    await s.submit(attach)
    assert.equal(await prisma.task.count({ where: { projectId: s.projectId } }), 1)
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
    assert.equal(task.boardId, s.board.id)
    assert.equal(task.priority, 'medium')
    assert.equal(task.status, 'inbox')
    assert.equal(task.assigneeAgentId, null)
    assert.equal(task.purpose, s.first.title)
    assert.ok(!JSON.stringify(task).includes(s.first.reason))
    assert.ok(!JSON.stringify(task).includes(attach.reason))
    assert.doesNotMatch(task.detail ?? '', /456/)
    assert.doesNotMatch(JSON.stringify(task), /NOW|réponds/)
    const detail = await withClientConversation(prisma, s.person, task)
    assert.ok('supportSources' in detail)
    assert.equal(detail.supportSources.sources.length, 2)
    assert.deepEqual(detail.supportSources.sources.flatMap(row => row.summaries).sort(),
      [s.first.reason, attach.reason].sort())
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

db('deleting a ticket leaves a terminal replay claim for every report', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    const second = { ...s.second, action: 'attach' as const, taskId, reason: 'Same symptom' }
    await s.submit(second)
    await f.prisma.task.delete({ where: { id: taskId } })
    assert.deepEqual(await s.submit(s.first), { taskId: null, triage: 'removed' })
    assert.deepEqual(await s.submit(second), { taskId: null, triage: 'removed' })
    assert.equal(await f.prisma.task.count({ where: { boardId: s.board.id } }), 0)
    assert.deepEqual(await listConversationTickets(f.prisma, s.person, s.first.conversationId),
      { hidden: 0, tickets: [] })
  })
})

db('concurrent comparisons require renewed judgement after one create wins', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    const compare = await s.submit({ ...s.second, action: 'compare' })
    assert.deepEqual(compare.candidates, [])
    const second = { ...s.first, ...s.second, comparisonRevision: compare.comparisonRevision, title: 'CSV indisponible' }
    assert.deepEqual(await s.submit({ ...second, comparisonRevision: undefined }), compare)
    const decisions = [s.first, second]
    const results = await Promise.all(decisions.map(s.submit))
    assert.equal(results.filter(r => r.taskId).length, 1, 'only one create may win')
    const loser = results.findIndex(r => !r.taskId)
    const taskId = results.find(r => r.taskId)?.taskId
    assert.ok(taskId)
    assert.equal(results[loser]?.candidates?.[0]?.id, taskId)
    assert.notEqual(results[loser]?.comparisonRevision, decisions[loser]?.comparisonRevision)
    await s.submit({ ...decisions[loser]!, action: 'attach', taskId })
    assert.equal(await f.prisma.task.count({ where: { boardId: s.board.id } }), 1)
    assert.equal(await f.prisma.commsConversationTicket.count({ where: { taskId } }), 2)
  })
})
