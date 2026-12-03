import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { canonicalExecutorPayload, ExecutorSessionViewResponseSchema } from '@nessie/schemas'
import { registerExecutorSessionViewRoutes } from '../src/routes/executor-session-views.js'
import { registerExecutorMonitorRoute } from '../src/routes/executor-monitor.js'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('HTTP conversation negotiation preserves installed viewers and admits owner input only', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  const app = Fastify({ logger: false })
  let actor = world.holderContext
  const deps = { prisma, encryptionKeyRing: 'computer-routes-test-only',
    requireActorContext: () => actor, requireUserActor: () => true }
  registerExecutorSessionViewRoutes(app, deps as never)
  registerExecutorMonitorRoute(app, deps as never)
  const keys = generateKeyPairSync('ed25519')
  const sessionId = randomUUID()
  const ownerKey = 'sha256:' + 'a'.repeat(64)
  const base = `/api/executors/${world.executorId}/coding-sessions/${sessionId}`
  const exchange = (extra: object, modern = true, headers: Record<string, string> = {}) => {
    const payload = { executorId: world.executorId, connectionEpoch: '1', observedAt: new Date().toISOString(),
      frames: [], ...(modern ? { conversationVersion: 1 } : {}), ...extra }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', payload)),
      keys.privateKey).toString('base64url')
    return app.inject({ method: 'POST', url: '/api/executor-daemon/session-views', headers,
      payload: { ...payload, signature } })
  }
  try {
    await prisma.teamMember.createMany({ data: [world.holderId, world.memberId].map(userId => ({
      teamId: world.holderContext.tenant.teamId!, userId,
    })) })
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), activeConnectionEpoch: 1,
    } })
    await prisma.executorHostSession.create({ data: { executorId: world.executorId, sessionId, ownerKey,
      title: 'Conversation', agent: 'codex', root: 'work', status: 'waiting_for_input', reportedAt: new Date(),
      requestedUntil: new Date(0) } })
    const old = await app.inject({ method: 'GET', url: base + '/view' })
    assert.equal(old.statusCode, 200, old.body)
    assert.deepEqual(Object.keys(old.json().data).sort(), ['canShare', 'online', 'screen', 'session'])
    const relay = await exchange({ frames: [{ sessionId, ownerKey, screen: null, conversation: {
      messages: [{ id: 'one', role: 'assistant', at: null, parts: [{ kind: 'text', text: 'Real relay contract' }] }],
      truncated: false, capturedAt: new Date().toISOString(), sendMode: 'managed', canInterrupt: false,
    } }] })
    assert.equal(relay.statusCode, 200, relay.body)
    const modern = await app.inject({ method: 'GET', url: base + '/view?conversation=1' })
    assert.equal(modern.statusCode, 200, modern.body)
    assert.equal(ExecutorSessionViewResponseSchema.parse(modern.json().data).conversation?.messages.length, 1)
    assert.equal(modern.json().data.canInteract, true)
    assert.equal(modern.json().data.executorLabel, 'Minis')
    const body = { id: randomUUID(), kind: 'managed', message: 'Oprav to prosím' }
    const requested = await app.inject({ method: 'POST', url: base + '/actions', payload: body })
    assert.equal(requested.statusCode, 200, requested.body)
    assert.equal(requested.json().data.state, 'pending')
    const legacyOffers = await exchange({}, false)
    assert.equal(legacyOffers.statusCode, 200, legacyOffers.body)
    assert.deepEqual(Object.keys(legacyOffers.json().data), ['requests'])
    const offers = await exchange({})
    assert.equal(offers.statusCode, 200, offers.body)
    assert.equal(Object.hasOwn(offers.json().data, 'inventoryScanStart'), false)
    assert.equal(offers.json().data.actions[0].id, body.id)
    const receipt = await exchange({ receipts: [{ id: body.id, state: 'accepted', code: 'input_queued' }] },
      true, { 'x-nessie-inventory-scan-start': '1' })
    assert.equal(receipt.statusCode, 200, receipt.body)
    assert.equal(receipt.json().data.inventoryScanStart, true)
    const delivered = await app.inject({ method: 'GET', url: `${base}/actions/${body.id}` })
    assert.equal(delivered.statusCode, 200, delivered.body)
    assert.equal(delivered.json().data.state, 'accepted')
    await prisma.executorHostSessionShare.create({ data: {
      executorId: world.executorId, sessionId, userId: world.memberId,
    } })
    actor = world.memberContext
    const shared = await app.inject({ method: 'GET', url: base + '/view?conversation=1' })
    assert.equal(shared.statusCode, 200, shared.body)
    assert.equal(shared.json().data.canInteract, false)
    assert.equal(shared.json().data.canShare, false)
    const refused = await app.inject({ method: 'POST', url: base + '/actions', payload: { ...body, id: randomUUID() } })
    assert.equal(refused.statusCode, 404)
    await prisma.teamMember.deleteMany({ where: { teamId: actor.tenant.teamId!, userId: world.memberId } })
    const withdrawn = await app.inject({ method: 'GET', url: base + '/view?conversation=1' })
    assert.equal(withdrawn.statusCode, 404, withdrawn.body)
    assert.equal(await prisma.executorHostSessionShare.count({ where: {
      executorId: world.executorId, sessionId, userId: world.memberId,
    } }), 1, 'a retained share cannot replace current team membership')
    actor = world.holderContext
    assert.equal((await app.inject({ method: 'GET', url: base + '/view?conversation=2' })).statusCode, 400)
    assert.equal((await app.inject({ method: 'GET', url: '/api/executors/not-a-uuid/monitor' })).statusCode, 400)
    const monitor = await app.inject({ method: 'GET', url: `/api/executors/${world.executorId}/monitor` })
    assert.equal(monitor.statusCode, 200, monitor.body)
    assert.equal(monitor.json().data.snapshot, null)
    assert.equal(monitor.headers['cache-control'], 'no-store')
  } finally { await app.close(); await world.cleanup(); await prisma.$disconnect() }
})
