import assert from 'node:assert/strict'
import { once } from 'node:events'
import { constants, createServer } from 'node:http2'
import test from 'node:test'
import { createHttp2Transport } from '../src/http2-transport.js'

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
