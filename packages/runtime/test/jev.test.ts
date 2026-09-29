import assert from 'node:assert/strict'
import test from 'node:test'

import { checkEach, pickOne, type ChoiceQuestion } from '@deep/agent'

import {
  createLedgerDecisionClient,
  DecisionInputLimitError,
  MAX_QUESTION_BYTES,
  type DecisionModelClient,
} from '../src/decision-model.js'
import { ProviderInvocationError } from '../src/inference/types.js'
import { askAll, createJevDecider, type JevLane } from '../src/jev.js'
import type { PinnedFetch } from '../src/url-safety.js'

/**
 * The transport under the helper: what a null lane answers, that the packer
 * measures exactly what the client sends, which failures become outcomes and
 * which stay fatal, and that the component is stamped on every request.
 */

const usage = {
  organizationId: 'org', actorId: 'user', actorType: 'user' as const, userId: 'user', teamId: 'team',
  requestId: 'message-1',
}
const state = { latest_message: 'kolik ze to bylo?? budget' }
const questions: Record<string, ChoiceQuestion> = {
  response: { instructions: 'How should the agent respond?', options: { act: 'Do it.', reply: 'Write back.' } },
  reaction: { instructions: 'Which reaction?', options: { agree: '👍', thanks: '❤️' } },
}

/** A fake Ledger client that records what it is asked and answers every question with `choice`. */
const client = (choice = 'reply', probability = 0.9) => {
  const seen: Array<Parameters<DecisionModelClient['evaluate']>[0]> = []
  const fake: DecisionModelClient = {
    evaluate: async (input) => {
      seen.push(input)
      return Object.fromEntries(Object.keys(input.questions).map((id) =>
        [id, { type: 'choice' as const, choice, probabilities: { [choice]: probability } }]))
    },
  }
  return { client: fake, seen }
}

const failing = (error: unknown): DecisionModelClient => ({ evaluate: async () => { throw error } })

const lane = (of: DecisionModelClient): JevLane => ({ client: of, usage })

test('a null lane answers no_lane without a request, and still measures', async () => {
  const decider = createJevDecider(null, { component: 'run-decisions' })
  assert.deepEqual(
    await decider.decide({ questions, signal: new AbortController().signal, state }),
    { outcome: 'unavailable', reason: 'no_lane' },
  )
  assert.ok(decider.measure(state, questions).requestBytes > 0)
  assert.deepEqual(await askAll(decider, { questions, state }), { outcome: 'unavailable', reason: 'no_lane' })
})

test('the decider measures exactly the bytes the Ledger client sends', async () => {
  let sent = ''
  const ledger = createLedgerDecisionClient({
    apiKey: 'synthetic-test-key',
    baseUrl: 'https://ledger.unlikeotherai.com/v1/openai',
    transport: {
      fetchImpl: (async (_url, init) => {
        sent = init?.body as string
        return Response.json({
          answers: Object.fromEntries(Object.keys(questions).map((id) => [id, {
            type: 'choice', choice: Object.keys(questions[id]!.options)[0],
            probabilities: Object.fromEntries(Object.keys(questions[id]!.options).map((key, index) =>
              [key, index === 0 ? 0.8 : 0.2])),
          }])),
          usage: { inputTokens: 1, outputTokens: 1 },
        })
      }) as PinnedFetch,
      resolveHost: async () => ['8.8.8.8'],
    },
  })
  const decider = createJevDecider(lane(ledger), { component: 'run-decisions' })
  const measured = decider.measure(state, questions)
  const answered = await decider.decide({ questions, signal: new AbortController().signal, state })
  assert.equal(answered.outcome, 'answered')
  assert.equal(Buffer.byteLength(sent, 'utf8'), measured.requestBytes)
  for (const [id, question] of Object.entries(questions)) {
    const alone = JSON.stringify({ ...JSON.parse(sent), questions: { [id]: JSON.parse(sent).questions[id] } })
    assert.equal(measured.questionBytes[id], Buffer.byteLength(alone, 'utf8'), question.instructions)
  }
})

test('the component is stamped on every request, over whatever the lane carried', async () => {
  const fake = client()
  const decider = createJevDecider(
    { client: fake.client, usage: { ...usage, systemComponent: 'orchestrator' } },
    { component: 'channel-decisions', timeoutMs: 1_500 },
  )
  const response = await askAll(decider, { questions, state })
  assert.equal(response.outcome, 'answered')
  assert.equal(fake.seen[0]!.usage.systemComponent, 'channel-decisions')
  assert.equal(fake.seen[0]!.usage.organizationId, 'org')
  assert.equal(fake.seen[0]!.timeoutMs, 1_500)
  // The wire shape is the client's: typed choice questions with `criteria`.
  assert.deepEqual(fake.seen[0]!.questions.response, {
    type: 'choice', instructions: 'How should the agent respond?', criteria: { act: 'Do it.', reply: 'Write back.' },
  })
  assert.deepEqual(Object.keys(fake.seen[0]!.questions), ['response', 'reaction'])
})

