import assert from 'node:assert/strict'
import test from 'node:test'
import { applyInboundComments } from '../src/board-source-apply-activity.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'
import { managedFixture } from './linear-route-lifecycle-fixture.js'
import { reconcileLinearBoardColumns } from '../src/linear-board-columns.js'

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

dbTest('routed comments dispatch only canonical project work and refuse a revoked routed owner', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  const project = await s.prisma.project.create({ data: { organizationId: s.org.id,
    teamId: s.team.id, name: 'Routed sales' } })
  await s.prisma.projectMember.create({ data: { projectId: project.id, userId: s.user.id, role: 'member' } })
  const board = await s.prisma.board.create({ data: { organizationId: s.org.id, projectId: project.id,
    name: 'Routed home', position: 0, managedSourceId: s.source.id } })
  const config = { ...s.config, fallback: { projectId: project.id, boardId: board.id } }
  await s.prisma.$transaction(tx => reconcileLinearBoardColumns(tx, { ...s.source, stateMapping: [] }, config,
    { states: [{ id: 'todo', name: 'Todo', suggestedCategory: 'todo' }], fields: [], members: [] }))
  await s.mutate(config)
  await s.prisma.agentTrigger.update({ where: { id: s.trigger.id }, data: { enabled: false } })
  await s.prisma.agentTrigger.create({ data: { agentId: s.agent.id, type: 'ticket_changed', enabled: true,
    scopeProjectId: project.id, scopeBoardId: board.id, config: { boardId: board.id, onComments: true } } })
  const link = await s.prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId: s.task.id } })
  const source = { id: s.source.id, organizationId: s.org.id, projectId: s.project.id,
    provider: 'linear', identityByExternalUserId: new Map() }
  const comment = { externalId: 'routed-comment', issueExternalId: link.externalId, author: null,
    body: 'Provider update', createdAt: '2026-10-08T00:00:00Z', updatedAt: '2026-10-08T00:00:00Z' }
  assert.deepEqual([...await applyInboundComments(s.prisma, source, [comment])], [s.task.id])
  const event = await s.prisma.taskEvent.findFirstOrThrow({ where: { taskId: s.task.id,
    eventType: 'comment_added' }, orderBy: { createdAt: 'desc' } })
  assert.ok(await s.prisma.queueJob.findUnique({ where: {
    idempotencyKey: `trigger.ticket.dispatch:${event.id}` } }), 'canonical project trigger receives the event')
  await s.prisma.projectMember.delete({ where: { projectId_userId: { projectId: project.id, userId: s.user.id } } })
  await assert.rejects(applyInboundComments(s.prisma, source, [{ ...comment, externalId: 'after-revocation' }]),
    /LINEAR_OWNER_ACCESS_REVOKED/)
  assert.equal(await s.prisma.taskComment.count({ where: { taskId: s.task.id, externalId: 'after-revocation' } }), 0)
})


dbTest('activity authority transport finishes before canonical project locks and rechecks current local standing', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  const { withSourceActivityTask } = await import('../src/board-source-activity-authority.js')
  const { createLinearSourceAuthorityReader } = await import('../src/linear-source-authority-snapshot.js')
  let enter!: () => void
  let resume!: () => void
  const entered = new Promise<void>(resolve => { enter = resolve })
  const resumed = new Promise<void>(resolve => { resume = resolve })
  t.after(() => resume())
  const reader = createLinearSourceAuthorityReader(s.prisma, s.source.id)
  const pending = withSourceActivityTask(s.prisma, s.source, s.task.id, async () => 'applied', async () => {
    enter(); await resumed; return reader()
  })
  await entered
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([s.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${s.project.id}::uuid FOR UPDATE`
      await tx.project.update({ where: { id: s.project.id }, data: { name: 'Unrelated project update' } })
    }), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Project blocked')), 2_000) })])
  } finally { clearTimeout(timer); resume() }
  assert.equal(await pending, 'applied')
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(withSourceActivityTask(s.prisma, s.source, s.task.id, async () => 'forbidden', reader),
    /LINEAR_OWNER_ACCESS_REVOKED/)
})

dbTest('one activity operation reuses only its bounded roster, refreshes standing, and releases delayed proofs', async t => {
  const s = await managedFixture()
  t.after(s.cleanup)
  const { createLinearSourceAuthorityReader } = await import('../src/linear-source-authority-snapshot.js')
  const { withSourceActivityTask } = await import('../src/board-source-activity-authority.js')
  let rosterReads = 0
  const observed = s.prisma.$extends({ query: { teamMember: { async findMany({ args, query }) {
    if (!args.where?.userId) rosterReads += 1
    return query(args)
  } } } }) as unknown as typeof s.prisma
  const reader = createLinearSourceAuthorityReader(observed, s.source.id)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  await reader(); await reader(); await reader()
  assert.equal(rosterReads, 1)
  t.mock.timers.tick(1_001)
  await reader()
  assert.equal(rosterReads, 2)
  let checks = 0
  const delayed = async () => {
    checks += 1
    const proof = await reader()
    if (checks === 1) t.mock.timers.tick(1_001)
    return proof
  }
  assert.equal(await withSourceActivityTask(observed, s.source, s.task.id, async () => 'after-refresh', delayed),
    'after-refresh')
  assert.equal(checks, 2, 'expired proof releases the transaction and refreshes outside locks')
})
