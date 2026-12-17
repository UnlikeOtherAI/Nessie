import assert from 'node:assert/strict'
import test from 'node:test'

import { scenarioMessages } from '../test-harness/agent-communication/scenario-prompt.js'
import { CASES } from '../test-harness/conversation-organisation/cases.js'
import { verdict } from '../test-harness/conversation-organisation/grade.js'

/**
 * The conversation-organisation evaluation's own checks, with no model: every
 * case builds production's transcript, the run fact that names the move tool
 * reaches exactly the cases where something reports here, and the grade reads
 * calls the way the doc says (docs/testing/conversation-organisation-evaluation.md).
 */

test('every case builds a transcript, and only a chat with updates reporting into it names the move tool', () => {
  const languages = new Set<string>()
  for (const { scenario } of CASES) {
    languages.add(scenario.language)
    const text = scenarioMessages(scenario).map((message) => message.content ?? '').join('\n')
    assert.equal(text.includes('agent_conversation_move moves them'), Boolean(scenario.prompt?.conversationPlace),
      scenario.name)
  }
  assert.deepEqual([...languages].sort(), ['Czech', 'English'])
  const kinds = new Set(CASES.map(({ expect }) => expect.kind === 'schedule' ? `schedule:${expect.conversation}`
    : expect.kind))
  assert.deepEqual([...kinds].sort(), ['move', 'no_move', 'schedule:here', 'schedule:own'])
})

test('the grade reads the call the model chose', () => {
  const move = (to: string) => ({ name: 'agent_conversation_move', arguments: { to } })
  const schedule = (conversation?: string) => ({ name: 'schedule_task',
    arguments: { instructions: 'x', ...(conversation ? { conversation } : {}) } })
  assert.equal(verdict({ kind: 'move', to: 'new' }, move('new')), true)
  assert.equal(verdict({ kind: 'move', to: 'new' }, null), false)
  assert.equal(verdict({ kind: 'move', to: 'existing' }, move('new')), false)
  assert.equal(verdict({ kind: 'schedule', conversation: 'here' }, schedule('here')), true)
  assert.equal(verdict({ kind: 'schedule', conversation: 'here' }, schedule()), false)
  assert.equal(verdict({ kind: 'schedule', conversation: 'own' }, schedule()), true)
  assert.equal(verdict({ kind: 'schedule', conversation: 'own' }, schedule('here')), false)
  assert.equal(verdict({ kind: 'no_move' }, null), true)
  assert.equal(verdict({ kind: 'no_move' }, schedule()), true)
  assert.equal(verdict({ kind: 'no_move' }, move('new')), false)
})
