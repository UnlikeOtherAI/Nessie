import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'
import { QueueRetryAfterError } from '@nessie/runtime'
import { deliverClientTaskReminder, enqueueClientTaskReminder, seedDefaultBoard } from '@nessie/team-admin'
import { ClientTaskChangeSchema, ClientTaskCreateSchema, decodeKeysetCursor, type AuthorizedActionContext } from '@nessie/schemas'
import { createClientTaskService } from '../src/services/comms/client-tasks.js'
import { listUserAlerts } from '../src/services/alerts.js'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const origin = { kind: 'session' } as const

async function taskWorld(t: test.TestContext) {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `Client task QA ${randomUUID()}` } })
  const user = await prisma.user.create({ data: { displayName: 'Synthetic colleague' } })
  const other = await prisma.user.create({ data: { displayName: 'Synthetic other team' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Synthetic project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Synthetic team' } })
  const foreignTeam = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.organizationMember.createMany({ data: [user, other].map(person => ({
    organizationId: org.id, userId: person.id, role: 'member' as const })) })
  await prisma.teamMember.createMany({ data: [{ teamId: team.id, userId: user.id, role: 'member' },
    { teamId: foreignTeam.id, userId: other.id, role: 'member' }] })
  const taskIds: string[] = []
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { topic: 'client-task.reminder',
      idempotencyKey: { in: taskIds.flatMap(id => [1, 2, 3, 4].map(version => `client-task-reminder:${id}:${version}`)) } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } })
    await prisma.$disconnect()
  })
  const actor = { actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), teamId: team.id, purpose: 'test' } } as AuthorizedActionContext
  let visible = true
  const crm = { list: async (_actor: unknown, _kind: unknown, query: { cursor?: string }) => {
    assert.equal(query.cursor, 'opaque-next-search-page')
    return { records: [], scopes: [{ status: 'ready' }], nextCursor: 'next-search-page' }
  }, get: async (_actor: unknown, _scope: unknown, id: string) => {
    if (!visible || id !== 'synthetic-prospect') throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
    return { record: { displayName: 'Synthetic Prospect Ltd' } }
  } }
  const deps = { prisma, config: { integrations: { deepCrmMcpUrl: '' } },
    encryptionKeyRing: 'ci-test-dedicated-encryption-root-material' } as unknown as RouteDeps
  const service = createClientTaskService(deps, crm as never)
  const clientReference = { provider: 'deepcrm' as const, teamId: team.id, objectId: 'company',
    recordId: 'synthetic-prospect' }
  const dueDate = '2026-11-03T10:00:00.000Z'
  const remindAt = '2026-11-03T09:30:00.000Z'
  const input = { title: 'Prepare a tailored message for Synthetic Prospect', clientReference,
    assigneeUserId: user.id, dueDate, remindAt }
  return { prisma, org, user, other, project, team, foreignTeam, taskIds, actor, deps, crm, service,
    dueDate, remindAt, input, hideRecord: () => { visible = false } }
}

