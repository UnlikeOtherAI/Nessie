import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { PrismaClient } from '@prisma/client'
import { KELPIE_MAX_FRAME_BYTES, KelpieServerFrameSchema } from '@nessie/schemas'
import { createKelpieJob, readKelpieJob } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { attachKelpieSocket } from '../src/services/kelpie-socket.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('v1 native hello receives the canonical request and its durable terminal receipt is acknowledged',
  { timeout: 15_000 }, async t => {
    const app = Fastify()
    const f = await kelpieFixture(t)
    await app.register(websocket, { options: { maxPayload: KELPIE_MAX_FRAME_BYTES } })
    app.get('/api/kelpie/connect', { websocket: true }, socket => attachKelpieSocket(socket, {
      prisma: f.prisma, encryptionKeyRing: f.ring, onTerminal: async () => undefined,
      authorizeDispatch: async () => true,
      validateTicket: async () => ({ ...f.owner, source: 'native' as const, expiresAt: Date.now() + 120_000, ticketId: randomUUID() }),
    }))
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    t.after(() => app.close())
    const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/api/kelpie/connect`)
    t.after(() => socket.close())
    // The global WebSocket is an EventTarget: a frame arrives as a MessageEvent
    // whose payload is `data`. Queue every frame so none is lost between reads.
    const frames: Record<string, unknown>[] = []
    const waiters: Array<(frame: Record<string, unknown>) => void> = []
    socket.addEventListener('message', event => {
      const frame = JSON.parse(String(event.data)) as Record<string, unknown>
      const waiter = waiters.shift()
      if (waiter) waiter(frame)
      else frames.push(frame)
    })
    await once(socket, 'open')
    const nextFrame = (): Promise<Record<string, unknown>> => {
      const queued = frames.shift()
      return queued ? Promise.resolve(queued) : new Promise(resolve => { waiters.push(resolve) })
    }
    socket.send(JSON.stringify({ ...f.hello, capabilities: ['browser.control.v1', 'page.extract'] }))
    const welcome = await nextFrame()
    assert.equal(welcome.type, 'welcome')
    const connection = { deviceId: String(welcome.deviceId), generation: String(welcome.generation) }
    const input = { ...f.input, deviceId: connection.deviceId, operation: 'control' as const,
      tabId: null, tabVersion: null, input: { request: { version: 1, method: 'tabs.list' } } }
    const job = await createKelpieJob(f.prisma, f.ring, input)
    const command = await nextFrame()
    assert.equal(command.operation, 'control')
    assert.deepEqual(command.input, { request: { version: 1, method: 'tabs.list', params: {} } })
    assert.equal(command.tabId, null)
    const attemptId = String(command.attemptId)
    socket.send(JSON.stringify({ type: 'event', generation: connection.generation, jobId: job.id,
      attemptId, seq: 2, state: 'completed', output: {
        response: { version: 1, ok: true, value: { tabs: [{ id: 'tab-1' }] } },
        tabs: [{ tabId: 'tab-1', tabVersion: 'doc-1' }],
      } }))
    const ack = await nextFrame()
    assert.equal(ack.type, 'ack')
    assert.equal(ack.jobId, job.id)
    assert.equal(ack.seq, 2)
    const stored = await readKelpieJob(f.prisma, f.ring, { owner: f.owner, teamId: f.team.id, jobId: job.id })
    assert.deepEqual(stored.output?.tabs, [{ tabId: 'tab-1', tabVersion: 'doc-1' }])
  })
dbTest('ticket revocation during dispatch authorization prevents the next native command', { timeout: 15_000 }, async t => {
  const app = Fastify()
  t.after(() => app.close())
  const f = await kelpieFixture(t)
  let revoked = false
  let validations = 0
  await app.register(websocket, { options: { maxPayload: KELPIE_MAX_FRAME_BYTES } })
  app.get('/api/kelpie/connect', { websocket: true }, socket => attachKelpieSocket(socket, {
    prisma: f.prisma, encryptionKeyRing: f.ring, onTerminal: async () => undefined,
    authorizeDispatch: async () => { revoked = true; return true },
    validateTicket: async () => {
      validations++
      if (revoked) throw new Error('Authority revoked during the awaited team check')
      return { ...f.owner, source: 'native' as const, expiresAt: Date.now() + 120_000, ticketId: randomUUID() }
    },
  }))
  // A real transport keeps the event loop alive while the production poller is
  // unref'ed; injectWS alone can end the test before dispatch is due.
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/api/kelpie/connect`)
  t.after(() => socket.close())
  await once(socket, 'open')
  const welcome = once(socket, 'message')
  socket.send(JSON.stringify(f.hello))
  await welcome
  const commands: unknown[] = []
  socket.addEventListener('message', event => { commands.push(JSON.parse(String(event.data))) })
  const closed = once(socket, 'close')
  await createKelpieJob(f.prisma, f.ring, f.input)
  await closed
  assert.equal(revoked, true)
  assert.equal(validations, 2)
  assert.deepEqual(commands, [])
})

