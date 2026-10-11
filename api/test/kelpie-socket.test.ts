import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { PrismaClient } from '@prisma/client'
import { KELPIE_MAX_FRAME_BYTES, KelpieServerFrameSchema } from '@nessie/schemas'
import { createKelpieJob } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { attachKelpieSocket } from '../src/services/kelpie-socket.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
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
      return { ...f.owner, expiresAt: Date.now() + 120_000, ticketId: randomUUID() }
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
        return { issuer: 'https://uoa.example.test', subject, expiresAt: Date.now() + 120_000, ticketId: randomUUID() }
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
    assert.equal(calls, 1)
  })
