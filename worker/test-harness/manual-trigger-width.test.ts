import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { channel } from 'node:diagnostics_channel'
import { existsSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseScenario } from '@nessie/mock-llm'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.js'

const reply = 'I have received your task.'
const now = () => performance.timeOrigin + performance.now()
type Span = { start: number; end: number }
const begin = (): Span => ({ start: now(), end: 0 })

test('manual Trigger queue throughput to committed replies', { timeout: 600_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const db = new URL(process.env.DATABASE_URL!)
  assert.equal(db.hostname, '127.0.0.1')
  assert.ok(/^\/trigger_width_[a-z0-9_]+$/.test(db.pathname))
  assert.deepEqual([...db.searchParams.keys()], ['connection_limit'])
  const count = Number(process.env.CASE_COUNT ?? 60)
  const width = Number(process.env.CASE_WORKERS)
  assert.ok([3, 6].includes(width) && Number.isInteger(count) && count > 0 && count <= 60)
  const output = process.env.WIDTH_RESULT
  assert.ok(output)
  const scenario = parseScenario({ name: 'trigger-ack', turns: [{ latencyMs: 0, text: reply }] })
  const model = await startRunScopedMockProvider(t, scenario)
  Object.assign(process.env, {
    NESSIE_DB_URL: db.href, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_SERVICE_ID: 'openai',
    NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BACKENDS: '',
    NESSIE_MODEL_API_KEY: 'fixture', NESSIE_EMBEDDING_PROVIDER: 'openai',
    NESSIE_EMBEDDING_BASE_URL: model.url + '/v1', NESSIE_EMBEDDING_API_KEY: 'fixture',
  })
  const { startMockPipeline, seedScope } = await import('./pipeline.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { createAgentTrigger } = await import('@nessie/team-admin')
  const { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const { executeRunJob } = await import('../src/run/execute.js')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  const abort = new AbortController()
  t.after(async () => { abort.abort(); await pipeline.stop() })
  assert.equal(await prisma.organization.count(), 0, 'requires a fresh migrated database')
  const scope = await seedScope(prisma, 'trigger-width', 'member')
  const { agentId, channelId, organizationId, projectId, teamId, userId } = scope
  const tenant = { organizationId, projectId, teamId }
  await prisma.agent.update({ where: { id: agentId }, data: { agentKind: 'shared', visibility: 'team' } })
  await prisma.agentBinding.create({ data: { agentId, channelId } })
  const http = new Map<string, Span>()
  const api = await triggerResourceApi(t, scope, userId, {
    ordinaryManual: true,
    observeHttpBoundary(phase, id) {
      if (phase === 'request') http.set(id, begin())
      else http.get(id)!.end = now()
    },
  })
  const tasks = []
  for (let i = 0; i < count; i++) {
    const thread = await prisma.thread.create({ data: { channelId } })
    const trigger = await createAgentTrigger(prisma, agentId, {
      type: 'scheduled', visibility: 'private', targetChannelId: channelId, targetThreadId: thread.id,
      config: { cron: '0 9 * * *', timezone: 'UTC', prompt: 'Please acknowledge this task.' },
    }, {
      actorContext: AuthorizedActionContextSchema.parse({ actor: { actorId: userId, actorType: 'user' }, tenant,
        actionContext: { requestId: randomUUID() } }),
      launchOrigin: { ...tenant, userId },
    })
    assert.ok(trigger)
    tasks.push({ index: i, threadId: thread.id, triggerId: trigger.id, key: randomUUID() })
  }

  const provider: (Span & { runId: string })[] = []
  const httpStart = channel('http.server.request.start')
  const observeProvider = (message: unknown) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse }
    const runId = request.headers['x-nessie-fixture-run-id']
    if (typeof runId !== 'string') return
    const interval = { ...begin(), runId }
    provider.push(interval)
    response.once('finish', () => { interval.end = now() })
  }
  httpStart.subscribe(observeProvider)
  t.after(() => { httpStart.unsubscribe(observeProvider) })
  const claims: (Span & { runId: string; jobId: string; attempt: number; mainCalls: number })[] = []
  pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    const claim = { ...begin(), runId: payload.runId, jobId: job.id, attempt: job.attempt, mainCalls: 0 }
    claims.push(claim)
    try {
      const { wire } = await model.withRun(payload.runId, scenario, () => executeRunJob(
        pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal },
      ))
      claim.mainCalls = wire.length
    } finally { claim.end = now() }
  }, { concurrency: width, signal: abort.signal })

  if (process.env.WIDTH_FREEZE_PLAN === '1') {
    writeFileSync(output + '.plan', JSON.stringify({ userId, tasks, reply }) + '\n', { flag: 'wx' })
    writeFileSync(output + '.ready', '', { flag: 'wx' })
    const timeout = Date.now() + 30_000
    while (!existsSync(output + '.ack')) {
      assert.ok(Date.now() < timeout, 'independent plan snapshot timeout')
      await sleep(50)
    }
  }
  const batchStart = now()
  const submissions = await Promise.all(tasks.map(task => api.manual(task.triggerId, task.key)))
  const deadline = Date.now() + 480_000
  while (await prisma.queueJob.count({ where: { topic: 'run.execute', status: 'done' } }) < count) {
    assert.ok(Date.now() < deadline, 'run.execute settlement timeout')
    await sleep(100)
  }
  const replies = await prisma.$queryRaw<{
    id: string; threadId: string; runId: string; content: string; committed: Date
  }[]>`SELECT id, thread_id AS "threadId", metadata->>'postedByRunId' AS "runId", content,
           pg_xact_commit_timestamp(xmin) AS committed
      FROM messages WHERE role = 'assistant'`
  assert.equal(replies.length, count)
  const deliveries = await prisma.agentTriggerDelivery.findMany({ include: { run: true } })
  assert.equal(deliveries.length, count)
  assert.equal(await prisma.run.count(), count)
  const jobs = await prisma.queueJob.findMany({ where: { topic: 'run.execute' } })
  assert.equal(jobs.length, count)
  const receipts = tasks.map((task, i) => {
    const response = submissions[i]!
    const delivery = deliveries.find(d => d.triggerId === task.triggerId)!
    assert.equal(delivery.id, JSON.parse(response.body).data.delivery.id)
    assert.equal(delivery.status, 'delivered')
    assert.equal(response.signedEvidence.userId, userId)
    const run = delivery.run!
    assert.equal(run.threadId, task.threadId)
    assert.equal(run.status, 'completed')
    const job = jobs.find(j => j.runId === run.id)!
    const observed = claims.filter(c => c.runId === run.id)
    assert.equal(observed.length, 1)
    assert.equal(job.id, observed[0]!.jobId)
    assert.equal(job.status, 'done')
    assert.equal(observed[0]!.mainCalls, 1)
    const message = replies.find(m => m.runId === run.id)!
    assert.equal(message.threadId, task.threadId)
    assert.equal(message.content, reply)
    return { ...task, requestId: response.requestId, principal: response.signedEvidence.userId,
      deliveryId: delivery.id, deliveryRetries: delivery.retryCount, runId: run.id, jobId: job.id,
      jobAttempt: job.attempt, enqueued: job.enqueuedAt, jobDone: job.completedAt, handler: observed[0],
      provider: provider.filter(p => p.runId === run.id), message }
  })
  assert.ok(receipts.every(r => r.provider.length > 0 && r.provider.every(p => p.end >= p.start)))
  assert.equal(http.size, count)
  assert.ok([...http.values()].every(span => span.end >= span.start))
  const lastCommit = Math.max(...replies.map(m => m.committed.getTime()))
  writeFileSync(output, JSON.stringify({ width, count, batchStart, lastCommit,
    processStart: performance.timeOrigin, verified: now(), http: [...http.values()], receipts }) + '\n')
})
