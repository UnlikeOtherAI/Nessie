import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { discardTicketCommentPublication } from '../src/ticket-publication-cleanup.js'
import { publishApprovedTicketComment } from '../src/ticket-publication-publish.js'
import { reconcilePostedTicketPublication } from '../src/ticket-publication-reconcile.js'
import { hasUnsettledTicketPublications } from '../src/ticket-publication-route-fence.js'
import { assertLiveTicketPublication } from '../src/ticket-publication-authority.js'
import { prepareTicketCommentPublication } from '../src/ticket-publication-stage.js'
import { manageSource, seedApproved } from './ticket-publication-approved-fixture.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('approved screenshot publication posts once, preserves agent authorship and links only the fresh copy', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const result = await publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps)
  assert.deepEqual(s.calls, ['upload', 'comment'])
  assert.equal(s.signals.length, 2)
  for (const signal of s.signals) {
    assert.deepEqual(signal.scopes, [{ kind: 'user', organizationId: s.org.id, userId: s.user.id }])
    assert.equal(signal.input.event, 'approval.resolved')
    assert.equal(JSON.stringify(signal.input).includes(s.original.attachment.id), false)
    assert.equal(JSON.stringify(signal.input).includes(s.thread.id), false)
    assert.equal(JSON.stringify(signal.input).includes(s.assetUrl), false)
  }
  assert.ok(result.comment.body.includes(s.draft.files[0]!.attachmentId))
  assert.equal(result.comment.body.includes(s.original.attachment.id), false)
  const comment = await s.prisma.taskComment.findUniqueOrThrow({ where: { id: result.comment.id } })
  assert.equal(comment.authorAgentId, s.agent.id)
  assert.equal(comment.authorUserId, null)
  const copy = await s.prisma.attachment.findUniqueOrThrow({ where: { id: s.draft.files[0]!.attachmentId } })
  assert.equal(copy.taskId, s.task.id)
  assert.equal(copy.taskCommentId, comment.id)
  assert.equal(copy.executorCommandId, null)
  assert.equal(copy.uploaderId, null)
  const original = await s.prisma.attachment.findUniqueOrThrow({ where: { id: s.original.attachment.id } })
  assert.equal(original.taskId, null)
  assert.equal(original.uploaderId, s.user.id)
  const asset = await s.prisma.taskExternalAsset.findUniqueOrThrow({
    where: { sourceId_externalUrl: { sourceId: s.source.id, externalUrl: s.assetUrl } } })
  assert.equal(asset.attachmentId, copy.id)
  assert.equal(asset.status, 'stored')
  assert.equal((await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: s.draft.publicationId } })).state, 'completed')
  await assert.rejects(publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps))
  assert.deepEqual(s.calls, ['upload', 'comment'])
  assert.equal(await discardTicketCommentPublication(s.prisma, s.files, {
    publicationId: s.draft.publicationId, organizationId: s.org.id, teamId: s.team.id }), false)
})

dbTest('managed publication follows the canonical issue home across a distinct source anchor', async t => {
  const s = await seedApproved(true)
  t.after(s.cleanup)
  assert.ok(s.managedConfig)
  const source = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })
  assert.notEqual(source.projectId, s.task.projectId)
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: {
    linearBoardConfig: { ...s.managedConfig, projectRoutes: s.managedConfig.projectRoutes.map(route => ({
      ...route, externalProjectName: 'Renamed Dev' })) } } })
  await assertLiveTicketPublication(s.prisma, s.draft, { runId: s.receipt.runId })
  const result = await publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps)
  assert.equal(result.projectId, s.task.projectId)
  assert.deepEqual(s.calls, ['upload', 'comment'])
})

dbTest('managed source admission refuses unknown project metadata and malformed configuration', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  await manageSource(s)
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { remoteProjectKnown: false } })
  const deps = { fileService: s.files, encryptionSecret: 'fixture', canOwnerReadOriginal: async () => true }
  await assert.rejects(prepareTicketCommentPublication(s.prisma, s.input, deps))
  assert.equal(await s.prisma.ticketCommentPublication.count({ where: { taskId: s.task.id } }), 0)
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { remoteProjectKnown: true } })
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { linearBoardConfig: { invalid: true } } })
  await assert.rejects(prepareTicketCommentPublication(s.prisma, s.input, deps))
})

