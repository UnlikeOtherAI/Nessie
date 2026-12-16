import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { mapTriggerRecord } from '../src/trigger-core.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Prisma local inference reads match the migrated host table', async () => {
  const db = new PrismaClient()
  try { assert.ok(Array.isArray(await db.localInferenceHost.findMany({ take: 1 }))) }
  finally { await db.$disconnect() }
})

dbTest('terminal scheduled executions count once, reset, and trip atomically under concurrency', async () => {
  const db = new PrismaClient()
  const organization = await db.organization.create({ data: { name: 'Schedule circuit' } })
  let triggerId = ''
  try {
    const project = await db.project.create({ data: { organizationId: organization.id, name: 'Schedule project' } })
    const team = await db.team.create({ data: { name: 'Team', projectId: project.id } })
    const agent = await db.agent.create({ data: { name: 'Reporter', organizationId: organization.id, teamId: team.id } })
    const trigger = await db.agentTrigger.create({ data: {
      agentId: agent.id, type: 'interval', config: { interval_minutes: 15 },
    } })
    triggerId = trigger.id
    const channel = await db.channel.create({ data: {
      organizationId: organization.id, projectId: project.id, teamId: team.id, label: 'Schedule', slug: randomUUID(),
    } })
    const receipt = () => db.agentTriggerDelivery.create({ data: {
      triggerId, launchRevision: trigger.launchRevision, source: 'scheduler', status: 'delivered',
    } })
    const run = async () => {
      const delivery = await receipt()
      const thread = await db.thread.create({ data: { channelId: channel.id } })
      return db.run.create({ data: { agentId: agent.id, threadId: thread.id, triggerId,
        triggerDeliveryId: delivery.id, status: 'running' } })
    }
    const first = await run()
    const fail = (id: string) => db.run.update({ where: { id }, data: { status: 'failed' } })
    const get = async () => mapTriggerRecord(await db.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } }))
    const retry = await db.agentTriggerDelivery.create({ data: { triggerId, launchRevision: trigger.launchRevision,
      source: 'scheduler', status: 'failed', nextRetryAt: new Date(Date.now() + 60_000) } })
    assert.equal((await get()).scheduledFailures?.count, 0)
    await db.agentTriggerDelivery.update({ where: { id: retry.id }, data: { nextRetryAt: null } })
    await db.agentTriggerDelivery.update({ where: { id: retry.id }, data: { status: 'failed' } })
    assert.equal((await get()).scheduledFailures?.count, 1)
    const message = await receipt()
    await db.agentTriggerDelivery.update({ where: { id: message.id }, data: { result: { messageId: randomUUID() } } })
    assert.equal((await get()).scheduledFailures?.count, 0)
    await Promise.all([fail(first.id), fail(first.id), fail(first.id)])
    assert.deepEqual((await get()).scheduledFailures, { count: 1, paused: false, lastError: 'agent_run_failed' })
    const success = await run()
    await db.run.update({ where: { id: success.id }, data: { status: 'completed' } })
    assert.deepEqual((await get()).scheduledFailures, { count: 0, paused: false, lastError: null })

    const runs = await Promise.all([run(), run(), run(), run()])
    await Promise.all(runs.map(row => fail(row.id)))
    const stopped = await get()
    assert.equal(stopped.enabled, false)
    assert.deepEqual(stopped.scheduledFailures, { count: 3, paused: true, lastError: 'agent_run_failed' })
    const jobs = await db.$queryRaw<{ idempotency_key: string }[]>`
      SELECT idempotency_key FROM queue_jobs WHERE idempotency_key LIKE ${'trigger-health:' + triggerId + ':%'}
    `
    assert.deepEqual(jobs.map(row => row.idempotency_key), ['trigger-health:' + triggerId + ':1'])
    await db.agentTrigger.update({ where: { id: triggerId }, data: { status: 'active', enabled: true } })
    assert.deepEqual((await get()).scheduledFailures, { count: 0, paused: false, lastError: null })
    await fail(runs[0]!.id)
    assert.deepEqual((await get()).scheduledFailures, { count: 0, paused: false, lastError: null })
    await db.agentTriggerDelivery.update({ where: { id: retry.id }, data: { status: 'failed', nextRetryAt: null } })
    assert.equal((await get()).scheduledFailures?.count, 0)
  } finally {
    await db.$executeRaw`DELETE FROM queue_jobs WHERE idempotency_key LIKE ${'trigger-health:' + triggerId + ':%'}`
    await db.organization.delete({ where: { id: organization.id } })
    await db.$disconnect()
  }
})

dbTest('scheduled workflow terminal outcomes share the delivery circuit', async () => {
  const db = new PrismaClient()
  const org = await db.organization.create({ data: { name: 'Workflow circuit' } })
  let triggerId = ''
  try {
    const creator = { createdByActorType: 'user', createdByActorId: randomUUID() }
    const template = await db.workflowTemplate.create({ data: { ...creator, organizationId: org.id, name: 'Schedule' } })
    const installation = await db.workflowInstallation.create({ data: { ...creator, organizationId: org.id,
      workflowTemplateId: template.id, workflowTemplateVersion: 1 } })
    const trigger = await db.agentTrigger.create({ data: { workflowInstallationId: installation.id, type: 'interval', config: {} } })
    triggerId = trigger.id
    const terminal = async (status: 'completed' | 'failed') => {
      const delivery = await db.agentTriggerDelivery.create({ data: { triggerId, launchRevision: trigger.launchRevision,
        source: 'scheduler', status: 'delivered' } })
      const run = await db.workflowRun.create({ data: { installationId: installation.id, organizationId: org.id,
        startedByActorType: 'service', startedByActorId: installation.id,
        triggerId, triggerDeliveryId: delivery.id } })
      await db.workflowRun.update({ where: { id: run.id }, data: { status } })
    }
    const get = () => db.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
    await terminal('failed')
    assert.equal((await get()).consecutiveFailures, 1)
    await terminal('completed')
    assert.equal((await get()).consecutiveFailures, 0)
    await terminal('failed')
    await terminal('failed')
    await terminal('failed')
    assert.equal((await get()).healthReason, 'consecutive_failures')
    assert.equal((await get()).lastScheduledFailure, 'workflow_run_failed')
  } finally {
    await db.$executeRaw`DELETE FROM queue_jobs WHERE idempotency_key LIKE ${'trigger-health:' + triggerId + ':%'}`
    await db.organization.delete({ where: { id: org.id } })
    await db.$disconnect()
  }
})
