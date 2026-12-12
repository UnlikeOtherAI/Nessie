import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, connect } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { createRequire } from 'node:module'

const { Agent } = createRequire(new URL('../package.json', import.meta.url))('undici') as typeof import('undici')

import { pinnedFetch, safeFetch } from '../src/url-safety.js'

test('default safe fetch uploads native multipart fields and PDF bytes on the wire', async (t) => {
  let receivedBody = Buffer.alloc(0)
  let contentType = ''
  const server = createHttpServer(async (request, response) => {
    contentType = request.headers['content-type'] ?? ''
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    receivedBody = Buffer.concat(chunks)
    response.end('uploaded')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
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
    const pdf = Buffer.from('%PDF-1.7\ncompany registration\n%%EOF')
    const form = new FormData()
    form.set('FriendlyName', 'Company registration')
    form.set('Type', 'business_registration')
    form.set('Attributes', JSON.stringify({ business_name: 'Example s.r.o.' }))
    form.append('Tag', 'first')
    form.append('Tag', 'second')
    form.set('File', new Blob([pdf], { type: 'application/pdf' }), 'registry.pdf')
    const response = await safeFetch('http://multipart-wire.invalid/documents', {
      method: 'POST', body: form, signal: AbortSignal.timeout(5000),
    }, { resolveHost: async () => ['93.184.216.34'] })
    assert.equal(await response.text(), 'uploaded')
    assert.match(contentType, /^multipart\/form-data; boundary=/)
    const uploaded = await new Response(receivedBody, {
      headers: { 'Content-Type': contentType },
    }).formData()
    assert.equal(uploaded.get('FriendlyName'), 'Company registration')
    assert.equal(uploaded.get('Type'), 'business_registration')
    assert.equal(uploaded.get('Attributes'), JSON.stringify({ business_name: 'Example s.r.o.' }))
    assert.deepEqual(uploaded.getAll('Tag'), ['first', 'second'])
    const file = uploaded.get('File')
    assert.ok(file && typeof file !== 'string')
    assert.equal(file.name, 'registry.pdf')
    assert.equal(file.type, 'application/pdf')
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), pdf)
    assert.deepEqual(form.getAll('Tag'), ['first', 'second'])
  } finally {
    t.mock.restoreAll()
    await wireAgent.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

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
