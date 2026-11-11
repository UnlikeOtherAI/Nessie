import assert from 'node:assert/strict'
import test from 'node:test'
import type { DecisionModelClient } from '@nessie/runtime'

import { createRecallJudge, turnsBeforeRequest } from './recall-judge.js'
import type { RunContext, StoredConversationMessage } from './types.js'

/**
 * Which runs have a relevance judge, and what it is shown of the conversation.
 * Jev is a stub; the messages are Czech and slang on purpose — the code never
 * reads them.
 */

const payload = {
  actorContext: {
    actionContext: { effectiveUserId: 'user-1', requestId: 'request-1' },
    actor: { actorId: 'user-1', actorType: 'user', roles: ['member'] },
    tenant: { organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' },
  },
} as never

const context = (overrides: { agent?: object; run?: object } = {}): RunContext => ({
  agent: { agentKind: 'shared', id: 'agent-1', ...overrides.agent },
  run: { id: 'run-1', ...overrides.run },
}) as never

const turn = (
  role: StoredConversationMessage['role'], content: string, extra: Partial<StoredConversationMessage> = {},
): StoredConversationMessage => ({ content, id: `message-${content}`, role, ...extra })

type Asked = { questions: string[]; state: Record<string, unknown>; usage: Record<string, unknown> }

const jev = (asked: Asked[], unrelated: number[] = []): DecisionModelClient => ({
  evaluate: async (input) => {
    asked.push({ questions: Object.keys(input.questions), state: input.state, usage: input.usage as never })
    return Object.fromEntries(Object.keys(input.questions).map((id) => {
      const drop = unrelated.includes(Number(id.replace('memory_', '')))
      return [id, { type: 'choice' as const, choice: drop ? 'unrelated' : 'related',
        probabilities: drop ? { related: 0.03, unrelated: 0.97 } : { related: 0.5, unrelated: 0.5 } }]
    }))
  },
})

test('the turns before the request leave out the request itself, notices and withheld turns', () => {
  const conversation = [
    turn('user', 'máme hotovej ten report?'),
    turn('system', 'a scheduled kickoff'),
    turn('assistant', 'Agent joined the room.', { applicationNotice: true }),
    { content: '[a message you cannot read]', role: 'user' as const },
    turn('assistant', 'Jo, je v Docs.'),
    turn('user', '  a pošleš ho Petře?  '),
  ]
  assert.deepEqual(turnsBeforeRequest(conversation, 'a pošleš ho Petře?'), [
    { content: 'máme hotovej ten report?', role: 'user' },
    { content: 'Jo, je v Docs.', role: 'assistant' },
  ])
  // A request the window does not end with (a direct prompt) leaves every turn before it.
  assert.equal(turnsBeforeRequest(conversation, 'something else').length, 3)
})

test('a run has a judge only on the organisation lane, with Jev to ask', () => {
  const asked: Asked[] = []
  const input = { conversation: [], request: 'kde je ta smlouva?' }
  assert.ok(createRecallJudge({ decisionClient: jev(asked) }, context(), payload, input))
  assert.equal(createRecallJudge({}, context(), payload, input), null)
  assert.equal(createRecallJudge({ decisionClient: jev(asked) }, context(), payload, { ...input, request: '  ' }), null)
  for (const lane of [
    { run: { personalInferenceSnapshot: { provider: 'chatgpt' } } },
    { agent: { modelSubscriptionId: 'subscription-1' } },
    { agent: { localInferenceBindingId: 'binding-1' } },
  ]) {
    assert.equal(createRecallJudge({ decisionClient: jev(asked) }, context(lane), payload, input), null)
  }
  assert.equal(asked.length, 0)
})

test('the judge reads twice the count, as the run, and keeps at most the count', async () => {
  const asked: Asked[] = []
  const judge = createRecallJudge({ decisionClient: jev(asked, [1, 3]) }, context(), payload, {
    conversation: [turn('user', 'faktura pro Acme'), turn('user', 'a kam ji poslat??')],
    request: 'a kam ji poslat??',
  })
  assert.ok(judge)
  assert.equal(judge.depth(5), 10)
  const ranked = Array.from({ length: 14 }, (_unused, index) => ({ id: `m${index + 1}`, note: `note ${index + 1}` }))
  const kept = await judge.select(ranked, (memory) => memory.note, 5)
  assert.deepEqual(kept.map((memory) => memory.id), ['m2', 'm4', 'm5'])
  const [{ questions, state, usage }] = asked as [Asked]
  assert.equal(questions.length, 10)
  assert.equal(state['latest_request'], 'a kam ji poslat??')
  assert.deepEqual(state['conversation_before_it'], [{ content: 'faktura pro Acme', role: 'user' }])
  const shown = (state['memories'] as { text: string }[]).slice(0, 2).map((memory) => memory.text)
  assert.deepEqual(shown, ['note 1', 'note 2'])
  assert.equal(usage['organizationId'], 'org-1')
  assert.equal(usage['userId'], 'user-1')
  assert.equal(usage['runId'], 'run-1')

  // No room left: nothing is kept and Jev is not asked.
  assert.deepEqual(await judge.select(ranked, (memory) => memory.note, 0), [])
  assert.equal(asked.length, 1)
})
