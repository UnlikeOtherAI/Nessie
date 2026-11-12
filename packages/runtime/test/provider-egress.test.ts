import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import test from 'node:test'
import { Agent } from 'undici'

import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { inferenceDispatcherTimeouts, inferenceTransport } from '../src/inference/inference-transport.js'
import type { ProviderConnector } from '../src/inference/types.js'
import { assertSafeUrl } from '../src/url-safety.js'

const operations = ['chat', 'stream', 'raw', 'health', 'embedding', 'embedding-batch'] as const
type Operation = typeof operations[number]
const providers = ['openai', 'openai-compatible', 'deepseek'] as const
const baseUrl = 'https://provider.example/v1'
const publicAddress = '93.184.216.34'
const request = { messages: [{ role: 'user' as const, content: 'Synthetic prompt.' }],
  model: 'fixture', requestId: 'egress-fixture', requestHeaders: { 'X-Nessie-Context': 'synthetic-context' } }

const exercise = async (connector: ProviderConnector, operation: Operation): Promise<void> => {
  switch (operation) {
    case 'chat':
      assert.equal((await connector.invoke(request)).outputText, 'ok')
      return
    case 'stream': {
      assert.ok(connector.stream)
      const stream = connector.stream(request)
      let next = await stream.next()
      while (!next.done) next = await stream.next()
      assert.equal(next.value.outputText, 'ok')
      return
    }
    case 'raw':
      assert.ok(connector.fetchCompletion)
      await (await connector.fetchCompletion(request, request.requestHeaders)).json()
      return
    case 'health': {
      const report = await connector.checkHealth()
      if (report.status !== 'healthy') throw new Error(report.message ?? report.status)
      return
    }
    case 'embedding':
      assert.ok(connector.embed)
      assert.equal((await connector.embed({ ...request, input: 'Synthetic text.' })).embedding.length, EMBEDDING_DIMENSIONS)
      return
    case 'embedding-batch':
      assert.ok(connector.embedBatch)
      assert.equal((await connector.embedBatch({ ...request, input: ['First.', 'Second.'] })).embeddings.length, 2)
  }
}

const reply = (path: string, body?: string): Response => {
  if (path.endsWith('/models')) return Response.json({ data: [] })
  const payload = JSON.parse(body ?? '{}') as { input?: string | string[]; stream?: boolean }
  if (path.endsWith('/embeddings')) {
    return Response.json({ data: (Array.isArray(payload.input) ? payload.input : [payload.input])
      .map((_value, index) => ({ index, embedding: Array<number>(EMBEDDING_DIMENSIONS).fill(0.1) })) })
  }
  if (payload.stream) {
    return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } })
  }
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] })
}

const optionsOf = (dispatcher: unknown): Record<string, unknown> => {
  const key = Object.getOwnPropertySymbols(dispatcher).find(symbol => symbol.description === 'options')
  assert.ok(key)
  return (dispatcher as Record<symbol, Record<string, unknown>>)[key]!
}

