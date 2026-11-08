import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { t3BrokerFixture } from '../../packages/executor-manage/test/t3-broker.fixture.js'
import { registerExecutorDaemonRoutes } from '../src/routes/executor-daemon-routes.js'
import type { RouteDeps } from '../src/routes/types.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('production daemon registration admits signed T3 receipts and refuses forged publication', async t => {
  const f = await t3BrokerFixture(t)
  const app = Fastify({ logger: false })
  registerExecutorDaemonRoutes(app, { prisma: f.prisma } as unknown as RouteDeps)
  await app.ready()
  t.after(() => app.close())
  const offered = await f.offer()
  const payload = offered.body({ state: 'admitted', sourceSequence: '12' })
  const request = { method: 'POST' as const, url: '/api/executor-daemon/t3/receipt', payload }
  const accepted = await app.inject(request)
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.equal(accepted.json<{ data: { state: string } }>().data.state, 'admitted')
  const replay = await app.inject(request)
  assert.equal(replay.statusCode, 200, replay.body)
  assert.deepEqual(replay.json(), accepted.json())
  const forged = await app.inject({ ...request, payload: { ...payload, signature: 'forged' } })
  assert.equal(forged.statusCode, 401)
  const invented = await app.inject({ ...request,
    payload: offered.body({ state: 'admitted', sourceSequence: '12' }, { commandId: 'invented' }) })
  assert.equal(invented.statusCode, 409)
  const unknownField = await app.inject({ ...request, payload: { ...payload, transcript: 'forbidden' } })
  assert.equal(unknownField.statusCode, 409)
  const oversized = await app.inject({ ...request, payload: { ...payload, text: 'x'.repeat(17 * 1024) } })
  assert.equal(oversized.statusCode, 413)
  const unavailable = await app.inject({ method: 'POST', url: '/api/executor-daemon/t3/source-unavailable',
    payload: f.signed('t3_catalog', { operation: 't3.catalog.unavailable', environmentId: f.environmentId,
      physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:1' }) })
  assert.equal(unavailable.statusCode, 200, unavailable.body)
  assert.equal(unavailable.json<{ data: { state: string } }>().data.state, 'unavailable')
  const completion = await app.inject({ method: 'POST', url: '/api/executor-daemon/t3/source-unavailable',
    payload: f.signed('t3_catalog', { operation: 't3.catalog.complete', environmentId: f.environmentId,
      physicalRootKey: f.source.physicalRootKey, captureGeneration: 'generation:1' }) })
  assert.equal(completion.statusCode, 409)
})