dbTest('client next steps persist one Task, exact reminder timing, reason history and stale-job fencing', async t => {
  const { prisma, org, user, other, project, team, foreignTeam, taskIds, actor, service, dueDate, remindAt, input, hideRecord } = await taskWorld(t)
  assert.equal((await service.search(actor, { query: 'Synthetic', kind: 'business',
    cursor: 'opaque-next-search-page' })).nextCursor, 'next-search-page')
  await assert.rejects(async () => service.people({ ...actor, tenant: { organizationId: org.id } }),
    /CLIENT_TASK_NOT_FOUND/)
  const id = randomUUID(); taskIds.push(id)
  const created = await service.create(actor, input, id, origin)
  assert.equal(created.task.id, id)
  assert.equal(created.task.projectId, null, 'no ambient project narrowing')
  assert.equal(created.task.dueDate, dueDate)
  assert.equal(created.task.remindAt, remindAt, 'reminder and due time are independent')
  assert.equal((await service.create(actor, input, id, origin)).task.id, id, 'tool-call replay returns the same task')
  assert.equal(await prisma.task.count({ where: { id } }), 1)
  const queue = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `client-task-reminder:${id}:1` } })
  assert.deepEqual(queue.payload, { taskId: id, generation: 1 })
  assert.equal(queue.enqueuedAt.getTime(), new Date(remindAt).getTime())
  await assert.rejects(deliverClientTaskReminder(prisma, { taskId: id, generation: 1 },
    new Date('2026-11-03T09:29:59Z')), error => error instanceof QueueRetryAfterError && error.delayMs === 1000)
  const moved = await service.change(actor, id, { action: 'reschedule', dueDate: '2026-11-05T10:00:00Z',
    remindAt: '2026-11-05T09:45:00Z', reason: 'Waiting for the venue contact' }, origin)
  assert.equal(moved.task.remindAt, '2026-11-05T09:45:00.000Z')
  assert.equal(await deliverClientTaskReminder(prisma, { taskId: id, generation: 1 }, new Date('2026-11-06T00:00:00Z')), false)
  assert.ok(await prisma.queueJob.findUnique({ where: { id: queue.id } }), 'superseded receipt remains durable')
  assert.equal(await deliverClientTaskReminder(prisma, { taskId: id, generation: 2 }, new Date('2026-11-06T00:00:00Z')), true)
  await deliverClientTaskReminder(prisma, { taskId: id, generation: 2 }, new Date('2026-11-06T00:00:00Z'))
  assert.equal(await prisma.userAlert.count({ where: { taskId: id, kind: 'task_due' } }), 1)
  const history = moved.history.find(event => event.eventType === 'schedule_changed')
  assert.equal((history?.payload as { reason?: string }).reason, 'Waiting for the venue contact')
  await service.change(actor, id, { action: 'cancel' }, origin)
  assert.equal(await deliverClientTaskReminder(prisma, { taskId: id, generation: 2 }, new Date('2026-11-07T00:00:00Z')), false)
  assert.equal(await prisma.userAlert.count({ where: { taskId: id, AND: [visibleUserAlertWhere({
    organizationId: org.id, userId: user.id, teamId: team.id })] } }), 0, 'cancelled task reminder is hidden')
  const cancelled = await service.read(actor, id)
  assert.equal(cancelled.task.status, 'cancelled')
  assert.equal((await service.list(actor, { assignee: 'me', state: 'history' })).items.length, 1)
  assert.equal((await service.list(actor, { assignee: 'me', state: 'open' })).items.length, 0)
  const second = randomUUID(); taskIds.push(second)
  await service.create(actor, { ...input, dueDate: '2026-01-01T00:00:00Z', remindAt: null }, second, origin)
  assert.equal((await service.list(actor, { assignee: 'me', state: 'overdue' })).items[0]?.task.id, second)
  assert.equal((await service.list(actor, { assignee: other.id, state: 'open' })).items.length, 0)
  await assert.rejects(service.create(actor, { ...input, assigneeUserId: other.id }, randomUUID(), origin),
    /CLIENT_TASK_ASSIGNEE_NOT_IN_TEAM/)
  await assert.rejects(service.read({ ...actor, tenant: { ...actor.tenant, teamId: foreignTeam.id } }, second),
    /CLIENT_TASK_NOT_FOUND/)
  const shifted = await service.change(actor, second, { action: 'reschedule',
    dueDate: '2027-01-01T10:00:00Z', remindAt: '2027-01-01T09:30:00Z' }, origin)
  assert.equal(shifted.task.remindAt, '2027-01-01T09:30:00.000Z')
  const preserved = await service.change(actor, second, { action: 'reschedule',
    dueDate: '2027-01-08T10:00:00Z' }, origin)
  assert.equal(preserved.task.remindAt, '2027-01-08T09:30:00.000Z', 'omitted reminder retains its 30-minute lead')
  await service.change(actor, second, { action: 'complete' }, origin)
  assert.equal((await service.read(actor, second)).task.status, 'done')
  assert.equal(await deliverClientTaskReminder(prisma, { taskId: second, generation: 2 },
    new Date('2028-01-01T00:00:00Z')), false)

  await prisma.$transaction(tx => seedDefaultBoard(tx, { id: project.id, organizationId: org.id }))
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'member' } })
  const projectTaskId = randomUUID(); taskIds.push(projectTaskId)
  const projectTask = await service.create(actor, { ...input, dueDate: '2020-01-01T10:00:00Z', remindAt: null }, projectTaskId, origin, project.id)
  assert.equal(projectTask.task.projectId, project.id)
  assert.ok((await service.list(actor, { assignee: 'me', state: 'open' })).items.some(item => item.task.id === projectTaskId),
    'selected-team Tasks home includes the admitted project task')
  await prisma.teamMember.create({ data: { teamId: team.id, userId: other.id, role: 'member' } })
  const outsider = { ...actor, actor: { ...actor.actor, actorId: other.id } }
  await assert.rejects(service.read(outsider, projectTaskId), /CLIENT_TASK_NOT_FOUND/)
  await assert.rejects(service.change(outsider, projectTaskId, { action: 'cancel' }, origin), /CLIENT_TASK_NOT_FOUND/)
  await service.change(actor, projectTaskId, { action: 'cancel' }, origin)

  const outsiderHistory = await service.list(outsider, { assignee: 'all', state: 'history', limit: 1 })
  assert.equal(outsiderHistory.items.length, 1, 'hidden project work does not occupy a page slot')
  const outsiderCursor = decodeKeysetCursor(outsiderHistory.meta.nextCursor ?? undefined)
  assert.ok(outsiderCursor)
  assert.notEqual(outsiderCursor.id, projectTaskId)
  assert.notEqual(outsiderCursor.createdAt.toISOString(), '2020-01-01T10:00:00.000Z')
  assert.equal(JSON.stringify(outsiderHistory).includes(projectTaskId), false,
    'the hidden project task and its earlier date cannot enter a visible cursor')

  const privateAlertTask = randomUUID(); taskIds.push(privateAlertTask)
  const pastReminder = new Date(Date.now() - 10_000).toISOString()
  await service.create(actor, { ...input, title: 'Private task wording must stay off the bell',
    dueDate: pastReminder, remindAt: pastReminder }, privateAlertTask, origin)
  assert.equal(await deliverClientTaskReminder(prisma, { taskId: privateAlertTask, generation: 1 }), true)
  await prisma.task.update({ where: { id: privateAlertTask }, data: { status: 'failed' } })
  assert.equal(await prisma.userAlert.count({ where: { taskId: privateAlertTask, AND: [visibleUserAlertWhere({
    organizationId: org.id, userId: user.id, teamId: team.id })] } }), 0,
  'a delivered reminder disappears when canonical Task work fails')
  assert.equal(await deliverClientTaskReminder(prisma, { taskId: privateAlertTask, generation: 1 }), false)
  await prisma.task.update({ where: { id: privateAlertTask }, data: { status: 'assigned' } })
  hideRecord()
  const bell = await listUserAlerts(prisma, { organizationId: org.id, userId: user.id, teamId: team.id,
    currentTeamIds: [team.id] })
  assert.ok(bell.data.some(alert => alert.taskId === privateAlertTask && alert.kind === 'task_due'))
  assert.equal(JSON.stringify(bell).includes('Private task wording'), false)
  assert.equal(JSON.stringify(bell).includes('Synthetic Prospect Ltd'), false,
    'bell hydration contains only the generic alert and stable Task reference after CRM access revocation')
  assert.equal((await service.list(actor, { assignee: 'all', state: 'open' })).items.length, 0)
  await assert.rejects(service.read(actor, second), /CRM_RECORD_NOT_FOUND/)
})