dbTest('an unpolled provider project move or unread project closes every new upload or post', async t => {
  for (const change of ['before_upload', 'after_upload', 'unknown_project'] as const) {
    const s = await seedApproved(true)
    t.after(s.cleanup)
    if (change === 'after_upload') {
      const upload = s.adapter.uploadAsset
      s.adapter.uploadAsset = async (ctx, asset) => {
        const result = await upload(ctx, asset)
        s.item.externalProjectId = randomUUID()
        return result
      }
    } else if (change === 'unknown_project') delete s.item.externalProjectId
    else s.item.externalProjectId = randomUUID()
    await assert.rejects(publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps))
    assert.deepEqual(s.calls, change === 'after_upload' ? ['upload'] : [])
    assert.equal(await s.prisma.attachment.count({ where: { id: s.draft.files[0]!.attachmentId } }), 0)
    assert.equal((await s.prisma.ticketCommentPublication.findUniqueOrThrow({
      where: { id: s.draft.publicationId } })).state, 'discarded')
  }
})

dbTest('managed project archival after confirmation settles locally without another provider effect', async t => {
  const s = await seedApproved(true)
  t.after(s.cleanup)
  assert.ok(s.managedConfig)
  const failing = s.prisma.$extends({ query: { taskComment: {
    async upsert() { throw new Error('synthetic local transaction failure') },
  } } }) as unknown as PrismaClient
  await assert.rejects(publishApprovedTicketComment(failing, s.receipt, s.actor, s.deps), /posted to Linear/)
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: {
    linearBoardConfig: { ...s.managedConfig, projectRoutes: s.managedConfig.projectRoutes.map(route => ({
      ...route, archived: true })) } } })
  await assert.rejects(assertLiveTicketPublication(s.prisma, s.draft, { runId: s.receipt.runId }))
  assert.equal(await reconcilePostedTicketPublication(s.prisma, s.files, { publicationId: s.draft.publicationId,
    organizationId: s.org.id, teamId: s.team.id }), true)
  assert.deepEqual(s.calls, ['upload', 'comment'])
})

dbTest('a confirmed receipt reconciles its frozen epoch after an explicit reconnect without provider work', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const failing = s.prisma.$extends({ query: { taskComment: {
    async upsert() { throw new Error('synthetic local transaction failure') },
  } } }) as unknown as PrismaClient
  await assert.rejects(publishApprovedTicketComment(failing, s.receipt, s.actor, s.deps), /posted to Linear/)
  const epoch = await s.prisma.boardSourceAuthorityEpoch.findUniqueOrThrow({ where: { id: s.epoch.id } })
  const next = await s.prisma.boardSourceAuthorityEpoch.create({ data: {
    connectionId: epoch.connectionId, organizationId: epoch.organizationId, teamId: epoch.teamId,
    ownerUserId: epoch.ownerUserId, authorizerOrigin: { actorType: 'user', actorId: s.user.id, effectiveUserId: s.user.id,
      organizationId: s.org.id, teamId: s.team.id },
    accessTokenCiphertext: epoch.accessTokenCiphertext, keyVersion: epoch.keyVersion,
  } })
  await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id },
    data: { currentAuthorityEpochId: next.id } })
  await assert.rejects(assertLiveTicketPublication(s.prisma, s.draft, { runId: s.receipt.runId }))
  assert.equal(await reconcilePostedTicketPublication(s.prisma, s.files, {
    publicationId: s.draft.publicationId, organizationId: s.org.id, teamId: s.team.id }), true)
  assert.deepEqual(s.calls, ['upload', 'comment'])
})

dbTest('lost comment response preserves copies and cannot blindly post again', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  s.adapter.createComment = async () => { s.calls.push('comment'); throw new Error('synthetic ambiguous response') }
  await assert.rejects(publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps),
    /Check Linear before retrying/)
  const row = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: s.draft.publicationId } })
  assert.equal(row.state, 'unknown')
  assert.equal(s.signals.length, 1)
  assert.deepEqual(s.signals[0]!.scopes, [{ kind: 'user', organizationId: s.org.id, userId: s.user.id }])
  assert.equal(await s.prisma.attachment.count({ where: { id: s.draft.files[0]!.attachmentId } }), 1)
  await assert.rejects(publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps))
  assert.deepEqual(s.calls, ['upload', 'comment'])
})

dbTest('destination changed after upload refuses the post and cleans unpublished copies', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const upload = s.adapter.uploadAsset
  s.adapter.uploadAsset = async (ctx, asset) => {
    const result = await upload(ctx, asset)
    await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { externalId: randomUUID() } })
    return result
  }
  await assert.rejects(publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps))
  assert.deepEqual(s.calls, ['upload'])
  assert.equal(await s.prisma.attachment.count({ where: { id: s.draft.files[0]!.attachmentId } }), 0)
  assert.equal(await s.prisma.attachment.count({ where: { id: s.original.attachment.id } }), 1)
  assert.equal((await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: s.draft.publicationId } })).state, 'discarded')
})


