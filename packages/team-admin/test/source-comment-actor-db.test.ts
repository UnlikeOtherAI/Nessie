import assert from 'node:assert/strict'
import test from 'node:test'
import { applyInboundComments } from '../src/board-source-apply-activity.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('newer provider service-account echoes preserve the real Nessie agent and human comment authors', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  for (const kind of ['agent', 'user'] as const) {
    const actor = kind === 'agent' ? { authorAgentId: s.agent.id } : { authorUserId: s.user.id }
    const row = await s.prisma.taskComment.create({ data: { organizationId: s.org.id,
      taskId: s.task.id, ...actor, body: 'Original comment', sourceId: s.source.id, externalId: kind,
      externalUpdatedAt: new Date('2026-10-01T00:00:00Z') } })
    await applyInboundComments(s.prisma, { id: s.source.id, organizationId: s.org.id,
      projectId: s.project.id, provider: 'linear', identityByExternalUserId: new Map([['service-account',
        { userId: s.user.id, agentId: null }]]) }, [{ externalId: kind, issueExternalId: link.externalId,
      author: { externalUserId: 'service-account', displayName: 'Provider service account' },
      body: 'Edited upstream', createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-08T00:00:00Z' }])
    const edited = await s.prisma.taskComment.findUniqueOrThrow({ where: { id: row.id } })
    assert.equal(edited.authorAgentId, kind === 'agent' ? s.agent.id : null)
    assert.equal(edited.authorUserId, kind === 'user' ? s.user.id : null)
    assert.equal(edited.body, 'Edited upstream')
  }
})