test('an abort or a timeout is a timeout outcome; any other failure is an error outcome', async () => {
  const controller = new AbortController()
  const stalled: DecisionModelClient = {
    evaluate: ({ signal }) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    }),
  }
  const decider = createJevDecider(lane(stalled), { component: 'run-decisions' })
  const pending = decider.decide({ questions, signal: controller.signal, state })
  controller.abort()
  assert.deepEqual(await pending, { outcome: 'unavailable', reason: 'timeout' })

  const clientTimeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
  const timedOut = createJevDecider(lane(failing(clientTimeout)), { component: 'run-decisions' })
  assert.deepEqual(
    await timedOut.decide({ questions, signal: new AbortController().signal, state }),
    { outcome: 'unavailable', reason: 'timeout' },
  )

  const down = createJevDecider(lane(failing(new Error('ledger unavailable'))), { component: 'run-decisions' })
  assert.deepEqual(await askAll(down, { questions, state }), { outcome: 'unavailable', reason: 'error' })
})

const creditRefusal = () => new ProviderInvocationError(
  'vercel evaluate request failed with HTTP 402',
  {
    finishReason: 'error', invocationId: 'invocation-402', latencyMs: 1, model: 'typesafe-ai/jev',
    operationType: 'other', provider: 'vercel', requestId: 'request-402', usage: {},
  },
  undefined,
  { creditRefusal: 'ledger', providerCode: 'budget_exceeded', statusCode: 402 },
)

test('exhausted credits and a post-packing limit refusal are rethrown, through every shape', async () => {
  const refusal = creditRefusal()
  const broke = createJevDecider(lane(failing(refusal)), { component: 'run-decisions' })
  await assert.rejects(askAll(broke, { questions, state }), (error) => error === refusal)
  await assert.rejects(
    pickOne(broke, { instructions: 'q', minimum: 0.8, options: [{ id: 'a', text: 'A' }], state }),
    (error) => error === refusal,
  )
  await assert.rejects(
    checkEach(broke, { instructions: '', items: [{ id: 'i', no: 'n', question: 'q', yes: 'y' }], minimum: 0.8, state }),
    (error) => error === refusal,
  )

  const limit = new DecisionInputLimitError('request_bytes')
  const buggy = createJevDecider(lane(failing(limit)), { component: 'run-decisions' })
  await assert.rejects(askAll(buggy, { questions, state }), (error) => error === limit)
})

test('askAll packs the questions under the caps and reads them as one', async () => {
  const fake = client('agree', 0.95)
  const decider = createJevDecider(lane(fake.client), { component: 'memory-capture' })
  // Three questions that each fit a request, two of which fill one: the
  // request cap is twice the question cap, so any two that fit alone fit together.
  const wide = 'w'.repeat(MAX_QUESTION_BYTES - 7_000)
  const split: Record<string, ChoiceQuestion> = {
    first: { instructions: wide, options: { agree: 'a', thanks: 'b' } },
    second: { instructions: wide, options: { agree: 'a', thanks: 'b' } },
    third: { instructions: wide, options: { agree: 'a', thanks: 'b' } },
  }
  const response = await askAll(decider, { questions: split, state: {} })
  assert.equal(response.outcome, 'answered')
  if (response.outcome !== 'answered') throw new Error('unreachable')
  assert.deepEqual(Object.keys(response.answers).sort(), ['first', 'second', 'third'])
  assert.deepEqual(response.answers.first, { choice: 'agree', probabilities: { agree: 0.95 } })
  assert.equal(fake.seen.length, 2, 'the packer split them; the caller never chunked')
  assert.deepEqual(fake.seen.map((request) => Object.keys(request.questions)), [['first', 'second'], ['third']])

  // One question too large alone: the whole fold is unavailable, with no call.
  const before = fake.seen.length
  const huge = { first: { instructions: 'x'.repeat(MAX_QUESTION_BYTES + 1), options: { agree: 'a', thanks: 'b' } } }
  const refused = await askAll(decider, { questions: huge, state: {} })
  assert.deepEqual(refused, { outcome: 'unavailable', reason: 'too_large' })
  assert.equal(fake.seen.length, before)

  // One failed request of several fails the fold: an audit that reads every id back needs every answer.
  let calls = 0
  const flaky: DecisionModelClient = {
    evaluate: async (input) => {
      calls += 1
      if (calls === 2) throw new Error('ledger hiccup')
      return fake.client.evaluate(input)
    },
  }
  assert.deepEqual(
    await askAll(createJevDecider(lane(flaky), { component: 'memory-capture' }), { questions: split, state: {} }),
    { outcome: 'unavailable', reason: 'error' },
  )
})

test('a state that is not an object of named facts is a programming error', () => {
  const decider = createJevDecider(null, { component: 'run-decisions' })
  assert.throws(() => decider.measure('bare text', questions), TypeError)
})
