import assert from 'node:assert/strict'
import test from 'node:test'
import type { InvocationRecord } from '@nessie/runtime'
import { reviewDiscovery } from './discovery-review.js'
import { coverProviderInputComponent } from './provenanced-provider-input.js'
import { finalAnswerInference } from '../agentic-loop.fixture.js'

const messages = [coverProviderInputComponent(
  { role: 'user', content: 'Find the deployment decision.' }, 'direct_prompt',
)]
const evidence = { emptySearches: 2, discoveryCalls: 2, recent: [],
  proposed: [{ tool: 'kb_list', arguments: {} }] }

test('clear Jev admission avoids a generative reviewer; all evidence stays on the supplied route', async () => {
  const result = await reviewDiscovery({
    messages, initialMessages: [], evidence, invocationSink: [],
    inference: {
      decide: async request => {
        assert.match(String(request.state.request), /deployment decision/)
        return { continuation: { type: 'choice', choice: 'continue', probabilities: { continue: 0.95, review: 0.05 } } }
      },
      runUtility: async () => { assert.fail('extra generative review') },
    },
  })
  assert.equal(result?.decision, 'continue')
})

test('local fallback meters a malformed verdict and permits normal continuation', async () => {
  const sink: InvocationRecord[] = []
  const invocation = { id: 'test-review' } as unknown as InvocationRecord
  let calls = 0
  const result = await reviewDiscovery({
    messages, initialMessages: [], evidence, invocationSink: sink,
    inference: {
      decide: null,
      runUtility: async (_messages, tools, options) => {
        calls += 1
        assert.deepEqual(tools, [])
        assert.equal(options?.utilityPurpose, 'reviewer')
        assert.equal(options?.maxOutputTokens, 1200)
        assert.equal(options?.responseFormat, undefined)
        assert.equal(options?.allowEmptySuccess, true)
        assert.deepEqual(options?.invocationMetadata?.('not json'),
          { reviewKind: 'discovery_continuation', discoveryVerdict: 'invalid' })
        return { ...finalAnswerInference('{"decision":"continue","reason":"A scoped'), invocations: [invocation] }
      },
    },
  })
  assert.equal(calls, 1)
  assert.equal(result, null)
  assert.equal(sink[0], invocation)
})

test('a Jev outage falls back to a written critique; missing request grants no refusal', async () => {
  let calls = 0
  const inference = {
    decide: async () => { throw new Error('unavailable') },
    runUtility: async () => {
      calls += 1
      return finalAnswerInference(JSON.stringify({ decision: 'redirect', reason: 'Unrelated folders.',
        nextStep: 'Ask for the project link.' }))
    },
  }
  const result = await reviewDiscovery({ messages, initialMessages: [], evidence, invocationSink: [], inference })
  assert.equal(result?.decision, 'redirect')
  assert.equal(calls, 1)
  const noRequest = await reviewDiscovery({
    messages: [], initialMessages: [], evidence, invocationSink: [], inference,
  })
  assert.equal(noRequest, null)
  assert.equal(calls, 1)
})

test('person cancellation propagates instead of being converted into a verdict', async () => {
  const abort = new AbortController()
  const stopped = new Error('person stopped')
  abort.abort(stopped)
  await assert.rejects(reviewDiscovery({
    messages, initialMessages: [], evidence, invocationSink: [], signal: abort.signal,
    inference: { decide: async () => { throw stopped },
      runUtility: async () => { assert.fail('cancelled reviewer continued') } },
  }), error => error === stopped)
})