dbTest('concurrent task creation and cancellation fence duplicate reminders', async t => {
  const { prisma, taskIds, actor, deps, crm, service, input } = await taskWorld(t)
  const raceId = randomUUID(); taskIds.push(raceId)
  let reached = 0
  let release!: () => void
  const barrier = new Promise<void>(resolve => { release = resolve })
  const racedClient = prisma.$extends({ query: { task: { async findUnique({ args, query }) {
    const result = await query(args)
    if (args.where.id === raceId && !result) {
      reached += 1
      if (reached === 2) release()
      await barrier
    }
    return result
  } } } })
  const raced = createClientTaskService({ ...deps, prisma: racedClient } as unknown as RouteDeps, crm as never)
  const copies = await Promise.all([raced.create(actor, input, raceId, origin),
    raced.create(actor, input, raceId, origin)])
  assert.equal(reached, 2, 'both creations observed absence before either insert')
  assert.equal(copies[0].task.id, copies[1].task.id)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `client-task-reminder:${raceId}:1` } }), 1)
  const overlapping = await Promise.allSettled([
    service.change(actor, raceId, { action: 'reschedule', dueDate: '2027-02-01T10:00:00Z' }, origin),
    service.change(actor, raceId, { action: 'cancel', reason: 'Prospect declined' }, origin),
  ])
  assert.equal(overlapping[1].status, 'fulfilled')
  assert.equal((await service.read(actor, raceId)).task.status, 'cancelled')
  await assert.rejects(service.change(actor, raceId, { action: 'reschedule', dueDate: '2027-02-02T10:00:00Z' }, origin),
    /CLIENT_TASK_ALREADY_CLOSED/)
  const raceState = await prisma.task.findUniqueOrThrow({ where: { id: raceId } })
  assert.equal(await deliverClientTaskReminder(prisma, { taskId: raceId, generation: raceState.reminderGeneration },
    new Date('2028-01-01T00:00:00Z')), false)
})

