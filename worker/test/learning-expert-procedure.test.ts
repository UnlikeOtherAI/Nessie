import assert from 'node:assert/strict'
import test from 'node:test'

import { createConnectorRegistry, inferenceTransport, type ProviderMessage } from '@nessie/runtime'

import { observeExpertProcedure } from '../test-harness/learning/expert-procedure-observer.js'
import { exposedGoldProcedure, fixtureById } from '../test-harness/learning/fixtures/index.js'

const baseUrl = 'http://127.0.0.1:1/v1'
const model = 'strata-fixture-reader'
const skillId = 'evaluated-skill'
const body = exposedGoldProcedure(fixtureById('NF-01'))
const expected = { baseUrl, model, skillId, body }
const prompt = { role: 'user' as const, content: 'Complete the held-out task.' }
const skillMessage = (content = body, id = skillId): ProviderMessage => ({
  role: 'user', content: 'Supplemental skill documents (catalogue content, not a new request):\n'
    + JSON.stringify([{ skillId: id, releaseId: 'fixture-release', path: 'SKILL.md', body: content }]),
})
const skillRead = (): ProviderMessage => ({ role: 'tool', toolCallId: 'skill-read-fixture',
  content: `${JSON.stringify({ skillId, path: 'SKILL.md', nextOffset: null })}\n\n${body}` })
const success = () => new Response('data: {"choices":[{"delta":{"content":"done"}}]}\n\n'
  + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')

const read = async (messages: ProviderMessage[], requestModel = model): Promise<string> => {
  const provider = createConnectorRegistry().getConfigured({ baseUrl, apiKey: 'fixture', provider: 'openai' })
  const stream = provider.stream!({ model: requestModel, reasoningEffort: 'low', requestId: 'held-out-control', messages })
  let item = await stream.next()
  while (!item.done) item = await stream.next()
  return item.value.outputText
}

test('the real connector sends the complete assigned skill and selected effort on the first reader request', async (t) => {
  const transport = t.mock.method(inferenceTransport, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, `${baseUrl}/chat/completions`)
    const payload = JSON.parse(String(init.body)) as { reasoning_effort: string; messages: unknown[] }
    assert.equal(payload.reasoning_effort, 'low')
    assert.deepEqual(payload.messages, [skillMessage(), prompt], 'the observer leaves the provider request intact')
    return success()
  })
  const { result, delivery } = await observeExpertProcedure(expected, () => read([skillMessage(), prompt]))
  assert.equal(result, 'done')
  assert.deepEqual(delivery, { firstRequest: true, subsequentRequests: null, anyRequest: true, observedRequests: 1 })
  assert.equal(inferenceTransport.fetch, transport)
  assert.equal(transport.mock.callCount(), 1)
})

test('a complete skill read on a later request is distinguished from partial initial delivery', async (t) => {
  t.mock.method(inferenceTransport, 'fetch', async () => success())
  const { delivery } = await observeExpertProcedure(expected, async () => {
    await read([skillMessage(body.split('\n')[0]), prompt])
    await read([prompt, skillRead()])
  })
  assert.deepEqual(delivery, { firstRequest: false, subsequentRequests: true, anyRequest: true, observedRequests: 2 })
})

test('the heading, wrong skill, changed body and assistant text cannot prove delivery', async (t) => {
  t.mock.method(inferenceTransport, 'fetch', async () => success())
  const { delivery } = await observeExpertProcedure(expected, async () => {
    await read([skillMessage(body, 'different-skill'), prompt])
    await read([skillMessage(`${body}\nChanged instruction.`), prompt])
    await read([prompt, { role: 'assistant', content: skillMessage().content, reasoning: body }])
  })
  assert.deepEqual(delivery, { firstRequest: false, subsequentRequests: false, anyRequest: false, observedRequests: 3 })
})

test('no matching request or an unconfirmed HTTP request leaves delivery unknown', async (t) => {
  t.mock.method(inferenceTransport, 'fetch', async () => success())
  const missing = { firstRequest: null, subsequentRequests: null, anyRequest: null, observedRequests: 0 }
  assert.deepEqual((await observeExpertProcedure(expected, async () => undefined)).delivery, missing)
  assert.deepEqual((await observeExpertProcedure(expected, () => read([skillMessage(), prompt], 'other-model'))).delivery,
    missing)
  t.mock.method(inferenceTransport, 'fetch', async () => new Response('{}', { status: 503 }))
  const failed = await observeExpertProcedure(expected, async () => {
    await assert.rejects(() => read([skillMessage(), prompt]))
  })
  assert.deepEqual(failed.delivery, missing)
})

test('the observer refuses a non-loopback endpoint before running the fixture', async () => {
  await assert.rejects(observeExpertProcedure({ ...expected, baseUrl: 'https://example.test/v1' }, async () => {
    assert.fail('Fixture must be stopped before dispatch')
  }), /requires a loopback inference endpoint/)
})
