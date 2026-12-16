import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { withMetaFixture } from './comms-meta-fixture.js'
import { supportFixture } from './support-triage-fixture.js'
import { listConversationTickets, withClientConversation } from '../src/services/comms/conversation-tickets.js'
import { actor } from './comms-fixture.js'

const db = process.env.DATABASE_URL ? test : test.skip
db('revocation hides the source identifier and refuses the same report on replay', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    const { taskId } = await s.submit(s.first)
    assert.ok(taskId)
    await s.submit({ ...s.second, action: 'attach', taskId, reason: 'Also reproduced on another channel' })
    const id = s.first.conversationId
    const read = () => withClientConversation(f.prisma, s.person, { id: taskId })
    assert.ok(JSON.stringify(await read()).includes(id))
    const project = await f.prisma.project.create({ data: { organizationId: f.organizationId, name: 'Sibling' } })
    const sibling = await f.prisma.team.create({ data: { projectId: project.id, name: 'Sibling' } })
    await f.prisma.teamMember.create({ data: { teamId: sibling.id, userId: f.memberId } })
    const wrongTeam = actor(f.organizationId, f.memberId, sibling.id)
    await assert.rejects(listConversationTickets(f.prisma, wrongTeam, id))
    assert.ok(!JSON.stringify(await withClientConversation(f.prisma, wrongTeam, { id: taskId })).includes(id))
    await f.prisma.commsEndpoint.update({ where: { id: f.facebookEndpointId }, data: { grantRequired: true } })
    await f.prisma.commsEndpointGrant.deleteMany({ where: { endpointId: f.facebookEndpointId } })
    const after = await read()
    assert.ok('supportSources' in after)
    assert.equal(after.supportSources.restricted, 1)
    assert.deepEqual(after.supportSources.sources, [
      { conversationId: s.second.conversationId, channel: 'Harbour Books IG' },
    ])
    assert.ok(!JSON.stringify(after).includes(id))
    assert.ok(!JSON.stringify(after).includes(f.facebookEndpointId))
    await assert.rejects(s.submit(s.first))
    await assert.rejects(listConversationTickets(f.prisma, s.person, id))
  })
})

db('an unrelated ticket, wrong message or destination cannot be selected', async () => {
  await withMetaFixture(async f => {
    const s = await supportFixture(f)
    const other = await f.prisma.task.create({ data: { organizationId: f.organizationId, projectId: s.projectId,
      boardId: s.board.id, title: 'Unrelated' } })
    await assert.rejects(s.submit({ ...s.first, action: 'attach', taskId: other.id }))
    await assert.rejects(s.submit({ ...s.first, messageId: s.second.messageId }))
    await assert.rejects(s.submit({ ...s.first, taskId: randomUUID() }))
    await f.prisma.board.update({ where: { id: s.board.id }, data: { archivedAt: new Date() } })
    await assert.rejects(s.submit(s.first))
  })
})
