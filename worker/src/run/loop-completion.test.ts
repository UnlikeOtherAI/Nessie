import assert from 'node:assert/strict'
import test from 'node:test'
import type { InferenceResult, ProviderMessage } from '@nessie/runtime'
import { mapMessagesToResponses } from '@nessie/runtime/responses-input'

import {
  MAX_COMPLETION_REVIEWS_PER_RUN,
  MAX_REVIEWS_WITHOUT_WORK,
  resolveLoopCompletion,
} from './loop-completion.js'

/**
 * The completion boundary's one structural stop: a run sent back again and
 * again that only re-answers is published as it stands. The reviewer is a
 * stub; the answers are Czech and slang on purpose — the code never reads
 * them.
 */

const answer = (text: string): InferenceResult =>
  ({ finishReason: 'stop', invocations: [], outputText: text, toolCalls: [] }) as never
const toolCall = (): InferenceResult => ({
  finishReason: 'tool_calls', invocations: [], outputText: '',
  toolCalls: [{ arguments: {}, toolCallId: 'call-1', toolName: 'kb_page_read' }],
}) as never

const boundary = (verdicts: boolean[]) => {
  const followUp = { attempts: 0, withoutWork: 0 }
  const messages: ProviderMessage[] = []
  const reviewed: string[] = []
  const step = (result: InferenceResult) => resolveLoopCompletion({
    allInvocations: [],
    cancelled: async () => false,
    deliveredToConversation: false,
    followUp,
    lastAssistantText: '',
    messages,
    outputFinalization: { noTools: false, pending: false, reason: null, used: false },
    result,
    reviewCompletion: async (_messages, text) => {
      reviewed.push(text)
      const needsFollowUp = verdicts.shift() ?? true
      return { invocations: [], needsFollowUp, reason: needsFollowUp ? 'Ještě to není hotové.' : 'Hotovo.' }
    },
    safeOutputText: result.outputText ?? '',
  })
  return { followUp, messages, reviewed, step }
}

test('a run that only re-answers is reviewed up to the limit in a row, then published as it stands', async () => {
  const run = boundary([])
  for (let round = 1; round <= MAX_REVIEWS_WITHOUT_WORK; round += 1) {
    assert.deepEqual(await run.step(answer(`nejde to, nemám přístup (${round})`)), { kind: 'continue' })
  }
  assert.equal(run.reviewed.length, MAX_REVIEWS_WITHOUT_WORK)
  // Each rejection left the answer and the reviewer's reason for the run to act on.
  assert.equal(run.messages.filter((message) => message.role === 'assistant').length, MAX_REVIEWS_WITHOUT_WORK)
  assert.equal(run.messages.filter((message) => message.role === 'system').length, MAX_REVIEWS_WITHOUT_WORK)
  const wire = mapMessagesToResponses(run.messages, { vision: false })
  const comments = wire.input.filter(item => 'role' in item && item.role === 'user')
  assert.equal(comments.length, MAX_REVIEWS_WITHOUT_WORK)
  assert.match(JSON.stringify(comments), /Ještě to není hotové/)
  assert.doesNotMatch(JSON.stringify(wire.input.filter(item => 'role' in item && item.role === 'developer')),
    /Ještě to není hotové/)

  const last = await run.step(answer('fakt to nejde, potřebuju přístup od admina'))
  assert.deepEqual(last, { kind: 'finish', text: 'fakt to nejde, potřebuju přístup od admina' })
  assert.equal(run.reviewed.length, MAX_REVIEWS_WITHOUT_WORK, 'the answer past the limit is not reviewed')
  assert.equal(run.followUp.attempts, MAX_REVIEWS_WITHOUT_WORK)
})

test('tool work resets the consecutive streak, while total reviews per run still stay bounded', async () => {
  const run = boundary([])
  for (let round = 1; round < MAX_REVIEWS_WITHOUT_WORK; round += 1) {
    assert.deepEqual(await run.step(answer(`uz to mam lol (${round})`)), { kind: 'continue' })
  }
  assert.equal(run.followUp.withoutWork, MAX_REVIEWS_WITHOUT_WORK - 1)
  assert.deepEqual(await run.step(toolCall()), { kind: 'tools' })
  assert.equal(run.followUp.withoutWork, 0)
  // After tool work, remaining reviews up to MAX_COMPLETION_REVIEWS_PER_RUN are allowed,
  // then the answer is published as it stands even if tool work runs again.
  const remaining = MAX_COMPLETION_REVIEWS_PER_RUN - (MAX_REVIEWS_WITHOUT_WORK - 1)
  for (let round = 1; round <= remaining; round += 1) {
    assert.deepEqual(await run.step(answer(`další pokus (${round})`)), { kind: 'continue' })
  }
  assert.equal(run.reviewed.length, MAX_COMPLETION_REVIEWS_PER_RUN)
  assert.deepEqual(await run.step(toolCall()), { kind: 'tools' })
  assert.equal(run.followUp.withoutWork, 0)
  assert.deepEqual(await run.step(answer('poslední')), { kind: 'finish', text: 'poslední' })
  assert.equal(run.reviewed.length, MAX_COMPLETION_REVIEWS_PER_RUN)
  assert.equal(run.followUp.attempts, MAX_COMPLETION_REVIEWS_PER_RUN)
})

test('an accepted answer finishes as before, however many reviews came first', async () => {
  const run = boundary([true, true, false])
  assert.deepEqual(await run.step(answer('Entwurf')), { kind: 'continue' })
  assert.deepEqual(await run.step(answer('noch ein Versuch')), { kind: 'continue' })
  assert.deepEqual(await run.step(answer('Fertig: die Datei liegt in Docs.')),
    { kind: 'finish', text: 'Fertig: die Datei liegt in Docs.' })
  assert.equal(run.reviewed.length, 3)
})
