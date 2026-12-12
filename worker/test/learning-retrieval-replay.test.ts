import assert from 'node:assert/strict'
import test from 'node:test'
import { inferenceTransport, type ModelClient } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'

import { fillReplayVectors, observeReplayEgress, useReplayVectors }
  from '../test-harness/learning/retrieval-replay-embeddings.js'
import { remapSavedMetadata, validReplayVector } from '../test-harness/learning/retrieval-replay-materialize.js'
import { confirmRetrievalPlan, REPLAY_ARMS, REPLAY_CHAT_MODEL, REPLAY_EMBEDDING_BASE, REPLAY_EMBEDDING_MODEL,
  REPLAY_HISTORY_SHA, REPLAY_MODES, REPLAY_RECEIPT_HASH, REPLAY_UNRELATED_QUESTION, replayHash }
  from '../test-harness/learning/retrieval-replay-plan.js'

const uuid = (number: number) => `67130673-419d-48c2-8614-${String(number).padStart(12, '0')}`
const hash = replayHash('fictional content')
const sourceRevision = 'a'.repeat(40)
const plan = {
  version: 1, sourceRevision, historicalRevision: REPLAY_HISTORY_SHA, historicalReceiptSha256: REPLAY_RECEIPT_HASH,
  model: REPLAY_CHAT_MODEL, effort: 'low', contextWindowTokens: 262_144, retrieval: REPLAY_MODES,
  embedding: { endpoint: `${REPLAY_EMBEDDING_BASE}/embeddings`, model: REPLAY_EMBEDDING_MODEL },
  controls: [
    { kind: 'unrelated-no-answer', question: REPLAY_UNRELATED_QUESTION },
    { kind: 'retired-procedure', variant: 677, arm: 'L3-corrective', retireThrough: 'forget-route' },
  ],
  cases: [677, 859].flatMap((variant, index) => REPLAY_ARMS.map((arm, armIndex) => ({
    variant, arm, organizationId: uuid(4 * index + armIndex), worldHash: hash, heldOutRunId: uuid(6), questionHash: hash,
    searchQueries: variant === 859 && arm === 'L3-neutral' ? [] : [{ toolCallId: uuid(5), queryHash: hash, argumentsHash: hash }],
    secondSourceRunId: uuid(7), secondHumanMessageId: uuid(8), historicalPlanHash: hash, snapshot: hash, targetId: uuid(9),
    memories: [{ id: uuid(9), bodyHash: hash, contentHash: hash, metadataHash: hash,
      embeddingModel: null, dimensions: null, vectorHash: null }],
  }))),
}

test('the retrieval replay keeps all four assignments and refuses an invented historical search', () => {
  assert.equal(confirmRetrievalPlan(plan, sourceRevision).cases.length, 4)
  assert.throws(() => confirmRetrievalPlan(plan, 'b'.repeat(40)), /revision differs/)
  assert.throws(() => confirmRetrievalPlan({ ...plan, cases: plan.cases.slice(0, 3) }, sourceRevision))
  const [first, second, third, fourth] = plan.cases
  assert.throws(() => confirmRetrievalPlan({ ...plan, cases: [first, second, third,
    { ...fourth, searchQueries: first!.searchQueries }] }, sourceRevision), /registered independent/)
  assert.throws(() => confirmRetrievalPlan({ ...plan, cases: [first, first, third, fourth] }, sourceRevision))
})

test('copying metadata maps source IDs and refuses to guess a source or alter prose', () => {
  const content = `Fixture evidence refers to ${uuid(3)}.`
  assert.deepEqual(remapSavedMetadata({ title: content, source_message_ids: [uuid(3)] }, new Map([[uuid(3), uuid(4)]])),
    { title: content, source_message_ids: [uuid(4)] })
  assert.throws(() => remapSavedMetadata({ source_message_ids: [uuid(3)] }, new Map()), /Unmapped/)
})

test('cached hybrid queries spend no provider calls and unregistered queries remain unsupported', async () => {
  let dispatched = 0
  const original = async () => { dispatched += 1; return [] }
  const client = { embeddingModel: REPLAY_EMBEDDING_MODEL, embed: original, embedMany: async () => [[]] } as unknown as ModelClient
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0.5)
  assert.equal(validReplayVector(vector), true)
  assert.equal(validReplayVector(Array<number>(EMBEDDING_DIMENSIONS).fill(0)), false)
  const replay = useReplayVectors(client, new Map([[replayHash('registered question'), vector]]))
  try {
    const found = await client.embed('registered question')
    assert.deepEqual(found, vector)
    assert.notEqual(found, vector)
    await assert.rejects(client.embed('new question'), /no authorized vector/)
    assert.deepEqual([...replay.misses], [replayHash('new question')])
    assert.equal(dispatched, 0)
  } finally { replay.close() }
  assert.equal(client.embed, original)
})

test('egress admits exactly one approved Jina input and refuses unrelated remote requests', async t => {
  const endpoint = `${REPLAY_EMBEDDING_BASE}/embeddings`
  const fake = t.mock.method(inferenceTransport, 'fetch', async () => new Response(null, { status: 200 }))
  const egress = observeReplayEgress()
  const generate = (text: string, url = endpoint) => inferenceTransport.fetch(url, { method: 'POST',
    body: JSON.stringify({ model: REPLAY_EMBEDDING_MODEL, input: [text] }) })
  try {
    await assert.rejects(generate('not predeclared'), /Unexpected non-loopback/)
    await assert.rejects(egress.allowOne('frozen text', () => generate('mismatched text')), /approved synthetic input/)
    await assert.rejects(egress.allowOne('frozen text', () => generate('frozen text', 'https://example.test/embeddings')),
      /Unexpected non-loopback/)
    await egress.allowOne('frozen text', async () => {
      await generate('frozen text')
      await assert.rejects(generate('frozen text'), /Unexpected non-loopback/)
    })
    assert.equal(fake.mock.callCount(), 1)
    assert.deepEqual(egress.requests, [{ inputHash: replayHash('frozen text'), bytes: 11, status: 200 }])
  } finally { egress.close() }
})

test('only a missing synthetic input is dispatched once, with a separate reuse receipt', async t => {
  const endpoint = `${REPLAY_EMBEDDING_BASE}/embeddings`
  const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0.5)
  const fake = t.mock.method(inferenceTransport, 'fetch', async () => new Response(null, { status: 200 }))
  const client = { embeddingModel: REPLAY_EMBEDDING_MODEL, usage: { getUsage: () => [] }, embed: async (text: string) => {
    await inferenceTransport.fetch(endpoint, { method: 'POST',
      body: JSON.stringify({ model: REPLAY_EMBEDDING_MODEL, input: [text] }) })
    return vector
  } } as unknown as ModelClient
  const egress = observeReplayEgress()
  try {
    const results = await fillReplayVectors([{
      task: { prompt: 'registered question' }, searches: [{ query: 'registered question' }],
      thoughts: [{ content: 'retained synthetic body' }],
      reusableVectors: new Map([[replayHash('retained synthetic body'), vector]]),
    }], client, { organizationId: uuid(1), actorId: uuid(2) }, egress)
    assert.equal(fake.mock.callCount(), 2)
    assert.deepEqual(results.reused, [replayHash('retained synthetic body')])
    assert.deepEqual(results.requested.map(row => row.inputHash),
      [replayHash(REPLAY_UNRELATED_QUESTION), replayHash('registered question')])
    assert.equal(results.vectors.size, 3)
  } finally { egress.close() }
})