dbTest('task reminders retain local offsets and all 205 open tasks remain reachable', async t => {
  const { prisma, org, team, user, actor, service, taskIds, input } = await taskWorld(t)
  const zonedId = randomUUID(); taskIds.push(zonedId)
  const summer = await service.create(actor, { ...input, dueDate: '2027-07-03T10:00:00+01:00',
    remindAt: '2027-07-03T09:30:00+01:00' }, zonedId, origin)
  assert.equal(summer.task.dueDate, '2027-07-03T09:00:00.000Z')
  assert.equal(summer.task.remindAt, '2027-07-03T08:30:00.000Z')
  const winter = await service.change(actor, zonedId, { action: 'reschedule',
    dueDate: '2027-11-03T10:00:00+00:00' }, origin)
  assert.equal(winter.task.dueDate, '2027-11-03T10:00:00.000Z')
  assert.equal(winter.task.remindAt, '2027-11-03T09:30:00.000Z',
    'explicit London offsets cross DST while preserving the reminder lead')
  await service.change(actor, zonedId, { action: 'cancel' }, origin)

  const pagedIds = Array.from({ length: 205 }, () => randomUUID())
  await prisma.task.createMany({ data: pagedIds.map(id => ({ id, organizationId: org.id, teamId: team.id,
    title: 'Synthetic pagination action', clientReference: input.clientReference, status: 'assigned', assigneeUserId: user.id,
    dueDate: new Date('2026-01-01T10:00:00Z') })) })
  let cursor: string | undefined
  const visited: string[] = []
  do {
    const page = await service.list(actor, { assignee: 'me', state: 'open', limit: 25, ...(cursor ? { cursor } : {}) })
    visited.push(...page.items.map(item => item.task.id))
    cursor = page.meta.nextCursor ?? undefined
  } while (cursor)
  assert.equal(visited.length, 205)
  assert.equal(new Set(visited).size, 205, 'all cursor pages remain reachable without duplicates')
  assert.deepEqual(new Set(visited), new Set(pagedIds))
})

test('task dates require explicit offsets; reasons stay optional and rescheduling requires a date', () => {
  assert.equal(ClientTaskChangeSchema.safeParse({ action: 'cancel' }).success, true)
  assert.equal(ClientTaskChangeSchema.safeParse({ action: 'complete' }).success, true)
  assert.equal(ClientTaskChangeSchema.safeParse({ action: 'reschedule' }).success, false)
  assert.equal(ClientTaskChangeSchema.safeParse({ action: 'reschedule', dueDate: '2026-11-01T09:00:00' }).success, false)
  assert.equal(ClientTaskChangeSchema.safeParse({ action: 'reschedule', dueDate: '2026-10-25T09:00:00+00:00' }).success, true)
  assert.equal(ClientTaskCreateSchema.safeParse({ title: 'Call', assigneeUserId: randomUUID(),
    clientReference: { provider: 'deepcrm', teamId: randomUUID(), objectId: 'company', recordId: 'synthetic' },
    dueDate: '2026-10-24T09:00:00+01:00', remindAt: '2026-10-24T08:30:00+01:00' }).success, true)
})

dbTest('a reminder queued inside an ageing transaction becomes eligible at the exact database deadline', async t => {
  const prisma = new PrismaClient()
  const delayedId = randomUUID()
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: `client-task-reminder:${delayedId}:1` } })
    await prisma.$disconnect()
  })
  const [clock] = await prisma.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`
  const exact = new Date(clock!.now.getTime() + 2000)
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_sleep(0.7)`
    await enqueueClientTaskReminder(tx, { id: delayedId, remindAt: exact, reminderGeneration: 1 })
  })
  const timed = await prisma.queueJob.findFirstOrThrow({ where: {
    idempotencyKey: `client-task-reminder:${delayedId}:1` } })
  assert.equal(timed.enqueuedAt.getTime(), exact.getTime(), 'transaction age cannot advance the stored deadline')
  const [early] = await prisma.$queryRaw<{ eligible: boolean }[]>`
    SELECT enqueued_at <= clock_timestamp() AS eligible FROM queue_jobs WHERE id = ${timed.id}::uuid`
  assert.equal(early!.eligible, false, 'the actual queue predicate cannot claim a delayed transaction early')
  await prisma.$executeRaw`SELECT pg_sleep(1.5)`
  const [due] = await prisma.$queryRaw<{ eligible: boolean }[]>`
    SELECT enqueued_at <= clock_timestamp() AS eligible FROM queue_jobs WHERE id = ${timed.id}::uuid`
  assert.equal(due!.eligible, true, 'the same durable receipt becomes eligible at its actual time')
})
