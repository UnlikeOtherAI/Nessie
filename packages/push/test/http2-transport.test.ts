import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { constants, createServer, type ServerHttp2Session } from 'node:http2'
import test, { type TestContext } from 'node:test'
import { ApnsClient } from '../src/apns.js'
import { createHttp2Transport } from '../src/http2-transport.js'
import type { Http2Request } from '../src/transport.js'

const fixture = async (t: TestContext) => {
  const server = createServer()
  const sessions = new Set<ServerHttp2Session>()
  let connections = 0
  server.on('session', (session) => {
    connections += 1
    sessions.add(session)
    session.on('close', () => sessions.delete(session))
  })
  t.after(async () => {
    const closed = new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    })
    for (const session of sessions) session.destroy()
    await closed
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const transport = createHttp2Transport(`http://127.0.0.1:${address.port}`)
  return { server, transport, connections: () => connections }
}

const request: Http2Request = {
  method: 'POST',
  path: '/3/device/test-token',
  headers: { 'apns-topic': 'com.example.app' },
  body: '{"aps":{"alert":"Test"}}',
}

test('real HTTP/2 APNs rejection is returned and the session remains usable',
  { timeout: 5_000 }, async (t) => {
    const { server, transport, connections } = await fixture(t)
    let requests = 0
    server.on('stream', (stream) => {
      stream.resume()
      requests += 1
      stream.respond({ ':status': requests === 1 ? 400 : 200, 'apns-id': 'response-id' })
      stream.end(requests === 1 ? '{"reason":"DeviceTokenNotForTopic"}' : undefined)
    })
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const client = new ApnsClient({
      p8: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
      keyId: 'test-key',
      teamId: 'test-team',
      topic: 'com.example.app',
      environment: 'sandbox',
    }, () => transport)
    assert.deepEqual(await client.send({ token: 'test-token' }, { title: 'T', body: 'B' }), {
      ok: false, status: 400, deadToken: false, failure: 'credentials', error: 'DeviceTokenNotForTopic',
    })
    assert.deepEqual(await client.send({ token: 'test-token' }, { title: 'T', body: 'B' }), {
      ok: true, status: 200, deadToken: false, messageId: 'response-id',
    })
    assert.equal(requests, 2)
    assert.equal(connections(), 1)
    await client.close()
  })

test('real HTTP/2 response decodes UTF-8 split across DATA frames',
  { timeout: 5_000 }, async (t) => {
    const { server, transport } = await fixture(t)
    const body = '{"reason":"P\u0159\u00edli\u0161 \u017elut\u00fd \ud83d\udcf1"}'
    const bytes = Buffer.from(body)
    const split = bytes.indexOf(Buffer.from('\ud83d\udcf1')) + 2
    server.on('stream', (stream) => {
      stream.resume()
      stream.respond({ ':status': 400 })
      stream.write(bytes.subarray(0, split), () => stream.end(bytes.subarray(split)))
    })
    assert.deepEqual(await transport.send(request), { status: 400, apnsId: undefined, body })
    await transport.close()
  })

test('real HTTP/2 transport reconnects after close',
  { timeout: 5_000 }, async (t) => {
    const { server, transport, connections } = await fixture(t)
    server.on('stream', (stream) => {
      stream.resume()
      stream.respond({ ':status': 200 })
      stream.end()
    })
    assert.equal((await transport.send(request)).body, '')
    await transport.close()
    assert.equal((await transport.send(request)).status, 200)
    assert.equal(connections(), 2)
    await transport.close()
  })

test('APNs cancels a stalled response body and the session still handles the next request', async () => {
  const server = createServer()
  let cancelled: Promise<number> | undefined
  server.on('stream', (stream, headers) => {
    stream.respond({ ':status': 200 })
    if (headers[':path'] === '/stalled') {
      stream.write('partial response')
      cancelled = once(stream, 'close').then(() => stream.rstCode)
    } else {
      stream.end('complete response')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const transport = createHttp2Transport(`http://127.0.0.1:${address.port}`, 250)
  try {
    const request = { method: 'POST' as const, headers: {}, body: '{}' }
    await assert.rejects(transport.send({ ...request, path: '/stalled' }), /APNs request timed out/)
    assert.equal(await cancelled, constants.NGHTTP2_CANCEL)
    const result = await transport.send({ ...request, path: '/ready' })
    assert.equal(result.status, 200)
    assert.equal(result.body, 'complete response')
  } finally {
    await transport.close()
    await new Promise<void>((resolve) => { server.close(() => resolve()) })
  }
})
