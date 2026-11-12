import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter, once } from 'node:events'
import { createServer, type ClientHttp2Session, type ServerHttp2Session } from 'node:http2'
import { createHttp2Transport } from '../src/http2-transport.js'

const request = { method: 'POST' as const, path: '/3/device/test', headers: {}, body: '{}' }

test('real HTTP/2 decodes nonempty APNs errors and empty success without an escaping exception', async t => {
  const server = createServer()
  const sessions = new Set<ServerHttp2Session>()
  server.on('session', session => { sessions.add(session); session.once('close', () => sessions.delete(session)) })
  const responses = [{ status: 400, body: '{"reason":"BadDeviceToken"}' },
    { status: 410, body: '{"reason":"Unregistered"}' }, { status: 200, body: '' }]
  server.on('stream', stream => {
    const response = responses.shift()!
    stream.respond({ ':status': response.status, 'apns-id': 'receipt' })
    const bytes = Buffer.from(response.body)
    stream.write(bytes.subarray(0, 5))
    stream.end(bytes.subarray(5))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const transport = createHttp2Transport(`http://127.0.0.1:${address.port}`)
  t.after(async () => { await transport.close(); for (const session of sessions) session.destroy(); server.close() })
  assert.deepEqual(await transport.send(request), { status: 400, body: '{"reason":"BadDeviceToken"}', apnsId: 'receipt' })
  assert.deepEqual(await transport.send(request), { status: 410, body: '{"reason":"Unregistered"}', apnsId: 'receipt' })
  assert.deepEqual(await transport.send(request), { status: 200, body: '', apnsId: 'receipt' })
})

/** A peer that never connects, answers or acknowledges close; destruction still closes its streams. */
const silentPeer = (connected: boolean) => {
  const stream = Object.assign(new EventEmitter(), { end() {}, close() {},
    destroy() { stream.emit('close') } })
  const session = Object.assign(new EventEmitter(), { closed: false, destroyed: false,
    request: () => stream, close() {}, destroy() {
      if (session.destroyed) return
      session.destroyed = true; stream.destroy(); session.emit('close')
    } })
  const connect = () => {
    if (connected) queueMicrotask(() => session.emit('connect'))
    return session as unknown as ClientHttp2Session
  }
  return { stream, session, connect }
}

for (const connected of [false, true]) {
  test(`APNs ${connected ? 'response' : 'connection'} silence has a deadline`, { timeout: 2000 }, async () => {
    const peer = silentPeer(connected)
    const transport = createHttp2Transport('https://unused.invalid', { connect: peer.connect,
      connectTimeoutMs: 20, requestTimeoutMs: 50, closeTimeoutMs: 20 })
    await assert.rejects(transport.send(request), /closed|timed out/)
    assert.equal(peer.session.destroyed, true)
    await transport.close()
  })
}

test('APNs close destroys a peer that never acknowledges shutdown', { timeout: 2000 }, async () => {
  const peer = silentPeer(true)
  const transport = createHttp2Transport('https://unused.invalid', { connect: peer.connect, closeTimeoutMs: 20 })
  const sent = transport.send(request)
  peer.stream.emit('response', { ':status': 200 })
  peer.stream.emit('end')
  await sent
  await transport.close()
  assert.equal(peer.session.destroyed, true)
})

test('job cancellation settles a silent APNs request and refuses an already-aborted send', { timeout: 2000 }, async () => {
  const peer = silentPeer(true)
  const transport = createHttp2Transport('https://unused.invalid', { connect: peer.connect, closeTimeoutMs: 20 })
  const controller = new AbortController()
  const sent = transport.send({ ...request, signal: controller.signal })
  controller.abort(new Error('worker draining'))
  await assert.rejects(sent, /worker draining/)
  await transport.close()
  assert.equal(peer.session.destroyed, true)
  await assert.rejects(transport.send({ ...request, signal: controller.signal }), /worker draining/)
})
