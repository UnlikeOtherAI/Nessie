import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { parseScenario } from '@nessie/mock-llm'
import { runPermissionBatch } from '../../scripts/agent-permissions/run-permission-batch.mjs'
import { summarizePermissionOverlap } from '../../scripts/agent-permissions/permission-joint-measurement.mjs'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.ts'

const output = process.env.ORDINARY_CHAT_OUTPUT
const save = (name, value) => writeFileSync(output + '/' + name + '.json', JSON.stringify(value) + '\n', { flag: 'wx' })
const event = row => appendFileSync(output + '/events.ndjson', JSON.stringify(row) + '\n')
const entries = [['01.02', 'http', 'reply-thread'], ['01.07', 'worker', 'channel'], ['01.07', 'mcp', 'channel']]

test('signed ordinary conversations read their assigned page', { timeout: 900_000 }, async t => {
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const database = new URL(process.env.DATABASE_URL)
  assert.equal(database.protocol, 'postgresql:')
  assert.equal(database.hostname, '127.0.0.1')
  assert.equal(database.username, 'postgres')
  assert.equal(database.pathname, '/ordinary_chat_wide_test')
  assert.equal(database.search, '?connection_limit=12&pool_timeout=120')
  const width = Number(process.env.ORDINARY_CHAT_WIDTH)
  assert.ok(Number.isSafeInteger(width) && width >= 1 && width <= 100)
  const base = parseScenario({ name: 'ordinary-chat', turns: [{ text: 'Done.' }] })
  const model = await startRunScopedMockProvider(t, base)
  Object.assign(process.env, { NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_API_KEY: 'synthetic-ordinary-chat' })
  const { startMockPipeline } = await import('./pipeline.ts')
  const { createServerContext } = await import('../../api/src/lib/server-context.ts')
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.ts')
  const { createSignedChatBulkEntry } = await import('./signed-chat-bulk-entry.ts')
  const { executeRunJob } = await import('../src/run/execute.ts')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const pipeline = await startMockPipeline({ workers: 0 })
  const server = createServerContext()
  const { prisma } = pipeline
  assert.equal(await prisma.organization.count(), 0)
  const cases = []
  const byThread = new Map()
  const requests = []
  const jobs = []
  for (let index = 0; index < width; index++) {
    const id = randomUUID()
    const marker = 'Assigned sample ' + randomUUID()
    const s = await setupTriggerResources(t, { prisma, restrictedText: marker })
    const [entry, transport, audience] = entries[index % entries.length]
    const active = new Map()
    const measuredAttempts = new Set()
    const chat = await createSignedChatBulkEntry(t, s, {
      server, negotiatePaired: true, messageContent: 'Please read assigned sample ' + id,
      observeMeasuredRequest(phase, transportId, attempt, productRequestId) {
        if (!attempt || !measuredAttempts.has(attempt)) return
        if (phase === 'request') {
          active.set(transportId, performance.now())
        } else {
          const interval = { key: id, attempt, requestId: id + '/' + transportId, productRequestId,
            startEpochMs: performance.timeOrigin + active.get(transportId), endEpochMs: performance.timeOrigin + performance.now() }
          active.delete(transportId)
          requests.push(interval)
          event({ kind: 'signed-request', ...interval })
        }
      },
    }, pipeline.deps.realtimeTransport)
    const target = await chat.prepare(entry, transport)
    const plan = { id, inventoryKey: [entry, transport, 'human-invoker', 'read-source-page', 'read', audience],
      target, member: s.scope.userId, team: s.scope.teamId, page: s.restrictedPage.id,
      version: s.restrictedPage.latestVersion.id, marker, toolAttempt: randomUUID(),
      ingressAttempt: target.paired?.ingressAttempt ?? randomUUID(), apiAttempt: randomUUID() }
    measuredAttempts.add(plan.ingressAttempt)
    measuredAttempts.add(plan.apiAttempt)
    const done = Promise.withResolvers()
    done.promise.catch(() => {})
    const c = { chat, plan, done }
    cases.push(c)
    byThread.set(target.threadId, c)
  }
  t.after(() => pipeline.stop())
  t.after(() => server.disconnectPrismaClient())
  for (const extract of [c => c.plan.member, c => c.plan.target.threadId, c => c.plan.marker, c => c.plan.page]) {
    assert.equal(new Set(cases.map(extract)).size, width)
  }
  save('plan', cases.map(c => c.plan))
  const abort = new AbortController()
  const subscriber = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    const { plan, done } = byThread.get(payload.threadId)
    const startEpochMs = performance.timeOrigin + performance.now()
    try {
      assert.equal(payload.actorContext.tenant.teamId, plan.team)
      const scenario = parseScenario({ name: 'read-assigned-page', turns: [
        { toolCalls: [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_page_read'] } }] },
        { toolCalls: [{ toolName: 'kb_page_read', toolCallId: plan.toolAttempt,
          arguments: { pageId: plan.page, versionId: plan.version } }] },
        { text: 'Finished reading the assigned page.' },
      ] })
      const { wire } = await model.withRun(payload.runId, scenario, () => executeRunJob(pipeline.deps,
        payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }))
      const tool = wire.flat().find(msg => msg.role === 'tool' && msg.toolCallId === plan.toolAttempt)
      assert.ok(tool?.content.includes(plan.marker), 'Expected assigned page in the native tool result')
      done.resolve({ runId: payload.runId, jobId: job.id, tool })
    } catch (error) {
      event({ kind: 'worker-error', caseId: plan.id, jobId: job.id, error: String(error) })
      done.reject(error)
      throw error
    } finally {
      jobs.push({ key: plan.id, requestId: job.id + '/' + job.attempt, startEpochMs,
        endEpochMs: performance.timeOrigin + performance.now() })
    }
  }, { signal: abort.signal, concurrency: 3 })
  try {
    const batch = await runPermissionBatch(cases, { concurrency: width, keyOf: c => c.plan.id,
      execute: async ({ plan, chat, done }) => {
        const [entry, transport] = plan.inventoryKey
        const { run, evidence } = await chat.api.withEvidenceAttempt(plan.ingressAttempt,
          () => chat.start(entry, transport, plan.target, pipeline.deps))
        const response = await chat.api.withEvidenceAttempt(plan.apiAttempt, () => chat.api.observeSignedResource(
          'GET', '/api/knowledge-base/pages/' + plan.page))
        const data = JSON.parse(response.body).data
        assert.equal(response.status, 200)
        assert.equal(response.principal, plan.member)
        assert.equal(data.id, plan.page)
        assert.equal(data.latestVersion.id, plan.version)
        assert.ok(data.latestVersion.body.includes(plan.marker))
        const timer = setTimeout(() => done.reject(Error('Queue deadline for ' + plan.id)), 480_000)
        let worker
        try { worker = await done.promise } finally { clearTimeout(timer) }
        assert.equal(worker.runId, run.id)
        const final = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
        assert.equal(final.status, 'completed')
        assert.equal(final.triggerMessageId, evidence.messageId)
        return { messageId: evidence.messageId, ingress: evidence.ingress, runId: run.id, jobId: worker.jobId,
          dispatchJobId: evidence.orchestra.jobId, api: response, tool: worker.tool }
      } })
    save('batch', batch)
    save('workers', jobs)
    const ingressIds = new Set(cases.map(c => c.plan.ingressAttempt))
    const pageIds = new Set(cases.map(c => c.plan.apiAttempt))
    const count = rows => summarizePermissionOverlap(rows, width)
    const summary = { product: process.env.ORDINARY_CHAT_PRODUCT, fixture: process.env.ORDINARY_CHAT_FIXTURE,
      total: width, passed: batch.passed, failed: batch.failed, measuredMs: batch.elapsedMs,
      distinctInventoryKeys: new Set(cases.map(c => JSON.stringify(c.plan.inventoryKey))).size,
      driverOverlap: batch.peakInFlight, signedChat: count(requests.filter(r => ingressIds.has(r.attempt))),
      signedPage: count(requests.filter(r => pageIds.has(r.attempt))), workers: count(jobs) }
    save('summary', summary)
    assert.equal(batch.failed, 0, JSON.stringify(batch.cases.filter(c => c.status === 'failed').slice(0, 2)))
    assert.equal(summary.signedChat.distinctCases, width)
    assert.equal(summary.signedPage.distinctCases, width)
    assert.equal(summary.driverOverlap, width)
    assert.ok(summary.signedChat.reachedMinimum, 'Signed chat ingress did not reach the requested width')
  } finally {
    abort.abort()
    await subscriber.done
  }
})
