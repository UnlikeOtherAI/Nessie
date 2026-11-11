import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecisionModelClient } from '@nessie/runtime'

import { gateRecall, RECALL_GATE_MINIMUM_PROBABILITY, selectJudgedRecall } from '../src/recall-gate.js'

/**
 * Jev is a stub: these pin what a recall keeps once Jev has answered, and what
 * Jev is shown. The requests are Czech, slang and misspelt on purpose — the
 * code never reads them.
 */

const usage = { actorId: 'user', organizationId: 'org' }

type Asked = { state: Record<string, unknown>; questions: string[]; timeoutMs?: number }

/** Answers by the memory's 1-based position; an unlisted one is an unsure "related". */
const jev = (answers: Record<number, ['related' | 'unrelated', number]>, asked: Asked[] = []): DecisionModelClient => ({
  evaluate: async (input) => {
    asked.push({ questions: Object.keys(input.questions), state: input.state, timeoutMs: input.timeoutMs })
    return Object.fromEntries(Object.keys(input.questions).map((id) => {
      const [choice, probability] = answers[Number(id.replace('memory_', ''))] ?? ['related', 0.5]
      const other = choice === 'related' ? 'unrelated' : 'related'
      const probabilities = { [choice]: probability, [other]: 1 - probability }
      return [id, { type: 'choice' as const, choice, probabilities }]
    }))
  },
})

const ranked = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((id) => ({ id, text: `memory ${id}` }))

test('a sure "unrelated" drops a memory the search would have loaded', async () => {
  const judgement = await gateRecall(jev({ 2: ['unrelated', 0.97], 4: ['unrelated', 0.91] }), {
    before: [], candidates: ranked, request: 'kam poslat fakturu pro Acme?',
  }, usage)
  assert.deepEqual(selectJudgedRecall(ranked, judgement, 5).map((memory) => memory.id), ['a', 'c', 'e'])
})

test('doubt keeps what the search ranked first, and brings nothing in from below the cut', async () => {
  const judgement = await gateRecall(jev({ 1: ['unrelated', 0.6], 3: ['unrelated', 0.89], 8: ['related', 0.85] }), {
    before: [], candidates: ranked, request: 'whats the wifi pasword again lol',
  }, usage)
  assert.deepEqual(selectJudgedRecall(ranked, judgement, 5).map((memory) => memory.id), ['a', 'b', 'c', 'd', 'e'])
})

test('a sure "related" comes first wherever the search ranked it, inside the same limit', async () => {
  const judgement = await gateRecall(jev({ 7: ['related', 0.95], 2: ['related', 0.92], 9: ['related', 0.99] }), {
    before: [], candidates: ranked, request: 'Bereite die Rechnung für Borealis vor',
  }, usage)
  // b, g and i are confirmed; the rest of the limit is the search's own first five, in its order.
  assert.deepEqual(selectJudgedRecall(ranked, judgement, 5).map((memory) => memory.id), ['b', 'g', 'i', 'a', 'c'])
  assert.deepEqual(selectJudgedRecall(ranked, judgement, 2).map((memory) => memory.id), ['b', 'g'])
})

test('a prompt nothing answers keeps nothing when Jev is sure of every memory', async () => {
  const five = ranked.slice(0, 5)
  const judgement = await gateRecall(
    jev(Object.fromEntries(five.map((_memory, index) => [index + 1, ['unrelated', 0.96] as ['unrelated', number]]))),
    { before: [], candidates: five, request: 'díky moc!' }, usage,
  )
  assert.deepEqual(selectJudgedRecall(five, judgement, 5), [])
})

test('the minimum is the bar itself: an answer exactly at it counts', async () => {
  const judgement = await gateRecall(jev({ 1: ['unrelated', RECALL_GATE_MINIMUM_PROBABILITY] }), {
    before: [], candidates: ranked.slice(0, 2), request: 'ok',
  }, usage)
  assert.deepEqual(selectJudgedRecall(ranked.slice(0, 2), judgement, 5).map((memory) => memory.id), ['b'])
})

test('a failure, a timeout or nothing to judge loads what the search ranked first', async () => {
  const failing: DecisionModelClient = { evaluate: async () => { throw new Error('ledger down') } }
  const failed = await gateRecall(failing, { before: [], candidates: ranked, request: 'cokoli' }, usage)
  assert.equal(failed, null)
  assert.deepEqual(selectJudgedRecall(ranked, failed, 5).map((memory) => memory.id), ['a', 'b', 'c', 'd', 'e'])

  const asked: Asked[] = []
  assert.equal(await gateRecall(jev({}, asked), { before: [], candidates: [], request: 'cokoli' }, usage), null)
  assert.equal(asked.length, 0)
})

test('Jev reads the request, the turns before it and each memory, cut to size, and is not waited on long', async () => {
  const asked: Asked[] = []
  const long = 'x'.repeat(5_000)
  await gateRecall(jev({}, asked), {
    before: [
      { content: 'one', role: 'user' }, { content: 'two', role: 'assistant' }, { content: 'three', role: 'user' },
      { content: long, role: 'assistant' }, { content: 'a co Německo?', role: 'user' },
    ],
    candidates: [{ id: 'm1', text: long }, { id: 'm2', text: 'short' }],
    request: long,
  }, usage)
  const [{ questions, state, timeoutMs }] = asked as [Asked]
  assert.deepEqual(questions, ['memory_1', 'memory_2'])
  assert.equal(timeoutMs, 1_500)
  const before = state['conversation_before_it'] as { content: string; role: string }[]
  // The oldest turn falls off; a long one is an excerpt.
  assert.deepEqual(before.map((turn) => turn.role), ['assistant', 'user', 'assistant', 'user'])
  assert.equal(before[0]!.content, 'two')
  assert.ok(before[2]!.content.length < 500)
  assert.ok((state['latest_request'] as string).length < 2_100)
  const memories = state['memories'] as { memory: number; text: string }[]
  assert.deepEqual(memories.map((memory) => memory.memory), [1, 2])
  assert.ok(memories[0]!.text.length < 600)
})

test('a state too long for Jev to read whole is not judged', async () => {
  const asked: Asked[] = []
  const many = Array.from({ length: 60 }, (_unused, index) => ({ id: `m${index}`, text: 'ž'.repeat(500) }))
  assert.equal(await gateRecall(jev({}, asked), { before: [], candidates: many, request: 'cokoli' }, usage), null)
  assert.equal(asked.length, 0)
})
