import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { registerTaskCommentRoutes } from '../src/routes/task-comments.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('comment routes: any reader comments, only the author edits or deletes', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskCommentRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const base = `/api/v1/tasks/${h.ids.taskId}/comments`
  const file = await h.upload(h.ids.memberId)

  const created = await h.app.inject({
    method: 'POST', url: base, payload: { body: 'Hello', attachmentIds: [file] },
  })
  assert.equal(created.statusCode, 201, created.body)
  const comment = JSON.parse(created.body).data
  assert.deepEqual(comment.author, { kind: 'user', userId: h.ids.memberId })
  assert.deepEqual(comment.attachments.map((entry: { id: string }) => entry.id), [file])
  // A comment that brings a file counts on both of a card's badges.
  assert.deepEqual(h.published, [
    { event: 'task.activity', data: { taskId: h.ids.taskId, projectId: h.ids.projectId, changes: ['comments', 'files'] } },
  ])

  h.as(h.ids.secondMemberId)
  const listed = JSON.parse((await h.app.inject({ method: 'GET', url: base })).body).data
  assert.equal(listed.total, 1)
  assert.equal(listed.comments[0].viewerCanEdit, false)
  const hijack = await h.app.inject({ method: 'PATCH', url: `${base}/${comment.id}`, payload: { body: 'Mine now' } })
  assert.equal(hijack.statusCode, 403)
  assert.equal(JSON.parse(hijack.body).error.code, 'COMMENT_NOT_AUTHOR')
  assert.equal((await h.app.inject({ method: 'DELETE', url: `${base}/${comment.id}` })).statusCode, 403)

  h.as(h.ids.outsiderId)
  assert.equal((await h.app.inject({ method: 'GET', url: base })).statusCode, 404)
  assert.equal((await h.app.inject({ method: 'POST', url: base, payload: { body: 'Hi' } })).statusCode, 404)

  h.as(h.ids.memberId)
  const edited = await h.app.inject({ method: 'PATCH', url: `${base}/${comment.id}`, payload: { body: 'Edited' } })
  assert.equal(edited.statusCode, 200, edited.body)
  assert.ok(JSON.parse(edited.body).data.editedAt)
  assert.equal((await h.app.inject({ method: 'DELETE', url: `${base}/${comment.id}` })).statusCode, 204)
  assert.deepEqual(h.deletedFiles, [], 'deleting a comment deletes no bytes')
  const kept = await prisma.attachment.findUniqueOrThrow({ where: { id: file } })
  assert.ok(kept.removedAt, 'its file is marked removed instead')
  assert.equal(kept.removedByUserId, h.ids.memberId)
  assert.equal(kept.removedReason, 'Removed with the comment.')
  assert.equal((await h.app.inject({ method: 'DELETE', url: `${base}/${comment.id}` })).statusCode, 404)
  assert.deepEqual(h.published.slice(1).map((event) => (event.data as { changes?: string[] }).changes),
    [['comments'], ['comments', 'files']], 'an edit names comments; a delete also marks the comment\'s files')
  assert.equal(h.published.filter((event) => event.event === 'task.activity').length, 3)

  assert.equal((await h.app.inject({ method: 'GET', url: `${base}?cursor=nope` })).statusCode, 400)
  assert.equal((await h.app.inject({ method: 'GET', url: '/api/v1/tasks/not-a-uuid/comments' })).statusCode, 404)
})

runDatabaseTest('only the authenticated requester can hold ticket work waiting for a computer', async t => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskCommentRoutes], { session: true })
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const { taskId, projectId, organizationId, memberId, secondMemberId } = h.ids
  const team = await prisma.team.findFirstOrThrow({ where: { projectId } })
  const agent = await prisma.agent.create({ data: { name: 'CTO', organizationId, teamId: team.id } })
  const room = await prisma.channel.create({ data: { label: 'CTO', slug: 'cto-' + taskId, projectId,
    organizationId, teamId: team.id } })
  const thread = await prisma.thread.create({ data: { channelId: room.id, agentId: agent.id } })
  const work = await prisma.agentTicketWork.create({ data: { taskId, projectId, organizationId, agentId: agent.id,
    threadId: thread.id, status: 'waiting_machine', startedByUserId: memberId } })
  const hold = () => h.app.inject({ method: 'POST', url: '/api/v1/tasks/' + taskId + '/comments',
    payload: { body: 'Hold merge' } })
  h.as(secondMemberId)
  assert.equal((await hold()).statusCode, 409)
  h.as(memberId)
  const response = await hold()
  assert.equal(response.statusCode, 201, response.body)
  const saved = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  const receipt = saved.deliveryReceipt as { hold: { userId: string; commentId: string } }
  assert.deepEqual([receipt.hold.userId, receipt.hold.commentId], [memberId, response.json().data.id])
  assert.equal(saved.status, 'waiting_machine')
})