dbTest('confirmed Linear post recovers its exact local comment after a failed transaction, even when work ends', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const failing = s.prisma.$extends({ query: { taskComment: {
    async upsert() { throw new Error('synthetic local transaction failure') },
  } } }) as unknown as PrismaClient
  await assert.rejects(publishApprovedTicketComment(failing, s.receipt, s.actor, s.deps), /posted to Linear/)
  assert.deepEqual(s.calls, ['upload', 'comment'])
  const row = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: s.draft.publicationId } })
  assert.equal(row.state, 'posted')
  assert.equal(await hasUnsettledTicketPublications(s.prisma, { organizationId: s.org.id, taskIds: [s.task.id] }), true)
  await s.prisma.run.update({ where: { id: s.receipt.runId }, data: { status: 'completed' } })
  await s.prisma.agentTicketWork.update({ where: { id: s.work.id }, data: { status: 'cancelled', endedAt: new Date(), endedReason: 'left_flow' } })
  await s.prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: new Date() } })
  await assert.rejects(assertLiveTicketPublication(s.prisma, s.draft, { runId: s.receipt.runId }),
    'reconciliation must not reopen a private read or run capability')
  const input = { publicationId: row.id, organizationId: s.org.id, teamId: s.team.id }
  assert.equal(await reconcilePostedTicketPublication(s.prisma, s.files, input), true)
  assert.equal(await reconcilePostedTicketPublication(s.prisma, s.files, input), false)
  assert.deepEqual(s.calls, ['upload', 'comment'], 'recovery never uploads or posts again')
  const completed = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: row.id } })
  assert.equal(completed.state, 'completed')
  const comment = await s.prisma.taskComment.findUniqueOrThrow({ where: { id: completed.commentId! } })
  assert.equal(comment.authorAgentId, s.agent.id)
  assert.equal(comment.authorUserId, null)
  assert.ok(comment.body.includes(s.draft.files[0]!.attachmentId))
  assert.equal(comment.body.includes(s.original.attachment.id), false)
  assert.equal(await s.prisma.taskComment.count({ where: { taskId: s.task.id } }), 1)
  assert.equal(await s.prisma.taskEvent.count({ where: { taskId: s.task.id, eventType: 'comment_added' } }), 1)
  assert.equal(await hasUnsettledTicketPublications(s.prisma, {
    organizationId: s.org.id, taskIds: [s.task.id] }), false)
  assert.equal((await s.prisma.attachment.findUniqueOrThrow({ where: { id: s.original.attachment.id } })).taskId, null)
  const linkedCopy = await s.prisma.attachment.findUniqueOrThrow({
    where: { id: s.draft.files[0]!.attachmentId } })
  assert.equal(linkedCopy.taskCommentId, comment.id)
})

dbTest('confirmed local reconciliation refuses another issue or modified provider receipt and retains its evidence', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const failing = s.prisma.$extends({ query: { taskComment: {
    async upsert() { throw new Error('synthetic local transaction failure') },
  } } }) as unknown as PrismaClient
  await assert.rejects(publishApprovedTicketComment(failing, s.receipt, s.actor, s.deps))
  const row = await s.prisma.ticketCommentPublication.findUniqueOrThrow({ where: { id: s.draft.publicationId } })
  const input = { publicationId: row.id, organizationId: s.org.id, teamId: s.team.id }
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { externalId: randomUUID() } })
  await assert.rejects(reconcilePostedTicketPublication(s.prisma, s.files, input))
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id },
    data: { externalId: s.draft.externalIssueId } })
  const echo = row.providerComment as Record<string, string | null>
  await s.prisma.ticketCommentPublication.update({ where: { id: row.id }, data: { providerComment: { ...echo, body: 'Unapproved content' } } })
  await assert.rejects(reconcilePostedTicketPublication(s.prisma, s.files, input))
  assert.equal(await s.prisma.taskComment.count({ where: { taskId: s.task.id } }), 0)
  assert.equal(await s.prisma.attachment.count({ where: { id: s.draft.files[0]!.attachmentId } }), 1)
  assert.deepEqual(s.calls, ['upload', 'comment'])
})