for (const provider of providers) {
  for (const operation of operations) {
    test(`${provider} ${operation} pins a public destination and preserves the request`, async () => {
      const seen: string[] = []
      const connector = createOpenAiLikeConnector(provider, { apiKey: 'scoped-sentinel', baseUrl, provider }, {
        pinnedFetchOptions: {
          resolveHost: async () => [publicAddress],
          fetchImpl: async (url, init) => {
            seen.push(url.toString())
            assert.equal(new Headers(init.headers).get('authorization'), 'Bearer scoped-sentinel')
            assert.equal(init.redirect, 'manual')
            const options = optionsOf(init.dispatcher)
            const lookup = (options.connect as { lookup: (
              host: string, options: object, callback: (error: Error | null, address: string) => void,
            ) => void }).lookup
            lookup(url.hostname, {}, (error, address) => {
              assert.equal(error, null)
              assert.equal(address, publicAddress)
            })
            if (operation !== 'health') {
              assert.equal(options.headersTimeout, inferenceDispatcherTimeouts().headersTimeout)
              assert.equal(options.bodyTimeout, inferenceDispatcherTimeouts().bodyTimeout)
            }
            return reply(url.pathname, String(init.body ?? '{}'))
          },
        },
      })
      await exercise(connector, operation)
      const path = operation === 'health' ? 'models' : operation.startsWith('embedding') ? 'embeddings' : 'chat/completions'
      const expected = provider === 'deepseek' && operation === 'health'
        ? new URL('/models', baseUrl).toString() : `${baseUrl}/${path}`
      assert.deepEqual(seen, [expected])
    })

    test(`${provider} ${operation} rechecks DNS after configuration and sends nothing to a private address`, async () => {
      let addresses = [publicAddress]
      const resolveHost = async () => addresses
      await assertSafeUrl(baseUrl, { resolveHost })
      let requests = 0
      const connector = createOpenAiLikeConnector(provider, { apiKey: 'sentinel', baseUrl, provider }, {
        pinnedFetchOptions: { resolveHost, fetchImpl: async () => { requests++; return Response.json({}) } },
      })
      addresses = ['127.0.0.1']
      await assert.rejects(exercise(connector, operation), /Private or local network/)
      assert.equal(requests, 0)
    })

    test(`${provider} ${operation} refuses private, public and same-origin redirects without replay`, async () => {
      for (const location of ['http://127.0.0.1/private', 'https://other.example/collect', '/another-path']) {
        for (const status of [301, 302, 303, 307, 308]) {
          const seen: string[] = []
          const connector = createOpenAiLikeConnector(provider, { apiKey: 'sentinel', baseUrl, provider }, {
            pinnedFetchOptions: {
              resolveHost: async () => [publicAddress],
              fetchImpl: async (url, init) => {
                seen.push(url.toString())
                assert.equal(init.redirect, 'manual')
                return new Response(null, { status, headers: { location } })
              },
            },
          })
          await assert.rejects(exercise(connector, operation))
          assert.equal(seen.length, 1, `${status} ${location} must not receive credentials or the body`)
        }
      }
    })
  }
}

test('the shared transport pins configurable Kimi and other caller-supplied destinations', async () => {
  let requests = 0
  await assert.rejects(inferenceTransport.fetch('https://custom-kimi.example/v1/messages', {
    method: 'POST', headers: { 'x-api-key': 'sentinel' }, body: '{"model":"fixture"}',
  }, { pinnedFetchOptions: {
    resolveHost: async () => ['10.0.0.1'], fetchImpl: async () => { requests++; return Response.json({}) },
  } }), /Private or local network/)
  assert.equal(requests, 0)
})

test('provider operations use the real pinned Undici exchange and never contact a redirect destination', async (t) => {
  const received: Array<{ path: string; authorization?: string }> = []
  let redirect = false
  const server = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = []
    for await (const chunk of incoming) chunks.push(Buffer.from(chunk))
    received.push({ path: incoming.url ?? '', authorization: incoming.headers.authorization })
    const response = redirect
      ? new Response(null, { status: 307, headers: { location: '/private-target' } })
      : reply(incoming.url ?? '', Buffer.concat(chunks).toString())
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    outgoing.end(await response.text())
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  // Replace only the physical destination; keep production fetch and its
  // dispatcher/handler protocol. All DNS and credentials here are synthetic.
  const wireAgent = new Agent({ connect: (_options, callback) => {
    const socket = connect({ host: '127.0.0.1', port: address.port })
    socket.once('connect', () => callback(null, socket))
    socket.once('error', error => callback(error, null))
  } })
  const dispatch = Agent.prototype.dispatch
  const replacement = t.mock.method(Agent.prototype, 'dispatch', function (options, handler) {
    return dispatch.call(wireAgent, options, handler)
  })
  try {
    const connector = createOpenAiLikeConnector('openai-compatible', {
      apiKey: 'wire-sentinel', baseUrl: 'http://provider.example/v1', provider: 'openai-compatible',
    }, { pinnedFetchOptions: { resolveHost: async () => [publicAddress] } })
    for (const operation of operations) await exercise(connector, operation)
    assert.equal(received.length, operations.length)
    assert.ok(received.every(row => row.authorization === 'Bearer wire-sentinel'))
    redirect = true
    for (const operation of operations) await assert.rejects(exercise(connector, operation))
    assert.equal(received.length, operations.length * 2)
    assert.ok(received.every(row => row.path !== '/private-target'))
  } finally {
    replacement.mock.restore()
    await wireAgent.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
