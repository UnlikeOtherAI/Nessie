import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { WsEventSchema } from '@nessie/schemas'
import { deliverTicketPriorityNotification, TICKET_PRIORITY_NOTIFY_TOPIC } from '@nessie/team-admin'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('a committed priority survives failed publication; a second reader refetches from its retried event', async t => {
  const db = new PrismaClient()
  const h = await createRouteHarness(db, [(app, deps) => {
    deps.realtimeHub.publishWs = async () => { throw new Error('Transport unavailable') }
    registerTaskRoutes(app, deps)
  }])
  const { taskId, secondMemberId } = h.ids
  const jobs = { topic: TICKET_PRIORITY_NOTIFY_TOPIC, payload: { path: ['taskId'], equals: taskId } }
  t.after(async () => {
    await db.queueJob.deleteMany({ where: jobs })
    await h.close()
    await db.$disconnect()
  })
  const read = async () => {
    const response = await h.app.inject({ method: 'GET', url: `/api/v1/tasks?ids=${taskId}` })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data[0]
  }
  const initial = await read()
  const change = { expectedRevision: initial.updatedAt, expectedPriority: initial.priority, priority: 'urgent' }
  const save = (body: typeof change) => h.app.inject({ method: 'POST', url: `/api/v1/tasks/${taskId}/priority`, payload: body })
  const accepted = await save(change)
  assert.equal(accepted.statusCode, 200, accepted.body)
  const [job, ...duplicates] = await db.queueJob.findMany({ where: jobs })
  assert.ok(job)
  assert.equal(duplicates.length, 0)
  type PublicationTransport = Parameters<typeof deliverTicketPriorityNotification>[0]
  const calls: Array<Parameters<PublicationTransport['publishWs']>> = []
  const transport: PublicationTransport = {
    publishWs: async (scopes, event) => {
      calls.push([scopes, event])
      if (calls.length === 1) throw new Error('Transport unavailable')
      return WsEventSchema.parse({ type: 'event', event: event.event, ts: event.ts, data: event.data })
    },
  }
  await assert.rejects(deliverTicketPriorityNotification(transport, job.payload), /Transport unavailable/)
  await deliverTicketPriorityNotification(transport, job.payload)
  assert.deepEqual(calls[1], calls[0], 'same event key, timestamp, content and audience on retry')
  const [scopes, event] = calls[1]!
  const project = await db.project.findUniqueOrThrow({ where: { id: h.ids.projectId } })
  assert.deepEqual(scopes, [{ kind: 'team', organizationId: h.ids.organizationId, teamId: project.teamId }])
  assert.equal(event.event, 'task.updated')
  assert.deepEqual(event.data, { taskId, status: initial.status })
  assert.equal(event.idempotencyKey, job.idempotencyKey)
  h.as(secondMemberId)
  const refreshed = await read()
  assert.equal(refreshed.priority, 'urgent')
  assert.equal(refreshed.updatedAt, accepted.json().data.updatedAt)
  assert.equal((await save({ ...change, priority: 'low' })).statusCode, 409)
  assert.equal((await save({ expectedRevision: refreshed.updatedAt, expectedPriority: 'urgent', priority: 'low' })).statusCode, 200)
  assert.equal(await db.taskEvent.count({ where: { taskId, eventType: 'priority_changed' } }), 2)
  assert.equal(await db.queueJob.count({ where: jobs }), 2)
})