dbTest('closed destination permissions after a confirmed post do not block its immutable local reconciliation', async t => {
  for (const change of ['archive', 'read_only', 'revoked_connection'] as const) {
    const s = await seedApproved()
    t.after(s.cleanup)
    const failing = s.prisma.$extends({ query: { taskComment: {
      async upsert() { throw new Error('synthetic local transaction failure') },
    } } }) as unknown as PrismaClient
    await assert.rejects(publishApprovedTicketComment(failing, s.receipt, s.actor, s.deps), /posted to Linear/)
    if (change === 'archive') await s.prisma.task.update({ where: { id: s.task.id }, data: { archivedAt: new Date() } })
    else if (change === 'read_only') await s.prisma.boardSource.update({ where: { id: s.source.id }, data: { writeMode: 'read_only' } })
    else await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data: { status: 'revoked' } })
    await assert.rejects(assertLiveTicketPublication(s.prisma, s.draft, { runId: s.receipt.runId }))
    assert.equal(await reconcilePostedTicketPublication(s.prisma, s.files, { publicationId: s.draft.publicationId,
      organizationId: s.org.id, teamId: s.team.id }), true)
    assert.deepEqual(s.calls, ['upload', 'comment'])
    assert.equal(await hasUnsettledTicketPublications(s.prisma, {
      organizationId: s.org.id, taskIds: [s.task.id] }), false)
    if (change === 'archive') assert.ok((await s.prisma.task.findUniqueOrThrow({ where: { id: s.task.id } })).archivedAt)
    else if (change === 'read_only') assert.equal((await s.prisma.boardSource.findUniqueOrThrow({ where: { id: s.source.id } })).writeMode, 'read_only')
    else assert.equal((await s.prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: s.connection.id } })).status, 'revoked')
    await assert.rejects(assertLiveTicketPublication(s.prisma, s.draft, { runId: s.receipt.runId }))
  }
})

dbTest('removing a confirmed publication destination settles without recreating it or exposing copied bytes', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const failing = s.prisma.$extends({ query: { taskComment: {
    async upsert() { throw new Error('synthetic local transaction failure') },
  } } }) as unknown as PrismaClient
  await assert.rejects(publishApprovedTicketComment(failing, s.receipt, s.actor, s.deps))
  await s.prisma.taskExternalLink.delete({ where: { taskId: s.task.id } })
  const input = { publicationId: s.draft.publicationId, organizationId: s.org.id, teamId: s.team.id }
  assert.equal(await reconcilePostedTicketPublication(s.prisma, s.files, input), true)
  assert.equal(await reconcilePostedTicketPublication(s.prisma, s.files, input), false)
  assert.equal(await s.prisma.taskExternalLink.count({ where: { taskId: s.task.id } }), 0)
  assert.equal(await s.prisma.taskComment.count({ where: { taskId: s.task.id } }), 0)
  const copy = await s.prisma.attachment.findUniqueOrThrow({ where: { id: s.draft.files[0]!.attachmentId } })
  assert.equal(copy.taskId, null)
  assert.equal(copy.taskCommentId, null)
  assert.equal(copy.uploaderId, null)
  assert.equal(await hasUnsettledTicketPublications(s.prisma, {
    organizationId: s.org.id, taskIds: [s.task.id] }), false)
  assert.deepEqual(s.calls, ['upload', 'comment'])
})

dbTest('a confirmed provider comment cannot overwrite another ticket through its external identifier', async t => {
  const s = await seedApproved()
  t.after(s.cleanup)
  const other = await s.prisma.task.create({ data: { organizationId: s.org.id,
    projectId: s.project.id, boardId: s.board.id, title: 'Another ticket', purpose: 'Test' } })
  const post = s.adapter.createComment
  s.adapter.createComment = async (...args) => {
    const echo = await post(...args)
    await s.prisma.taskComment.create({ data: { organizationId: s.org.id, taskId: other.id,
      sourceId: s.source.id, externalId: echo.externalId, body: 'Another ticket comment' } })
    return echo
  }
  await assert.rejects(publishApprovedTicketComment(s.prisma, s.receipt, s.actor, s.deps), /posted to Linear/)
  await assert.rejects(reconcilePostedTicketPublication(s.prisma, s.files, {
    publicationId: s.draft.publicationId, organizationId: s.org.id, teamId: s.team.id }))
  const existing = await s.prisma.taskComment.findFirstOrThrow({ where: { taskId: other.id } })
  assert.equal(existing.body, 'Another ticket comment')
  assert.equal(existing.authorAgentId, null)
  assert.equal(await s.prisma.taskComment.count({ where: { taskId: s.task.id } }), 0)
  assert.equal((await s.prisma.attachment.findUniqueOrThrow({ where: {
    id: s.draft.files[0]!.attachmentId } })).taskId, null)
  assert.deepEqual(s.calls, ['upload', 'comment'])
})
