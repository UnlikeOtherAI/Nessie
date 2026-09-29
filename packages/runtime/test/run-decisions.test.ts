import assert from 'node:assert/strict'
import test from 'node:test'

import { MAX_QUESTION_BYTES, type DecisionModelClient } from '../src/decision-model.js'
import type { ProviderMessage } from '../src/inference/types.js'
import { createJevDecider, type JevLane } from '../src/jev.js'
import {
  COMPLETION_MINIMUM_PROBABILITY,
  completionDigest,
  judgeAnswerComplete,
  judgePreparedOutcome,
  judgeWatchDisposition,
  PREPARED_OUTCOME_MINIMUM_PROBABILITY,
  type PersonTurnPredicate,
} from '../src/run-decisions.js'

/**
 * Jev is a stub: these pin the evidence a run's judgements are asked over and
 * the rule that only a sure answer replaces the generative judge.
 */

const usage = { organizationId: 'org', actorId: 'agent-1', actorType: 'agent' as const }

const answering = (answers: Record<string, [string, number]>) => {
  const seen: Array<Parameters<DecisionModelClient['evaluate']>[0]> = []
  const lane: JevLane = { client: { evaluate: async (input) => {
    seen.push(input)
    return Object.fromEntries(Object.entries(input.questions).map(([id, question]) => {
      const [choice, probability] = answers[id] ?? [Object.keys(question.criteria)[0]!, 0.3]
      return [id, { type: 'choice' as const, choice, probabilities: { [choice]: probability } }]
    }))
  } }, usage }
  return { lane, seen }
}

const failing: JevLane = { client: { evaluate: async () => { throw new Error('timeout') } }, usage }

/** A null lane still measures, which is all the digest needs. */
const measure = createJevDecider(null, { component: 'run-decisions' })

const transcript: ProviderMessage[] = [
  { role: 'system', content: 'You are Ledger Clerk. '.repeat(400) },
  { role: 'user', content: 'mám tu dvě faktury od Alzy' },
  { role: 'assistant', content: 'Mám je zaúčtovat?' },
  { role: 'user', content: 'jo, obě, díky' },
  {
    role: 'assistant', content: null,
    toolCalls: [
      { toolCallId: 'c1', toolName: 'ledger_post', arguments: { invoice: 'A-1' } },
      { toolCallId: 'c2', toolName: 'ledger_post', arguments: { invoice: 'A-2' } },
    ],
  },
  { role: 'tool', toolCallId: 'c1', content: '{"posted":true}' },
  { role: 'tool', toolCallId: 'c2', content: '{"posted":false,"error":"duplicate"}' },
  { role: 'system', content: 'loop instruction' },
]

/** Every `user` turn in these transcripts is the person's own, unless a test says otherwise. */
const byPerson: PersonTurnPredicate = () => true

test('the completion digest carries the request, its lead-in, the work and the answer — not the system prompt', () => {
  const digest = completionDigest(measure, transcript, 'Hotovo, obě zaúčtované.', byPerson)!

  assert.equal(digest.latest_request, 'jo, obě, díky')
  assert.deepEqual(digest.conversation_before_it, [
    { role: 'user', content: 'mám tu dvě faktury od Alzy' },
    { role: 'assistant', content: 'Mám je zaúčtovat?' },
  ])
  assert.deepEqual(digest.work_this_turn, [
    { tool: 'ledger_post', arguments: '{"invoice":"A-1"}', result: '{"posted":true}' },
    { tool: 'ledger_post', arguments: '{"invoice":"A-2"}', result: '{"posted":false,"error":"duplicate"}' },
  ])
  assert.equal(digest.proposed_answer, 'Hotovo, obě zaúčtované.')
  assert.ok(!JSON.stringify(digest).includes('You are Ledger Clerk'))
})

test('a long turn keeps its latest work inside Jev\'s input limit and says how much it left out', () => {
  const long: ProviderMessage[] = [{ role: 'user', content: 'projdi všechno' }]
  for (let index = 0; index < 60; index += 1) {
    long.push({
      role: 'assistant', content: null,
      toolCalls: [{ toolCallId: `c${index}`, toolName: 'read_file', arguments: { index } }],
    })
    long.push({ role: 'tool', toolCallId: `c${index}`, content: 'y'.repeat(2_000) })
  }
  const digest = completionDigest(measure, long, 'Hotovo.', byPerson)!
  const steps = digest.work_this_turn as Array<{ arguments: string }>

  assert.ok(Buffer.byteLength(JSON.stringify(digest), 'utf8') <= MAX_QUESTION_BYTES)
  assert.ok(steps.length > 0 && steps.length < 60)
  assert.equal(steps.at(-1)!.arguments, '{"index":59}')
  assert.equal(digest.earlier_work_steps_omitted, 60 - steps.length)
})

