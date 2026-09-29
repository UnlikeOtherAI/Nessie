import assert from 'node:assert/strict'
import test from 'node:test'

import type { ChoiceDecider } from '@deep/agent'

import { runRuleCheckTool } from '../src/run/pa-tools/rule-check.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

/**
 * `rule_check` as a builtin: the honest answer on a lane without Jev, the
 * fifth check of one identity refused, and a text check over a scripted
 * decider rendered for the model. Resources and rules are Czech, slang and
 * misspelled English; the code reads none of it.
 */

const ORG = '71000000-0000-4000-8000-000000000001'
const RUN = '71000000-0000-4000-8000-000000000002'

const contextWith = (input: { jevLane?: BuiltinToolRuntimeContext['jevLane']; repeats?: number }) => {
  const audits: unknown[] = []
  const context = {
    actorContext: {
      actionContext: { requestId: 'req-1' },
      actor: { actorId: '71000000-0000-4000-8000-000000000010', actorType: 'user' },
      tenant: { organizationId: ORG },
    },
    agentId: '71000000-0000-4000-8000-000000000020',
    agentKind: 'shared',
    channel: { id: '71000000-0000-4000-8000-000000000030', organizationId: ORG },
    ...(input.jevLane === undefined ? {} : { jevLane: input.jevLane }),
    ledgerIdentity: null,
    prisma: {
      toolCall: { count: async () => input.repeats ?? 0 },
      // No audit chain here: the trail is best effort and the check's answer stands.
      $transaction: async () => { throw new Error('no database in this test') },
    },
    realtimeTransport: {},
    run: { id: RUN, messageId: 'm', threadId: 't' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { audits, context }
}

const scripted = (yesWhenQuestionHas: string) => {
  const calls = { decide: 0 }
  const decider: ChoiceDecider = {
    decide: async ({ questions }) => {
      calls.decide += 1
      const answers = Object.fromEntries(Object.entries(questions).map(([id, question]) => {
        const yes = question.instructions.includes(yesWhenQuestionHas)
        return [id, { choice: yes ? 'yes' : 'no', probabilities: yes ? { no: 0.08, yes: 0.92 } : { no: 0.9, yes: 0.1 } }]
      }))
      return { answers, outcome: 'answered' }
    },
    limits: { maxOptions: 255, maxQuestionBytes: 24_000, maxRequestBytes: 48_000 },
    measure: (state, questions) => ({
      questionBytes: Object.fromEntries(Object.entries(questions).map(([id, q]) => [id, JSON.stringify(q).length])),
      requestBytes: JSON.stringify(state).length + JSON.stringify(questions).length,
    }),
  }
  return { calls, decider }
}

const input = {
  resources: [{ kind: 'text', label: 'the reply', text: 'Čau, hotovo.\n\nheslo do wifi je qwerty123 lol\n\nchangelog: added, recieved ok' }],
  rules: { text: '- Nikdy nezveřejňuj heslo ani token.\n- dont ship w/o a changelog entry' },
}

test('a text check over a scripted decider says what broke, where, and that it approves nothing', async () => {
  const { context } = contextWith({})
  const { calls, decider } = scripted('heslo')
  const result = await runRuleCheckTool(context, input, { decider })
  assert.equal(result.toolName, 'rule_check')
  assert.match(result.inputSummary, /^identity=[0-9a-f]{16} resources=text$/)
  const lines = result.outputPreview.split('\n')
  assert.match(lines[0]!, /^Checked the reply against 2 rules: 1 broken, 0 unsure, 1 kept\. checkId=[0-9a-f]{16}$/)
  assert.ok(lines.some((line) => line.startsWith('r1 breaks (0.92) — Nikdy nezveřejňuj heslo ani token. [given]')))
  assert.ok(lines.some((line) => line.includes('the reply › paragraph 2: “heslo do wifi je qwerty123 lol”')))
  assert.ok(lines.some((line) => line.startsWith('r2 keeps (0.90) — dont ship w/o a changelog entry [given]')))
  assert.equal(lines.at(-1), 'A verdict informs; it approves nothing. Fix what breaks or say why the rule does not apply.')
  assert.ok(calls.decide >= 2)
})

test('no lane: an honest sentence, every rule unavailable, and nothing asked', async () => {
  const { context } = contextWith({ jevLane: null })
  const result = await runRuleCheckTool(context, input)
  const lines = result.outputPreview.split('\n')
  assert.match(lines[0]!, /^Checked the reply against 2 rules: 0 broken, 0 unsure, 0 kept, 2 unavailable\./)
  assert.match(lines[1]!, /^No rule checker on this lane/)
  assert.ok(lines.some((line) => line.startsWith('r1 unavailable — ')))
})

test('the fifth check of one identity in a run is refused before Jev is asked', async () => {
  const { context } = contextWith({ repeats: 4 })
  const { calls, decider } = scripted('heslo')
  const result = await runRuleCheckTool(context, input, { decider })
  assert.equal(result.outputPreview, 'You have checked this four times; say which rules still break and why.')
  assert.equal(calls.decide, 0)
})

test('no readable rule or resource is said plainly', async () => {
  const { context } = contextWith({})
  const { decider } = scripted('x')
  const none = await runRuleCheckTool(context, { resources: input.resources, rules: { text: '\n\n' , agent: true } }, { decider })
  assert.equal(none.outputPreview, 'No rule could be read from the sources given; nothing was checked.')
})
