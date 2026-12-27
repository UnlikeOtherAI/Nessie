import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { TicketActivityPageSchema } from '@nessie/schemas'

import { registerTicketHistoryRoutes } from '../src/routes/ticket-history.js'
import { createRouteHarness } from './task-activity-route-harness.js'

/**
 * `GET /api/v1/tasks/:taskId/activity` over HTTP (docs/standards/history-reads.md):
 * the browser's Activity tab reads the page the shared function builds, a
 * cursor it did not return is a client error, and a ticket the signed-in
 * person may not read answers exactly as a ticket that does not exist.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('a ticket’s history route pages the journal, pages on its own cursor, and refuses alike for a missing and a hidden ticket', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTicketHistoryRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const url = `/api/v1/tasks/${h.ids.taskId}/activity`
  const base = Date.UTC(2026, 11, 1, 9)
  for (const [index, eventType] of ['created', 'priority_changed', 'detail_edited', 'comment_added'].entries()) {
    await prisma.taskEvent.create({ data: { taskId: h.ids.taskId, eventType,
      payload: eventType === 'created' ? { by: h.ids.memberId, origin: { kind: 'session' }, boardId: null, columnId: null } : {},
      createdAt: new Date(base + index * 60_000) } })
  }
  // A run's own row on the same ticket is never ticket activity.
  await prisma.taskEvent.create({ data: { taskId: h.ids.taskId, eventType: 'run.timing', payload: { stage: 'think' },
    createdAt: new Date(base + 9 * 60_000) } })

  const read = async (suffix = '') => {
    const response = await h.app.inject({ method: 'GET', url: `${url}${suffix}` })
    return { response, body: response.statusCode === 200 ? TicketActivityPageSchema.parse(response.json().data) : null }
  }
  const first = await read('?limit=2')
  assert.equal(first.response.statusCode, 200, first.response.body)
  assert.deepEqual([first.body!.end, first.body!.more, first.body!.entries.map((entry) => entry.kind)], ['page', true, ['comment_added', 'description_edited']])
  assert.equal(first.body!.retention.kind, 'with_thing')
  const second = await read(`?limit=2&before=${encodeURIComponent(first.body!.next!)}`)
  assert.equal(second.response.statusCode, 200, second.response.body)
  assert.deepEqual(
    [second.body!.end, second.body!.more, second.body!.next, second.body!.entries.map((entry) => entry.kind)],
    ['history', false, null, ['priority_changed', 'created']],
  )

  // A cursor is only ever one this read returned.
  // Not the shape of a cursor: the contract refuses it. The shape of one that names no moment: the read does.
  const badCursor = await h.app.inject({ method: 'GET', url: `${url}?before=garbage` })
  assert.equal(badCursor.statusCode, 400)
  assert.equal(badCursor.json().error.code, 'VALIDATION_ERROR')
  const impossible = await h.app.inject({ method: 'GET',
    url: `${url}?before=2026-13-45T25:61:61.000Z_00000000-0000-4000-8000-000000000000` })
  assert.equal(impossible.statusCode, 400)
  assert.equal(impossible.json().error.code, 'CURSOR_INVALID')
  // A limit outside the contract is a client error too, before anything is read.
  assert.equal((await h.app.inject({ method: 'GET', url: `${url}?limit=0` })).statusCode, 400)
  assert.equal((await h.app.inject({ method: 'GET', url: `${url}?limit=51` })).statusCode, 400)

  // Somebody outside the project, and a ticket that does not exist: the same answer.
  h.as(h.ids.outsiderId)
  const hidden = await h.app.inject({ method: 'GET', url })
  const missing = await h.app.inject({ method: 'GET', url: '/api/v1/tasks/00000000-0000-4000-8000-000000000001/activity' })
  const malformed = await h.app.inject({ method: 'GET', url: '/api/v1/tasks/not-a-ticket/activity' })
  for (const response of [hidden, missing, malformed]) {
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'NOT_FOUND')
    assert.equal(response.json().error.message, 'Task not found')
  }
  assert.equal(hidden.body, missing.body)
  // A member of the project reads it; the second member too.
  h.as(h.ids.secondMemberId)
  assert.equal((await read()).response.statusCode, 200)
})

runDatabaseTest('the route projects a private agent as its owner and never names the agent', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTicketHistoryRoutes])
  t.after(async () => {
    await prisma.agent.deleteMany({ where: { organizationId: h.ids.organizationId } })
    await h.close()
    await prisma.$disconnect()
  })
  const projectRow = await prisma.project.findUniqueOrThrow({ where: { id: h.ids.projectId } })
  const privateAgent = await prisma.agent.create({ data: { name: `ivo-${randomUUID()}`,
    organizationId: h.ids.organizationId, projectId: h.ids.projectId, teamId: projectRow.teamId,
    visibility: 'private', ownerUserId: h.ids.secondMemberId } })
  const comment = await prisma.taskComment.create({ data: { organizationId: h.ids.organizationId, taskId: h.ids.taskId,
    authorAgentId: privateAgent.id, body: 'done' } })
  await prisma.taskEvent.create({ data: { taskId: h.ids.taskId, eventType: 'comment_added',
    payload: { by: `agent:${privateAgent.id}`, commentId: comment.id } } })

  const response = await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${h.ids.taskId}/activity` })
  assert.equal(response.statusCode, 200, response.body)
  const page = TicketActivityPageSchema.parse(response.json().data)
  assert.equal(page.entries[0]!.actor.kind, 'delegated')
  assert.deepEqual(page.entries[0]!.actor, { kind: 'delegated', owner: { userId: h.ids.secondMemberId, name: 'second' } })
  assert.equal(response.body.includes(privateAgent.id), false, 'the private agent is never named to another member')

  const timeline = await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${h.ids.taskId}/activity?timeline=1` })
  assert.deepEqual(TicketActivityPageSchema.parse(timeline.json().data).entries[0]?.actor, page.entries[0]!.actor)
  assert.ok(!timeline.body.includes(privateAgent.name) && !timeline.body.includes(privateAgent.id))

  // A change about a comment that is no longer on the ticket ends the history there.
  await prisma.taskComment.delete({ where: { id: comment.id } })
  const stopped = TicketActivityPageSchema.parse((await h.app.inject({ method: 'GET',
    url: `/api/v1/tasks/${h.ids.taskId}/activity` })).json().data)
  assert.deepEqual([stopped.end, stopped.entries], ['unavailable', []])
})

runDatabaseTest('chat timelines show current visible comments only and keep the same access gate', async t => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTicketHistoryRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const { taskId, organizationId, memberId } = h.ids
  const url = `/api/v1/tasks/${taskId}/activity`
  const read = (suffix = '?timeline=1') => h.app.inject({ method: 'GET', url: url + suffix })
  const comment = await prisma.taskComment.create({ data: {
    taskId, organizationId, authorUserId: memberId, body: 'Current finding',
  } })
  await prisma.taskEvent.create({ data: { taskId, eventType: 'comment_added',
    payload: { by: memberId, commentId: comment.id, body: 'Never expose this stale body' } } })
  const page = await read()
  assert.equal(page.statusCode, 200, page.body)
  assert.equal(TicketActivityPageSchema.parse(page.json().data).entries[0]?.comment, 'Current finding')
  assert.ok(!page.body.includes('stale body'))
  assert.ok(!(await read('')).body.includes('Current finding'))
  h.as(h.ids.outsiderId)
  assert.equal((await read()).statusCode, 404)
  h.as(memberId)
  await prisma.taskComment.update({ where: { id: comment.id }, data: { deletedAt: new Date() } })
  const removed = await read()
  assert.equal(removed.statusCode, 200)
  assert.ok(!removed.body.includes('Current finding'))
})
