import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { inferenceTransport } from '@nessie/runtime'
import { installSmokeModelTransport } from '../test-harness/smoke-model-transport.mjs'

test('the smoke wire sends only to its owned endpoint and never follows a redirect', async () => {
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(request.url!)
    if (request.url === '/v1/models') {
      response.writeHead(302, { location: '/redirect-target' }); response.end(); return
    }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ authorization: request.headers.authorization }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}/v1`
  const original = inferenceTransport.fetch
  const restore = installSmokeModelTransport(base)
  try {
    const result = await inferenceTransport.fetch(`${base}/chat/completions`, {
      method: 'POST', headers: { authorization: 'Bearer synthetic-smoke-token' }, body: '{}',
    })
    assert.deepEqual(await result.json(), { authorization: 'Bearer synthetic-smoke-token' })
    assert.equal((await inferenceTransport.fetch(`${base}/models`, {})).status, 302)
    await assert.rejects(inferenceTransport.fetch(`${base}/unowned`, {}), /Unexpected smoke/)
    await assert.rejects(inferenceTransport.fetch('http://127.0.0.1:1/v1/models', {}), /Private or local/)
    const aborted = new AbortController(); aborted.abort()
    await assert.rejects(inferenceTransport.fetch(`${base}/embeddings`, { signal: aborted.signal }),
      { name: 'AbortError' })
    assert.deepEqual(requests, ['/v1/chat/completions', '/v1/models'])
  } finally {
    restore(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()))
  }
  assert.equal(inferenceTransport.fetch, original)
  await assert.rejects(inferenceTransport.fetch(`${base}/models`, {}), /Private or local/)
})

test('the smoke wire refuses a remote, ambiguous or credential-bearing endpoint', () => {
  for (const base of ['https://127.0.0.1:1234/v1', 'http://localhost:1234/v1',
    'http://provider.example:1234/v1', 'http://127.0.0.1/v1',
    'http://u:p@127.0.0.1:1234/v1', 'http://127.0.0.1:1234/v1?target=elsewhere']) {
    assert.throws(() => installSmokeModelTransport(base), /explicit loopback/)
  }
})