test('only a sure "complete" skips the generative review', async () => {
  const sure = answering({ completion: ['complete', COMPLETION_MINIMUM_PROBABILITY] })
  assert.equal(await judgeAnswerComplete(sure.lane, transcript, 'Hotovo.', byPerson), true)
  assert.deepEqual(Object.keys(sure.seen[0]!.questions.completion!.criteria), ['complete', 'unfinished'])

  const unsure = answering({ completion: ['complete', 0.85] })
  assert.equal(await judgeAnswerComplete(unsure.lane, transcript, 'Hotovo.', byPerson), null)
  // Even a sure "unfinished" goes to the generative review: its reason is what the run is told.
  const unfinished = answering({ completion: ['unfinished', 0.99] })
  assert.equal(await judgeAnswerComplete(unfinished.lane, transcript, 'Hned to udělám.', byPerson), null)
  assert.equal(await judgeAnswerComplete(failing, transcript, 'Hotovo.', byPerson), null)
  assert.equal(await judgeAnswerComplete(null, transcript, 'Hotovo.', byPerson), null, 'no lane, no call')
})

test('a watch disposition is Jev\'s only when it is sure', async () => {
  const quiet = answering({ disposition: ['status', 0.9] })
  assert.equal(await judgeWatchDisposition(quiet.lane, 'Vše v pořádku, beze změn.'), 'status')
  assert.deepEqual(Object.keys(quiet.seen[0]!.questions.disposition!.criteria), ['post', 'status'])

  const finding = answering({ disposition: ['post', 0.95] })
  assert.equal(await judgeWatchDisposition(finding.lane, 'Disk je na 97 %!'), 'post')
  const unsure = answering({ disposition: ['status', 0.6] })
  assert.equal(await judgeWatchDisposition(unsure.lane, 'asi ok?'), null)
  assert.equal(await judgeWatchDisposition(failing, 'cokoli'), null)
})

test('a tool’s pictures are never taken for the request', () => {
  const pictures: ProviderMessage = { role: 'user', content: '[screenshot of the dashboard]' }
  const withPictures: ProviderMessage[] = [...transcript, pictures]
  const notPictures: PersonTurnPredicate = (message) => message !== pictures
  const digest = completionDigest(measure, withPictures, 'Hotovo.', notPictures)!

  assert.equal(digest.latest_request, 'jo, obě, díky')
  assert.equal((digest.work_this_turn as unknown[]).length, 2)
  // With no turn the person wrote left, there is nothing faithful to judge against.
  assert.equal(completionDigest(measure, withPictures, 'Hotovo.', () => false), null)
})

test('a prepared call counts as done only when Jev is sure its result shows it', async () => {
  const call = { arguments: { day: 'friday' }, result: '{"booked":true}', tool: 'room_book' }
  // A `checkEach` item: `yes` is done, `no` is not.
  const done = answering({ call_1: ['yes', PREPARED_OUTCOME_MINIMUM_PROBABILITY] })
  assert.equal(await judgePreparedOutcome(done.lane, [call]), true)
  assert.deepEqual(Object.keys(done.seen[0]!.questions.call_1!.criteria), ['no', 'yes'])
  assert.match(done.seen[0]!.questions.call_1!.instructions, /^The platform ran call 1 for the person/)

  // A refusal returned as ordinary output is exactly what this catches.
  const refused = answering({ call_1: ['no', 0.97] })
  assert.equal(await judgePreparedOutcome(refused.lane, [{ ...call, result: 'You cannot modify this project.' }]), false)
  assert.equal(await judgePreparedOutcome(answering({ call_1: ['yes', 0.8] }).lane, [call]), false)
  assert.equal(await judgePreparedOutcome(failing, [call]), false)
  assert.equal(await judgePreparedOutcome(done.lane, []), false)
})
