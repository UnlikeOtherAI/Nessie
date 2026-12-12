import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'

test('owner fires and pauses independent private tasks before dispatch', { timeout: 600_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const db = new URL(process.env.DATABASE_URL!)
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.pathname, '/private_admission_batch_test')
  const directory = process.env.NESSIE_TRIGGER_RESOURCE_EVIDENCE!
  const save = (name: string, value: unknown) =>
    writeFileSync(join(directory, name + '.json'), JSON.stringify(value) + '\n', { flag: 'wx' })
  const checkpoint = async (name: string) => {
    save(name + '-ready', { at: new Date().toISOString() })
    const deadline = Date.now() + 60_000
    while (!existsSync(join(directory, name + '-ack'))) {
      assert.ok(Date.now() < deadline, 'Observer timeout at ' + name)
      await delay(50)
    }
  }
  const mock = await createMockLlmServer({ scenario: parseScenario({ name: 'private-task',
    turns: [{ text: 'Your task is complete.' }] }) })
  t.after(() => mock.close())
  Object.assign(process.env, { NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_API_KEY: 'synthetic', NESSIE_MODEL_BASE_URL: mock.url + '/v1' })
  const { seedScope, startMockPipeline } = await import('./pipeline.js')
  const { createServerContext } = await import('../../api/src/lib/server-context.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { sweepDueScheduledTriggers } = await import('../src/control/trigger-scheduler.js')
  const pipeline = await startMockPipeline({ workers: 2 })
  t.after(() => pipeline.stop())
  const server = createServerContext()
  const { prisma } = pipeline
  assert.equal(await prisma.organization.count(), 0)
  const scope = await seedScope(prisma, 'private-task', 'owner')
  const { agentId, organizationId, channelId, teamId, userId } = scope
  await prisma.project.update({ where: { id: scope.projectId }, data: { teamId } })
  await prisma.agentBinding.create({ data: { agentId, channelId } })
  const open = new Set<string>()
  const events: { phase: string; request: string; at: number }[] = []
  let measuring = false
  let peak = 0
  const api = await triggerResourceApi(t, scope, userId, { server, role: 'owner', ordinaryManual: true,
    observeHttpBoundary(phase, request) {
      if (!measuring) return
      events.push({ phase, request, at: performance.now() })
      if (phase === 'request') open.add(request)
      else assert.ok(open.delete(request))
      peak = Math.max(peak, open.size)
    },
  })
  const tick = new Date('2031-01-01T09:00:00.000Z')
  async function prepare(entry: string, active: boolean) {
    const thread = await prisma.thread.create({ data: { channelId } })
    const type = entry === '05.02' ? 'interval' : 'scheduled'
    const config = type === 'interval' ? { interval_minutes: 60 } :
      { cron: '0 9 * * *', timezone: 'UTC', ...(entry === '05.03' ? { mode: 'once' } : {}) }
    let nextRunAt = tick.toISOString()
    if (entry === '03.01') nextRunAt = '2032-01-01T09:00:00.000Z'
    if (entry === '05.07') nextRunAt = '2030-12-31T09:00:00.000Z'
    const created = await api.observeSignedResource('POST', '/api/v1/workflows/agents/' + agentId + '/triggers', {
      type, config, visibility: 'private', targetChannelId: channelId, targetThreadId: thread.id,
      nextRunAt,
    })
    assert.equal(created.status, 201, created.body)
    const triggerId: string = JSON.parse(created.body).data.id
    let pauseRequest: string | null = null
    if (!active) {
      const paused = await api.observeSignedResource('POST', '/api/v1/workflows/triggers/' + triggerId + '/pause', {})
      assert.equal(paused.status, 200, paused.body)
      pauseRequest = paused.requestId
    }
    return { entry, active, triggerId, threadId: thread.id, dedupeKey: randomUUID(), nextRunAt,
      createRequest: created.requestId, pauseRequest }
  }
  const calibration = await prepare('03.01', true)
  const rows = []
  for (let i = 0; i < 50; i++) rows.push(await prepare('03.01', i % 2 === 0))
  for (const entry of ['05.01', '05.02', '05.03']) {
    for (const active of [true, false]) rows.push(await prepare(entry, active))
  }
  rows.push(await prepare('05.07', true))
  save('plan', { product: '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4', tick, organizationId,
    teamId, channelId, userId, agentId, calibration, rows })
  const fire = async (row: typeof calibration) => {
    const reply = await api.observeSignedResource('POST', '/api/v1/workflows/triggers/' + row.triggerId + '/fire',
      { dedupeKey: row.dedupeKey, prompt: 'Please confirm my task.' })
    const body = JSON.parse(reply.body)
    return { triggerId: row.triggerId, requestId: reply.requestId, status: reply.status,
      code: body.error?.code, deliveryId: body.data?.delivery?.id, runId: body.data?.runId }
  }
  await checkpoint('before')
  const marker = await fire(calibration)
  assert.equal(marker.status, 202)
  assert.equal((await pipeline.waitForTerminalRuns([marker.runId])).get(marker.runId), 'completed')
  save('marker', marker)
  await checkpoint('calibration')
  measuring = true
  const responses = await Promise.all(rows.filter(r => r.entry === '03.01').map(fire))
  measuring = false
  save('http', { peak, events, responses })
  assert.equal(open.size, 0)
  await sweepDueScheduledTriggers(prisma, { now: tick, limit: 10,
    humanAuthorityAdmission: pipeline.deps.humanAuthorityAdmission })
  const runs = await prisma.run.findMany({ where: { threadId: { in: rows.map(r => r.threadId) } } })
  const states = await pipeline.waitForTerminalRuns(runs.map(r => r.id), 180_000)
  save('settled', [...states])
  const deadline = Date.now() + 10_000
  while (await prisma.queueJob.count({ where: { topic: 'run.execute', status: { not: 'done' } } })) {
    assert.ok(Date.now() < deadline, 'Execution jobs did not settle')
    await delay(50)
  }
  await checkpoint('final')
  for (const [i, response] of responses.entries()) {
    assert.equal(response.status, rows[i]!.active ? 202 : 409)
    if (!rows[i]!.active) assert.equal(response.code, 'TRIGGER_UNAVAILABLE')
  }
  assert.equal(runs.length, 28)
  assert.ok([...states.values()].every(status => status === 'completed'))
})
