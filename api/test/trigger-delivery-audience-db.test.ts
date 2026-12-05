import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'
import { TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'

import { listAgentTriggerActivity } from '../src/services/trigger-activity.js'
import { listTriggerDeliveryHistory } from '../src/services/trigger-history.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a private trigger hides other recipients’ alerts and keeps its history private when shared', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `History audience ${randomUUID()}` } })
  const owner = await prisma.user.create({ data: { displayName: 'History owner' } })
  const colleague = await prisma.user.create({ data: { displayName: 'History colleague' } })
  let eventJobId: string | undefined
  t.after(async () => {
    if (eventJobId) await prisma.queueJob.deleteMany({ where: { id: eventJobId } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, colleague.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: owner.id, role: 'owner' },
    { organizationId: organization.id, userId: colleague.id, role: 'admin' },
  ] })
  const project = await prisma.project.create({ data: { name: 'History', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'History', projectId: project.id } })
  const agent = await prisma.agent.create({ data: {
    name: 'Shared agent', organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  const channel = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id,
    label: 'History', slug: `history-${randomUUID()}`,
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'event',
    enabled: false, status: 'error', config: { createdByUserId: owner.id } } })
  const scope = (viewerUserId: string) => ({ organizationId: organization.id, triggerId: trigger.id, viewerUserId })
  const pendingAlert = await prisma.userAlert.create({ data: { organizationId: organization.id, userId: colleague.id,
    kind: 'trigger_health', eventKey: randomUUID(), triggerId: trigger.id } })
  const ownerAlert = await prisma.userAlert.create({ data: { organizationId: organization.id, userId: owner.id,
    kind: 'trigger_health', eventKey: randomUUID(), triggerId: trigger.id } })
  const alertWhere = (userId: string) => visibleUserAlertWhere({ organizationId: organization.id, userId })
  assert.equal(await prisma.userAlert.count({ where: { id: pendingAlert.id, AND: [alertWhere(colleague.id)] } }), 0)
  assert.equal(await prisma.userAlert.count({ where: { id: ownerAlert.id, AND: [alertWhere(owner.id)] } }), 1)
  assert.equal(await listTriggerDeliveryHistory(prisma, scope(colleague.id), {}), null)

  const seed = { triggerId: trigger.id, source: 'test', dedupeKey: 'old', status: 'failed' as const,
    payload: { receipt: 'private' } }
  let inserted!: () => void
  let release!: () => void
  const held = new Promise<void>(resolve => { inserted = resolve })
  const finish = new Promise<void>(resolve => { release = resolve })
  const writing = prisma.$transaction(async (tx) => {
    const delivery = await tx.agentTriggerDelivery.create({ data: seed })
    const job = await tx.queueJob.create({ data: { topic: 'trigger.event.dispatch', status: 'done', payload: {
      actorContext: { actor: { actorType: 'user', actorId: owner.id }, actionContext: { requestId: randomUUID() },
        tenant: { organizationId: organization.id, teamId: team.id } },
      source: 'test', eventType: 'deal.won', payload: {},
    } } })
    eventJobId = job.id
    inserted()
    await finish
    return { delivery, job }
  })
  try {
    await Promise.race([held, writing])
    // A second connection cannot overtake the event-time audience snapshot.
    await assert.rejects(prisma.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${trigger.id}::uuid
      FOR NO KEY UPDATE NOWAIT`, (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError
      && error.meta?.['code'] === '55P03')
    const [changeLock] = await prisma.$queryRaw<Array<{ acquired: boolean }>>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`trigger-event-audience:${organization.id}`}, 0)) AS acquired
    `
    assert.equal(changeLock?.acquired, false, 'an accepted event must commit before a later ownership change')
  } finally {
    release()
  }
  const { delivery, job } = await writing
  assert.equal(delivery.historyAudience, owner.id)
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id,
    triggerId: trigger.id, triggerDeliveryId: delivery.id, status: 'running' } })

  const shared = await prisma.agentTrigger.update({ where: { id: trigger.id }, data: {
    config: { visibilityRevision: randomUUID() },
  } })
  assert.ok(shared.visibilityChangedAt)
  const acceptedAt = TriggerEventDispatchJobPayloadSchema.parse(job.payload).acceptedAt
  assert.ok(acceptedAt)
  assert.ok(shared.visibilityChangedAt >= new Date(acceptedAt))
  const unproven = await prisma.agentTriggerDelivery.create({ data: { ...seed, dedupeKey: 'unproven' } })
  assert.equal(unproven.historyAudience, null, 'an old writer cannot attach a private body to a new audience')
  await prisma.agentTriggerDelivery.update({ where: { id: delivery.id }, data: { status: 'delivered' } })
  const ownerPage = await listTriggerDeliveryHistory(prisma, scope(owner.id), {})
  assert.deepEqual(ownerPage?.data.map(row => row.payload), [{ receipt: 'private' }])
  const colleaguePage = await listTriggerDeliveryHistory(prisma, scope(colleague.id), {})
  assert.deepEqual(colleaguePage?.data, [])
  const activity = (viewerUserId: string) => listAgentTriggerActivity(prisma, agent.id,
    { authorUserId: null, viewerUserId })
  assert.deepEqual((await activity(owner.id))[0]?.running.map(row => row.runId), [run.id])
  assert.deepEqual((await activity(colleague.id))[0]?.running, [])
  await prisma.run.update({ where: { id: run.id }, data: { status: 'completed' } })
  assert.equal((await activity(owner.id))[0]?.lastOutcome, 'completed')
  assert.equal((await activity(colleague.id))[0]?.lastOutcome, null)
  await assert.rejects(prisma.agentTriggerDelivery.update({ where: { id: delivery.id },
    data: { historyAudience: 'team' } }))
})

databaseTest('an open event keeps its database acceptance time when it is retried', async (t) => {
  const prisma = new PrismaClient()
  let jobId: string | undefined
  t.after(async () => {
    if (jobId) await prisma.queueJob.delete({ where: { id: jobId } })
    await prisma.$disconnect()
  })
  const payload = {
    acceptedAt: '2000-01-01T00:00:00Z', eventType: 'deal.won', payload: {}, source: 'test',
    actorContext: { actor: { actorType: 'user', actorId: randomUUID() },
      tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID() } },
  }
  const job = await prisma.queueJob.create({ data: { topic: 'trigger.event.dispatch', status: 'done', payload } })
  jobId = job.id
  const accepted = TriggerEventDispatchJobPayloadSchema.parse(job.payload).acceptedAt
  assert.ok(accepted)
  assert.notEqual(accepted, payload.acceptedAt)
  const retried = await prisma.queueJob.update({ where: { id: job.id },
    data: { enqueuedAt: new Date('2099-01-01T00:00:00Z'), payload } })
  assert.equal(TriggerEventDispatchJobPayloadSchema.parse(retried.payload).acceptedAt, accepted)
})