dbTest('real outbound socket authenticates the first frame, persists only installation metadata and fences bad traffic',
  async t => {
    const app = Fastify()
    const prisma = new PrismaClient()
    const subject = randomUUID()
    let calls = 0
    await app.register(websocket, { options: { maxPayload: KELPIE_MAX_FRAME_BYTES } })
    app.get('/api/kelpie/connect', { websocket: true }, socket => attachKelpieSocket(socket, {
      prisma, encryptionKeyRing: 'test-only-ring', onTerminal: async () => undefined,
      authorizeDispatch: async () => false,
      validateTicket: async ticket => {
        calls++
        if (ticket !== 'test-ticket') throw new Error('Invalid ticket')
        return { issuer: 'https://uoa.example.test', subject, source: 'native' as const, expiresAt: Date.now() + 120_000, ticketId: randomUUID() }
      },
    }))
    await app.ready()
    t.after(async () => {
      await app.close()
      await prisma.kelpieDevice.deleteMany({ where: { ownerSubject: subject } })
      await prisma.$disconnect()
    })
    const bad = await app.injectWS('/api/kelpie/connect')
    const badClosed = once(bad, 'close')
    bad.send(JSON.stringify({ type: 'event', generation: randomUUID() }))
    await badClosed
    assert.equal(calls, 0)
    const standalone = await app.injectWS('/api/kelpie/connect')
    const refused = once(standalone, 'close')
    standalone.send(JSON.stringify({ type: 'hello', protocol: 1, ticket: 'test-ticket', installationId: randomUUID(),
      label: 'Home', platform: 'windows', capabilities: ['browser.control', 'browser.present.v1'],
      lifecycle: 'standby', modelReady: false, modelInstalled: false, modelCapabilities: [], delegatedBrowsing: false }))
    await refused
    assert.equal(await prisma.kelpieDevice.count({ where: { ownerSubject: subject } }), 0)
    const socket = await app.injectWS('/api/kelpie/connect')
    const message = once(socket, 'message')
    const installationId = randomUUID()
    socket.send(JSON.stringify({ type: 'hello', protocol: 1, ticket: 'test-ticket', installationId,
      label: 'Browser', platform: 'android', capabilities: ['browser.control', 'page.extract'],
      lifecycle: 'ready', modelReady: true, modelInstalled: true, modelCapabilities: ['text'], delegatedBrowsing: false }))
    const [raw] = await message
    const welcome = KelpieServerFrameSchema.parse(JSON.parse(raw.toString()))
    assert.equal(welcome.type, 'welcome')
    if (welcome.type !== 'welcome') throw new Error('Unexpected frame')
    const device = await prisma.kelpieDevice.findUniqueOrThrow({ where: { id: welcome.deviceId } })
    assert.equal(device.ownerSubject, subject)
    assert.equal(device.installationId, installationId)
    assert.ok(!JSON.stringify(device).includes('test-ticket'))
    const closed = once(socket, 'close')
    socket.send(JSON.stringify({ type: 'heartbeat', generation: randomUUID(), lifecycle: 'ready', modelReady: true,
      modelInstalled: true, modelCapabilities: ['text'], delegatedBrowsing: false }))
    await closed
    assert.equal(calls, 2)
  })
