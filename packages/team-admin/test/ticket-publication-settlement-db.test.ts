import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { seedApproved } from './ticket-publication-approved-fixture.js'
import { publishApprovedTicketComment } from '../src/ticket-publication-publish.js'
import { finishTicketPublicationPost } from '../src/ticket-publication-effects.js'
import { readFrozenPublicationFile } from '../src/ticket-publication-files.js'
import { hasUnsettledTicketPublications } from '../src/ticket-publication-route-fence.js'
import { cleanupTicketCommentPublications } from '../src/ticket-publication-cleanup.js'
import { rehomeLinearTask } from '../src/linear-task-route.js'
import { putLinearBoardConfiguration } from '../src/linear-board-configuration.js'
import { deleteBoardSource } from '../src/board-source-structure.js'
import { lockTicketForWork } from '../src/ticket-work-lock.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const change of ['rehome', 'reconfigure', 'remove_source'] as const) {
  dbTest(`an expired unknown post permits ${change} without reposting, deleting evidence or releasing private copies`, async t => {
    const s = await seedApproved(true)
    if (change === 'reconfigure') {
      // This case requests an organisation-admin configuration change across all three projects.
      // Match the stored native fixture standing to the viewer, rather than bypassing live authority.
      await s.prisma.organizationMember.update({ where: { organizationId_userId: {
        organizationId: s.org.id, userId: s.user.id } }, data: { role: 'admin' } })
    }
    let releaseResponse!: () => void
    let signalPosted!: () => void
    const response = new Promise<void>(resolve => { releaseResponse = resolve })
    const providerPosted = new Promise<void>(resolve => { signalPosted = resolve })
    const originalPost = s.adapter.createComment
    let externalId = ''
    s.adapter.createComment = async (...args) => {
      const echo = await originalPost(...args)
      externalId = echo.externalId
      signalPosted()
      await response
      return echo
    }
    // Hold the provider response while maintenance expires the in-flight attempt.
    const publishing = publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps)
    t.after(async () => { releaseResponse(); await publishing.catch(() => {}); await s.cleanup() })
    await Promise.race([providerPosted, publishing])
    const scope = { organizationId: s.org.id, sourceId: s.source.id }
    assert.equal(await hasUnsettledTicketPublications(s.prisma, scope), true)
    const row = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: s.draft.publicationId } })
    await s.prisma.ticketCommentPublication.update({ where: { id: row.id }, data: { expiresAt: new Date(0) } })
    assert.equal(await hasUnsettledTicketPublications(s.prisma, scope), true)
    await cleanupTicketCommentPublications(s.prisma, s.files)
    assert.equal(await hasUnsettledTicketPublications(s.prisma, scope), false)
    assert.equal((await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: row.id } })).state, 'unknown')
    const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
    const config = s.managedConfig!
    const target = await s.prisma.project.create({ data: { organizationId: s.org.id, teamId: s.team.id, name: 'Sales' } })
    const board = await s.prisma.board.create({ data: { organizationId: s.org.id,
      projectId: target.id, name: 'Sales', position: 0, managedSourceId: s.source.id } })
    const next = { ...config, projectRoutes: config.projectRoutes.map(route => ({
      ...route, projectId: target.id, boardId: board.id })) }
    if (change === 'rehome') {
      await s.prisma.$transaction(async tx => {
        await lockTicketForWork(tx, s.task.id)
        const ids = [s.project.id, target.id].sort()
        await tx.$queryRaw(Prisma.sql`SELECT id FROM projects WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`)
        assert.equal(await rehomeLinearTask(tx, { organizationId: s.org.id, sourceId: s.source.id,
          taskId: s.task.id, config: next, externalProjectId: config.projectRoutes[0]!.externalProjectId,
          providerUserId: null }), true)
      })
    } else if (change === 'reconfigure') {
      const viewer = { organizationId: s.org.id, teamId: s.team.id, userId: s.user.id, isOrganizationAdmin: true }
      await putLinearBoardConfiguration(s.prisma, { sourceId: s.source.id, viewer,
        body: { aggregate: { projectId: source.projectId, boardId: config.aggregateBoardId, name: 'All' },
          fallback: { ...config.fallback, name: 'Uncategorized' }, projectIds: null,
          projectRoutes: next.projectRoutes.map(route => ({ ...route, name: 'Sales' })) },
        description: { states: [{ id: 'todo', name: 'Todo', suggestedCategory: 'todo' }], fields: [], members: [],
          projects: [{ id: config.projectRoutes[0]!.externalProjectId, name: 'Dev', state: 'started', archived: false }] },
        refreshAuthority: async () => ({ viewer, liveUserIds: new Set([s.user.id]) }) })
    } else assert.deepEqual(await deleteBoardSource(s.prisma, source.projectId, source.id), { ok: true })
    if (change !== 'remove_source') {
      assert.equal((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).projectId, target.id)
    }
    await assert.rejects(publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps))
    releaseResponse()
    assert.deepEqual(await publishing, { publishedOnly: true })
    await cleanupTicketCommentPublications(s.prisma, s.files)
    const settled = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: row.id } })
    assert.equal(settled.state, 'completed')
    assert.equal((settled.providerComment as { externalId: string }).externalId, externalId)
    assert.equal(settled.agentId, s.agent.id)
    assert.equal(settled.approvalId, s.receipt.approvalId)
    assert.equal(settled.commentId, null)
    assert.equal(await hasUnsettledTicketPublications(s.prisma, scope), false)
    assert.equal(await s.prisma.taskComment.count({ where: { taskId: s.task.id } }), 0)
    const copy = await s.prisma.attachment.findUniqueOrThrow({ where: { id: s.draft.files[0]!.attachmentId } })
    assert.equal(copy.taskId, null)
    assert.equal(copy.taskCommentId, null)
    assert.equal(copy.uploaderId, null)
    assert.equal(copy.sizeBytes, BigInt(s.draft.files[0]!.sizeBytes))
    assert.equal((await readFrozenPublicationFile(s.files, s.org.id, s.draft.files[0]!)).length,
      s.draft.files[0]!.sizeBytes)
    assert.equal(await s.prisma.attachment.count({ where: { id: s.original.attachment.id } }), 1)
    assert.deepEqual(s.calls, ['upload', 'comment'])
    const completed = s.signals.find(signal => signal.input.idempotencyKey?.includes(':completed:'))
    assert.deepEqual(completed?.scopes, [{ kind: 'user', organizationId: s.org.id, userId: s.user.id }])
    assert.equal(completed?.input.event, 'approval.resolved')
    assert.equal(JSON.stringify(completed).includes(s.draft.files[0]!.attachmentId), false)
    assert.equal(JSON.stringify(completed).includes('login error'), false)
    const retained = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: row.id } })
    assert.deepEqual(retained.providerComment, settled.providerComment)
    await assert.rejects(finishTicketPublicationPost(s.prisma, s.receipt, { kind: 'unknown' }))
  })
}

dbTest('an equivalent provider Markdown echo preserves the approved body and real agent attribution', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const originalPost = s.adapter.createComment
  s.adapter.createComment = async (...args) => {
    const echo = await originalPost(...args)
    return { ...echo, body: echo.body.replace(`![Login](${s.assetUrl})`, `![Login][proof]\n\n[proof]: ${s.assetUrl}`) }
  }
  const result = await publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps)
  const publication = await s.prisma.ticketCommentPublication.findUniqueOrThrow({
    where: { id: s.draft.publicationId } })
  assert.equal(publication.state, 'completed')
  assert.match((publication.providerComment as { body: string }).body, /\[proof\]:/)
  assert.equal('error' in result, false)
  const comment = await s.prisma.taskComment.findUniqueOrThrow({ where: { id: publication.commentId! } })
  assert.equal(comment.authorAgentId, s.agent.id)
  assert.equal(comment.authorUserId, null)
  assert.ok(comment.body.includes(s.draft.files[0]!.attachmentId))
  assert.deepEqual(s.calls, ['upload', 'comment'])
})
