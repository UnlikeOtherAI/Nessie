import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createRequire } from 'node:module'

const { Agent } = createRequire(new URL('../package.json', import.meta.url))('undici') as typeof import('undici')

import { pinnedFetch } from '../src/url-safety.js'

for (const framing of ['length', 'eof', 'short', 'chunked']) {
  test(`default pinned fetch uses a compatible dispatcher for ${framing} framing`, async (t) => {
    const body = 'x'.repeat(64 * 1024)
    const headers = framing === 'length' || framing === 'short'
      ? `Content-Length: ${body.length + (framing === 'short' ? 1 : 0)}\r\n`
      : framing === 'chunked' ? 'Transfer-Encoding: chunked\r\n' : ''
    const payload = framing === 'chunked' ? `${body.length.toString(16)}\r\n${body}\r\n` : body
    const server = createServer(socket => {
      socket.once('data', () => socket.end(`HTTP/1.1 200 OK\r\nConnection: close\r\n${headers}\r\n${payload}`))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    // Only the test's socket dial is redirected to its local fixture. The
    // production default fetch and real Undici request handler remain intact.
    const wireAgent = new Agent({ connect: (_options, callback) => {
      const socket = connect({ host: '127.0.0.1', port: address.port })
      socket.once('connect', () => callback(null, socket))
      socket.once('error', error => callback(error, null))
    } })
    const dispatch = Agent.prototype.dispatch
    t.mock.method(Agent.prototype, 'dispatch', function (options, handler) {
      return dispatch.call(wireAgent, options, handler)
    })
    try {
      const response = await pinnedFetch('http://public-wire.invalid/', {
        signal: AbortSignal.timeout(5000),
      }, { resolveHost: async () => ['93.184.216.34'] })
      await delay(300)
      if (framing === 'short' || framing === 'chunked') {
        await assert.rejects(response.text())
      } else {
        assert.equal(response.status, 200)
        assert.equal(await response.text(), body)
      }
      await assert.rejects(pinnedFetch('http://127.0.0.1/'), /Private or local network/)
    } finally {
      t.mock.restoreAll()
      await wireAgent.close()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })
}
