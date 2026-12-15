import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { Pool } from 'pg'
import { PrismaClient } from '@prisma/client'
import { PgQueueProvider, type QueueHandler } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerExecutionEnvironmentRoutes } from '../src/routes/execution-environments.js'
import type { RouteDeps } from '../src/routes/types.js'
import { terminateExecutionEnvironmentInstance } from '../../worker/src/control/execution.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('execution routes coalesce live requests and retry an unverified termination on the owning runner', async (t) => {
  process.env.NESSIE_MODE = 'selfHosted'
  process.env.NESSIE_STORAGE_PROVIDER = 's3'
  process.env.NESSIE_STORAGE_BUCKET = 'unused-test-bucket'
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
  const org = await prisma.organization.create({ data: { name: 'Synthetic execution routing' } })
  const actor = { actor: { actorId: randomUUID(), actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: org.id }, actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
  const app = Fastify()
  registerExecutionEnvironmentRoutes(app, { prisma, requireActorContext: () => actor,
    requireOrgAdmin: () => true } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await pool.end()
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${org.id}`
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.$disconnect()
  })
  const template = await prisma.executionEnvironmentTemplate.create({ data: {
    organizationId: org.id, createdByActorId: actor.actor.actorId, createdByActorType: 'user',
    mode: 'container', provider: 'docker', name: 'Fixture template',
  } })
  const response = await app.inject({ method: 'POST', url: '/api/v1/executors/execution-environment-instances',
    payload: { templateId: template.id } })
  assert.equal(response.statusCode, 202, response.body)
  const id = response.json().data.id as string
  assert.match(id, /^[0-9a-f-]{36}$/)
  // One session-local updatable view keeps the real queue subscriptions restricted to this test's rows.
  await pool.query(`CREATE TEMP VIEW queue_jobs AS SELECT * FROM public.queue_jobs WHERE payload->>'instanceId' = '${id}'`)
  const daemonId = randomUUID()
  const prefix = randomUUID()
  const runner = await prisma.executionRunner.create({ data: {
    organizationId: org.id, label: `${prefix}-docker`, provider: 'docker', heartbeatAt: new Date(), metadata: { dockerDaemonId: daemonId },
  } })
  const runClaim = async (label: string, topic: string, handler?: QueueHandler) => {
    const queue = new PgQueueProvider(pool, { executionRunnerLabelPrefix: label,
      listener: { subscribe: () => () => undefined, close: async () => undefined } })
    const finished = Promise.withResolvers<void>()
    let calls = 0
    const subscription = queue.subscribe(topic, async (job, context) => {
      calls++
      try { await handler?.(job, context); finished.resolve() } catch (error) { finished.reject(error); throw error }
    })
    try {
      // claimNextJob submits its query synchronously before subscribe returns.
      await pool.query('SELECT 1')
      if (handler) await Promise.race([finished.promise, new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('No eligible claim')), 5000).unref()
      })])
    } finally {
      subscription.stop()
      await subscription.done
    }
    return calls
  }
  assert.equal(await runClaim('ineligible', 'execution.environment.allocate'), 0)
  assert.equal((await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `execution-environment:${id}` } })).attempt, 0)
  assert.equal(await runClaim(prefix, 'execution.environment.allocate', async () => {
    await prisma.executionEnvironmentInstance.update({ where: { id }, data: { status: 'ready', startedAt: new Date(Date.now() - 60_000),
      providerInstanceRef: 'synthetic-container', metadata: { runnerLabel: runner.label, dockerDaemonId: daemonId } } })
  }), 1)
  const stop = () => app.inject({ method: 'POST', url: `/api/v1/executors/execution-environment-instances/${id}/terminate` })
  assert.equal((await stop()).statusCode, 202)
  const topic = 'execution.environment.terminate'
  assert.equal(await runClaim('other', topic), 0)
  await runClaim(prefix, topic, async () => {
    assert.equal(await terminateExecutionEnvironmentInstance(prisma, id, {
      commandRunner: async () => { throw new Error('No such container') },
    }), false)
    // UI can see the unverified result before this queue claim has acknowledged.
    assert.equal((await stop()).statusCode, 202)
  })
  assert.equal((await prisma.executionEnvironmentInstance.findUniqueOrThrow({ where: { id } })).status, 'failed')
  const retried = await Promise.all([stop(), stop()])
  assert.deepEqual(retried.map(result => result.statusCode), [202, 202])
  assert.equal(await prisma.queueJob.count({ where: { topic, status: 'pending', payload: { path: ['instanceId'], equals: id } } }), 1)
  const restartedPrefix = randomUUID()
  await prisma.executionRunner.delete({ where: { id: runner.id } })
  await prisma.executionRunner.create({ data: { organizationId: org.id, provider: 'docker',
    label: restartedPrefix + '-docker', heartbeatAt: new Date(), metadata: { dockerDaemonId: daemonId },
  } })
  assert.equal(await runClaim(prefix, topic), 0)
  await runClaim(restartedPrefix, topic, async () => {
    assert.equal(await terminateExecutionEnvironmentInstance(prisma, id, {
      commandRunner: async (program, args) => {
        assert.equal(program, 'docker')
        assert.deepEqual(args, ['rm', '-f', 'synthetic-container'])
        return { stdout: '', stderr: '' }
      },
    }), true)
  })
  assert.equal((await prisma.executionEnvironmentInstance.findUniqueOrThrow({ where: { id } })).status, 'terminated')
  assert.equal(await prisma.executionUsageLedger.count({ where: { instanceId: id, meterType: 'uptime_min' } }), 1)
})
