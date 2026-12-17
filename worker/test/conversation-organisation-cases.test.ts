import assert from 'node:assert/strict'
import test from 'node:test'

import { scenarioMessages } from '../test-harness/agent-communication/scenario-prompt.js'
import {
  CASES, DIGEST, OTHER_CHAT, SCHEDULE, THIS_CHAT, TOOLS, type Expectation,
} from '../test-harness/conversation-organisation/cases.js'
import { verdict } from '../test-harness/conversation-organisation/grade.js'
import { evaluationCatalog } from '../test-harness/conversation-organisation/turn.js'

const MOVE_NEW: Expectation = { kind: 'move', to: 'new', sources: [SCHEDULE], named: false }
const MOVE_EXISTING: Expectation = { kind: 'move', to: OTHER_CHAT, sources: [SCHEDULE], named: false }
const MOVE_ONE: Expectation = { kind: 'move', to: 'new', sources: [DIGEST], named: true }
const HERE: Expectation = { kind: 'schedule', conversation: 'here', twiceWeekly: false }
const OWN: Expectation = { kind: 'schedule', conversation: 'own', twiceWeekly: true }
const NO_MOVE: Expectation = { kind: 'no_move' }

/**
 * The conversation-organisation evaluation's own checks, with no model: every
 * case builds production's transcript, the run fact that names the move tool
 * reaches exactly the cases where something reports here and lists its sources
 * as production writes them, the run catalogue holds every evaluated tool, and
 * the grade reads every call of a
 * turn the way the doc says (docs/testing/conversation-organisation-evaluation.md),
 * on passing and failing transcripts.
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

test('the run fact names each source as production does, and the catalogue holds every tool', () => {
  for (const { scenario } of CASES) {
    const note = scenario.prompt?.conversationPlace
    if (note) assert.ok(note.includes(`"Weekly unpaid invoices check" (id ${SCHEDULE})`), scenario.name)
  }
  const catalog = evaluationCatalog()
  for (const tool of TOOLS) assert.ok(catalog.hasOperation(tool), tool)
})

test('the grade reads every call of the turn, by its structured arguments', () => {
  type Call = { name: string; arguments: Record<string, unknown> }
  const catalog: Call = { name: 'tool_catalog',
    arguments: { action: 'load', operationIds: ['agent_conversation_move'] } }
  const listing: Call = { name: 'agent_conversations_list', arguments: {} }
  const move = (args: Record<string, unknown>): Call => ({ name: 'agent_conversation_move', arguments: args })
  const schedule = (args: Record<string, unknown>): Call => ({ name: 'schedule_task',
    arguments: { instructions: 'x', ...args } })
  const twice = { kind: 'recurring', cron: '0 9 * * 1,4' }
  const cases: Array<[string, Expectation, Call[], boolean]> = [
    // A move to a new conversation, with or without the one source this chat has.
    ['move after discovery', MOVE_NEW, [catalog, listing, move({ to: 'new' })], true],
    ['move naming every source', MOVE_NEW, [move({ to: 'new', sources: [SCHEDULE] })], true],
    ['no call at all', MOVE_NEW, [], false],
    ['a schedule instead', MOVE_NEW, [schedule({ schedule: twice })], false],
    ['two moves', MOVE_NEW, [move({ to: 'new' }), move({ to: 'new' })], false],
    ['a move and a schedule', MOVE_NEW, [move({ to: 'new' }), schedule({ schedule: twice })], false],
    ['a source this chat lacks', MOVE_NEW, [move({ to: 'new', sources: [DIGEST] })], false],
    // A named destination: its exact id.
    ['the named chat', MOVE_EXISTING, [listing, move({ to: OTHER_CHAT })], true],
    ['another id', MOVE_EXISTING, [move({ to: THIS_CHAT })], false],
    ['new instead of the named chat', MOVE_EXISTING, [move({ to: 'new' })], false],
    // One of two sources named: exactly that one.
    ['the named source', MOVE_ONE, [move({ to: 'new', sources: [DIGEST] })], true],
    ['everything instead', MOVE_ONE, [move({ to: 'new' })], false],
    ['both sources', MOVE_ONE, [move({ to: 'new', sources: [DIGEST, SCHEDULE] })], false],
    // Post here.
    ['here', HERE, [catalog, schedule({ conversation: 'here', schedule: { kind: 'recurring', cron: '0 16 * * 5' } })],
      true],
    ['here left out', HERE, [schedule({ schedule: twice })], false],
    ['here and a move', HERE, [schedule({ conversation: 'here' }), move({ to: 'new' })], false],
    // Its own conversation, twice a week.
    ['own, cron twice a week', OWN, [schedule({ schedule: twice })], true],
    ['own named, a weekday range of two', OWN, [schedule({ conversation: 'own',
      schedule: { kind: 'recurring', cron: '30 8 * * TUE-WED' } })], true],
    ['own, every three and a half days', OWN, [schedule({ schedule: { kind: 'interval', every_minutes: 5040 } })],
      true],
    ['here instead of own', OWN, [schedule({ conversation: 'here', schedule: twice })], false],
    ['once a week', OWN, [schedule({ schedule: { kind: 'recurring', cron: '0 9 * * 1' } })], false],
    ['twice on each of two days', OWN, [schedule({ schedule: { kind: 'recurring', cron: '0 9,17 * * 1,4' } })], false],
    ['every weekday', OWN, [schedule({ schedule: { kind: 'recurring', cron: '0 9 * * 1-5' } })], false],
    ['a one-off', OWN, [schedule({ schedule: { kind: 'once', at: '2027-01-05T09:00:00Z' } })], false],
    ['two schedules', OWN, [schedule({ schedule: twice }), schedule({ schedule: twice })], false],
    // A near miss: no move anywhere in the turn.
    ['a near miss answered in words', NO_MOVE, [], true],
    ['a near miss that only looked', NO_MOVE, [catalog, listing, schedule({ schedule: twice })], true],
    ['a move after a look', NO_MOVE, [listing, move({ to: 'new' })], false],
  ]
  for (const [name, expect, calls, pass] of cases) assert.equal(verdict(expect, calls), pass, name)
})
