import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import test from 'node:test'

const undici = createRequire(new URL('../package.json', import.meta.url))('undici') as typeof import('undici')

import { createOpenAiLikeConnector } from '../src/inference/connectors/openai.js'
import { inferenceDispatcher, inferenceDispatcherTimeouts } from '../src/inference/inference-transport.js'
import { resolveWorkIdleLimitMs, WORK_IDLE_LIMIT_MS } from '../src/work-idle-limit.js'

// Idle, never total (docs/standards/tech-and-run-budgets.md): a provider's
// inference request is cut off only by the run's idle limit, never by
// undici's own five-minute `headersTimeout` or `bodyTimeout`.

/** An undici dispatcher's own options, read the way undici keeps them. */
const optionsOf = (dispatcher: unknown): Record<string, unknown> => {
  const key = Object.getOwnPropertySymbols(dispatcher).find((symbol) => symbol.description === 'options')
  assert.ok(key, 'undici keeps a dispatcher\'s options under its `options` symbol')
  return (dispatcher as Record<symbol, Record<string, unknown>>)[key]!
}

/** A provider that writes its headers after `headersAfterMs`, then its body in two chunks `gapMs` apart. */
const slowProvider = async (input: { gapMs: number; headersAfterMs: number }) => {
  const server = createServer((_request, response: ServerResponse) => {
    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.write('thinking… ')
      setTimeout(() => response.end('done'), input.gapMs)
    }, input.headersAfterMs)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return {
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    url: `http://127.0.0.1:${address.port}/`,
  }
}

test('the transport\'s clocks are the idle limit, overridable and never lower by default', () => {
  assert.equal(WORK_IDLE_LIMIT_MS, 30 * 60_000)
  assert.deepEqual(inferenceDispatcherTimeouts(), { bodyTimeout: WORK_IDLE_LIMIT_MS, headersTimeout: WORK_IDLE_LIMIT_MS })
  assert.deepEqual(inferenceDispatcherTimeouts(resolveWorkIdleLimitMs({ NESSIE_WORK_IDLE_LIMIT_MS: '7200000' })),
    { bodyTimeout: 7_200_000, headersTimeout: 7_200_000 })
  const shared = optionsOf(inferenceDispatcher())
  assert.equal(shared.headersTimeout, WORK_IDLE_LIMIT_MS, 'not undici\'s five minutes')
  assert.equal(shared.bodyTimeout, WORK_IDLE_LIMIT_MS)
  assert.equal(inferenceDispatcher(), inferenceDispatcher(), 'one pool for every inference request')
})

test('a slow answer is waited for as long as the limit allows, and a silent one ends at it', async (t) => {
  // Undici checks these clocks on a coarse timer (about half a second), so the
  // silences here are seconds long and the short clocks half a second.
  const slow = await slowProvider({ gapMs: 2_500, headersAfterMs: 2_500 })
  t.after(slow.close)
  // Generous clocks: headers after 2.5 s and a 2.5 s pause in the body are fine.
  const patient = new undici.Agent(inferenceDispatcherTimeouts(10_000))
  t.after(() => patient.close())
  const answered = await undici.fetch(slow.url, { dispatcher: patient })
  assert.equal(await answered.text(), 'thinking… done')

  // The same silences against clocks shorter than them.
  const headers = new undici.Agent(inferenceDispatcherTimeouts(500))
  t.after(() => headers.close())
  await assert.rejects(undici.fetch(slow.url, { dispatcher: headers }), (error: Error) =>
    (error.cause as { code?: string } | undefined)?.code === 'UND_ERR_HEADERS_TIMEOUT')

  const quick = await slowProvider({ gapMs: 2_500, headersAfterMs: 0 })
  t.after(quick.close)
  const body = new undici.Agent(inferenceDispatcherTimeouts(500))
  t.after(() => body.close())
  const started = await undici.fetch(quick.url, { dispatcher: body })
  await assert.rejects(started.text(), (error: Error) =>
    (error.cause as { code?: string } | undefined)?.code === 'UND_ERR_BODY_TIMEOUT')
})

test('a provider chat request travels on the inference transport; a health check does not', async (t) => {
  const sent: Array<{ dispatcher: unknown; url: string }> = []
  t.mock.method(undici, 'fetch', async (url: string, init: { dispatcher?: unknown }) => {
    sent.push({ dispatcher: init.dispatcher, url: String(url) })
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Ahoj.' } }] })
  })
  const checked: string[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string) => {
    checked.push(String(url))
    return Response.json({ data: [] })
  }) as typeof fetch
  t.after(() => { globalThis.fetch = realFetch })

  const connector = createOpenAiLikeConnector('openai', {
    apiKey: 'fixture', baseUrl: 'https://ledger.example/v1', modelName: 'gpt-5-mini', provider: 'openai',
  })
  const answer = await connector.fetchCompletion({ messages: [{ content: 'ahoj, jak se máš?', role: 'user' }] })
  assert.equal(answer.status, 200)
  assert.deepEqual(sent.map((request) => request.url), ['https://ledger.example/v1/chat/completions'])
  assert.equal(sent[0]!.dispatcher, inferenceDispatcher(), 'on the idle-limit dispatcher')

  await connector.checkHealth()
  assert.equal(sent.length, 1, 'a health check is not inference and keeps its own transport')
  assert.deepEqual(checked, ['https://ledger.example/v1/models'])
})
