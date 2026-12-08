import assert from 'node:assert/strict'
import test from 'node:test'

import { runToolRounds, STALLED_ROUNDS, type ChatLoopMessage, type ChatToolCall } from '../src/services/chat-tool-loop.js'

// Both designers' rounds: no count ends them, only a model that stops calling,
// rounds that add nothing, or a browser that has gone.

const call = (args: string, id: number): ChatToolCall => ({ argsBuffer: args, id: `call-${id}`, name: 'email_set' })

const rounds = async (input: { argsFor: (round: number) => string | null; goneAfter?: number }) => {
  let turns = 0
  const messages: ChatLoopMessage[] = []
  const result = await runToolRounds({
    messages,
    gone: () => input.goneAfter !== undefined && turns >= input.goneAfter,
    turn: async () => {
      const args = input.argsFor(turns)
      turns += 1
      return { reasoning: '', hasText: args === null, toolCalls: args === null ? [] : [call(args, turns)] }
    },
    answers: () => true,
    answer: async (toolCall) => `Changed: ${toolCall.argsBuffer}`,
  })
  return { ...result, turns, messages }
}

test('rounds that keep adding something run until the model stops calling', async () => {
  const done = await rounds({ argsFor: (round) => round < 200 ? `{"nadpis":${round}}` : null })
  assert.deepEqual([done.stalled, done.hasText, done.turns], [false, true, 201])
  assert.equal(done.messages.length, 400)
})

test('rounds that only repeat what they already had are ended', async () => {
  // Two settings written back and forth: after the first of each, nothing is new.
  const done = await rounds({ argsFor: (round) => `{"barva":${round % 2}}` })
  assert.deepEqual([done.stalled, done.turns], [true, 2 + STALLED_ROUNDS])
})

test('a browser that has gone ends the rounds', async () => {
  const done = await rounds({ argsFor: (round) => `{"n":${round}}`, goneAfter: 4 })
  assert.deepEqual([done.stalled, done.turns], [false, 4])
})
