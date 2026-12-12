import assert from 'node:assert/strict'
import test from 'node:test'
import { jinaSource } from './embeddings.ts'

test('the Ledger fixture sends to the Jina proxy and preserves input order', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, redirect: init.redirect, body: JSON.parse(init.body) })
    return Response.json({ data: [{ index: 1, embedding: [0.8] }, { index: 0, embedding: [0.2] }] })
  })
  const result = await jinaSource('synthetic', 'ledger').embed(['first', 'second'], 'retrieval.passage')
  assert.deepEqual(result, [[0.2], [0.8]])
  assert.deepEqual(requests, [{
    url: 'https://ledger.unlikeotherai.com/v1/jina/embeddings', redirect: 'error',
    body: { model: 'jina-embeddings-v3', input: ['first', 'second'], dimensions: 1024, task: 'retrieval.passage' },
  }])
})

test('a refused Ledger credential stops the batch after one request', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => new Response('refused', { status: 401 }))
  await assert.rejects(jinaSource('synthetic', 'ledger').embed(['fixture'], 'none'), /HTTP 401/)
  assert.equal(send.mock.callCount(), 1)
})
