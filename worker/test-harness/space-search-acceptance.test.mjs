import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { parseScenario } from '@nessie/mock-llm'
import { startRunScopedMockProvider } from './run-scoped-mock-provider.ts'

const output = process.env.SPACE_SEARCH_OUTPUT
const count = Number(process.env.SPACE_SEARCH_CASES ?? 52)
const save = (name, value) => writeFileSync(join(output, name), JSON.stringify(value) + '\n', { flag: 'wx' })
const now = Date.now

test('signed Run now owner finds the published exact-space reply', { timeout: 900_000 }, async t => {
  const db = new URL(process.env.DATABASE_URL)
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.pathname, '/space_search_acceptance_test')
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  assert.ok(Number.isInteger(count) && count >= 1 && count <= 52)
  const base = parseScenario({ name: 'space-search', turns: [{ text: 'Fixture finished' }] })
  const provider = await startRunScopedMockProvider(t, base)
  Object.assign(process.env, { NESSIE_DB_URL: db.href, NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: provider.url + '/v1', NESSIE_MODEL_API_KEY: 'mock-token' })
  const { PrismaClient } = await import('@prisma/client')
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.ts')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.ts')
  const { createServerContext } = await import('../../api/src/lib/server-context.ts')
  const { startMockPipeline } = await import('./pipeline.ts')
  const { executeRunJob } = await import('../src/run/execute.ts')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const server = createServerContext()
  const prisma = new PrismaClient()
  const pipeline = await startMockPipeline({ workers: 0 })
  t.after(() => pipeline.stop())
  t.after(() => server.disconnectPrismaClient())
  assert.equal(await prisma.organization.count(), 0)
  assert.equal(await prisma.queueJob.count(), 0)

  const arms = []
  const inHttp = new Set()
  const httpEvents = []
  let phase
  const peaks = {}
  for (let i = 0; i < count; i++) {
    const marker = 'Synthetic orchard entry number ' + (1001 + i)
    const s = await setupTriggerResources(t, { prisma, restrictedText: marker })
    const { userId, teamId, channelId } = s.scope
    const api = await triggerResourceApi(t, s.scope, s.authorId, { server, ordinaryManual: true,
      observeHttpBoundary(event, id) {
        if (!phase) return
        const key = userId + id
        httpEvents.push([phase, key, event, now()])
        if (event === 'request') inHttp.add(key)
        else inHttp.delete(key)
        peaks[phase] = Math.max(peaks[phase] ?? 0, inHttp.size)
      } })
    const thread = await prisma.thread.create({ data: { channelId } })
    const control = await prisma.message.create({ data: { role: 'user', threadId: thread.id, userId,
      content: 'Plain searchable parcel number ' + (2001 + i) }, select: { id: true, content: true } })
    const { trigger } = await s.createTrigger(thread.id, 'scheduled', 'private')
    arms.push({ api, row: { userId, teamId, channelId, thread: thread.id, agent: s.scope.agentId,
      space: s.privateSpaceId, page: s.restrictedPage.id, marker, control, trigger: trigger.id, reads: {} } })
  }
  async function wave(label, fn) {
    phase = label
    const results = await Promise.allSettled(arms.map(fn))
    assert.equal(inHttp.size, 0)
    phase = undefined
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
  await wave('page', async ({ api, row }) => {
    const result = await api.observeRead(row.page)
    assert.equal(result.status, 200, result.body)
    assert.ok(result.body.includes(row.marker))
    row.pageRequest = result.requestId
  })
  await wave('fire', async ({ api, row }) => {
    row.clickAt = now()
    const result = await api.manual(row.trigger, randomUUID())
    row.admittedAt = now()
    const { runId, delivery } = JSON.parse(result.body).data
    Object.assign(row, { fire: result.requestId, signer: result.signedEvidence, runId, delivery: delivery.id })
  })
  const byRun = new Map(arms.map(({ row }) => [row.runId, row]))
  assert.equal(byRun.size, count)
  const stop = new AbortController()
  let active = 0
  let workerPeak = 0
  let finished = 0
  const done = Promise.withResolvers()
  const timer = setTimeout(() => done.reject(Error('Worker batch timed out')), 600_000)
  const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
    try {
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      const row = byRun.get(payload.runId)
      assert.ok(row && !row.workerStart)
      row.workerStart = now()
      row.job = job.id
      assert.equal(payload.actorContext.actor.actorId, row.userId)
      workerPeak = Math.max(workerPeak, ++active)
      const turns = [
        { toolCalls: [{ toolCallId: 'load', toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_page_read'] } }] },
        { toolCalls: [{ toolCallId: 'page', toolName: 'kb_page_read', arguments: { pageId: row.page } }] },
      ]
      let received = false
      const scenario = messages => {
        const quoted = messages.some(m => m.role === 'tool' && m.toolCallId === 'page' && m.content.includes(row.marker))
        received ||= quoted
        return parseScenario({ name: 'quote-space', turns: [...turns, { text: quoted ? row.marker : 'No quote' }] })
      }
      const { wire } = await provider.withRun(row.runId, scenario, () => executeRunJob(pipeline.deps, payload,
        { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal }))
      if (!received) save('unquoted-' + row.runId + '.json', wire.flatMap(turn => turn.filter(m => m.role === 'tool')))
      assert.ok(received, 'Provider must receive the private page before quoting it')
      row.workerEnd = now()
      active--
      if (++finished === count) done.resolve()
    } catch (error) { done.reject(error); throw error }
  }, { signal: stop.signal, concurrency: 3 })
  try { await done.promise } finally { clearTimeout(timer); stop.abort(); await subscription }
  for (const { row } of arms) {
    const reply = await prisma.message.findFirstOrThrow({ where: { threadId: row.thread,
      clientMessageId: 'run-reply:' + row.runId }, select: { id: true, content: true, agentId: true, role: true,
      basisScopes: { select: { scopeType: true, scopeId: true } } } })
    assert.equal(reply.content, row.marker)
    assert.equal(reply.agentId, row.agent)
    assert.equal(reply.role, 'assistant')
    assert.deepEqual(reply.basisScopes, [{ scopeType: 'space', scopeId: row.space }])
    assert.equal(await prisma.messageBasisScope.count({ where: { messageId: row.control.id } }), 0)
    row.reply = reply
  }
  for (const route of ['listing', 'direct', 'global', 'channel', 'globalControl', 'channelControl']) {
    await wave(route, async ({ row, api }) => {
      const target = route.endsWith('Control') ? row.control : row.reply
      const thread = '/api/v1/messaging/threads/' + row.thread + '/messages'
      const query = '?query=' + encodeURIComponent(target.content)
      const url = route === 'listing' ? thread : route === 'direct' ? thread + '/' + target.id :
        route.startsWith('global') ? '/api/v1/messaging/search' + query + '&kinds=message' :
          '/api/v1/messaging/channels/' + row.channelId + '/messages/search' + query
      const { status, requestId, signedEvidence, body } = await api.observeRecipient(url, row.userId)
      assert.equal(status, 200, body)
      const data = JSON.parse(body).data
      const candidates = route === 'listing' ? data : route === 'direct' ? [data.message] :
        route.startsWith('global') ? data.hits.map(hit => ({ id: hit.card.ref.id, content: hit.passage?.text ?? hit.card.title })) :
          data.map(hit => ({ id: hit.id, content: hit.snippet }))
      const match = candidates.find(hit => hit.id === target.id)
      row.reads[route] = { status, requestId, signedEvidence, id: match?.id ?? null, text: match?.content ?? null }
    })
  }
  const observations = readFileSync(join(output, 'observations.ndjson'), 'utf8').trim().split('\n').map(JSON.parse)
  for (const { row } of arms) {
    row.grant = await prisma.knowledgeSpaceMember.findUniqueOrThrow({ where: {
      spaceId_userId: { spaceId: row.space, userId: row.userId },
    }, select: { id: true, userId: true, spaceId: true } })
    const writes = observations.filter(o => o.kind === 'write' && o.runId === row.runId)
    assert.equal(writes.length, 1)
    assert.equal(writes[0].messageId, row.reply.id)
    assert.equal(writes[0].viewer.userId, row.userId)
    assert.equal(writes[0].viewer.teamId, row.teamId)
    row.write = writes[0]
    for (const [route, result] of Object.entries(row.reads)) {
      if (route === 'listing' || route === 'direct') continue
      const gates = observations.filter(o => o.kind === 'search' && o.requestId === result.requestId)
      assert.equal(gates.length, 1, route)
      assert.equal(gates[0].userId, row.userId)
      assert.equal(gates[0].actorId, row.userId)
      assert.equal(gates[0].teamId, row.teamId)
      result.searchGate = gates[0]
    }
  }
  save('receipts.json', { tree: '769a489c5874caf14840c94df25a39d730612c44', peaks, workerPeak, httpEvents,
    rows: arms.map(a => a.row) })
  for (const { row } of arms) for (const [route, result] of Object.entries(row.reads)) {
    const target = route.endsWith('Control') ? row.control : row.reply
    assert.deepEqual([result.id, result.text], [target.id, target.content], route)
  }
  t.after(() => prisma.$disconnect())
})
