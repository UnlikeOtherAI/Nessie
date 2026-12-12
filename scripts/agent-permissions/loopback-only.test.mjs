import assert from 'node:assert/strict'
import { channel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import test from 'node:test'

test('permit local HTTP and refuse external text before the socket or DNS lookup', async t => {
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true, 'Run with the loopback-only preload')
  const refused = []
  const refusals = channel('nessie.test.loopback.refused')
  const observe = ({ transport }) => refused.push(transport)
  refusals.subscribe(observe)
  t.after(() => refusals.unsubscribe(observe))

  const requests = []
  const server = http.createServer((req, res) => {
    requests.push(req.url)
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://external.invalid/model' })
    }
    res.end('local fixture')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  const { port } = server.address()
  assert.equal(await (await fetch('http://127.0.0.1:' + port + '/model')).text(), 'local fixture')
  assert.deepEqual(requests, ['/model'])

  const refusal = { code: 'ERR_NESSIE_TEST_NON_LOOPBACK' }
  let lookups = 0
  const lookup = () => { lookups++; throw new Error('Unexpected network lookup') }
  assert.throws(() => net.connect({ host: 'external.invalid', port, lookup }), refusal)
  assert.throws(() => https.request('https://external.invalid/model', { lookup }), refusal)
  await assert.rejects(fetch('https://external.invalid/model'), refusal)
  await assert.rejects(fetch('http://127.0.0.1:' + port + '/redirect'),
    error => error.code === refusal.code || error.cause?.code === refusal.code)
  assert.deepEqual(requests, ['/model', '/redirect'])
  assert.equal(lookups, 0)
  assert.deepEqual(refused, ['socket', 'socket', 'fetch', 'socket'])
})
