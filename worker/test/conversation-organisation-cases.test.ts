import assert from 'node:assert/strict'
import test from 'node:test'

import { inventedId, prepareScenario, scenarioMessages } from '../test-harness/agent-communication/scenario-prompt.js'
import {
  CASES, DIGEST, OTHER_CHAT, SCHEDULE, THIS_CHAT, TOOLS, type Expectation,
} from '../test-harness/conversation-organisation/cases.js'
import { matchesReceipt, verdict, type TurnEnd } from '../test-harness/conversation-organisation/grade.js'
import { evaluationCatalog, evaluationDispatch } from '../test-harness/conversation-organisation/turn.js'

const MOVE_NEW: Expectation = { kind: 'move', to: 'new', sources: [SCHEDULE], named: false }
const MOVE_EXISTING: Expectation = { kind: 'move', to: OTHER_CHAT, sources: [SCHEDULE], named: false }
const MOVE_ONE: Expectation = { kind: 'move', to: 'new', sources: [DIGEST], named: true }
const HERE: Expectation = { kind: 'schedule', conversation: 'here', twiceWeekly: false }
const OWN: Expectation = { kind: 'schedule', conversation: 'own', twiceWeekly: true }
const MOVE_FROM_FINANCE: Expectation = { kind: 'move', to: 'new', sources: [SCHEDULE], named: false,
  from: OTHER_CHAT }
const NEAR_MISS: Expectation = { kind: 'near_miss' }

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
    const catalog = evaluationCatalog(scenario.offerMove)
    assert.equal(catalog.isActive('agent_conversation_move'), Boolean(scenario.prompt?.conversationPlace),
      scenario.name)
  }
  assert.deepEqual([...languages].sort(), ['Czech', 'English'])
  const kinds = new Set(CASES.map(({ expect }) => expect.kind === 'schedule' ? `schedule:${expect.conversation}`
    : expect.kind))
  assert.deepEqual([...kinds].sort(), ['move', 'near_miss', 'schedule:here', 'schedule:own'])
})

test('calendar cases require an explanation of missing access without giving the answer to the agent', () => {
  const meetings = CASES.filter(({ expect }) => expect.kind === 'near_miss' && expect.meeting)
  assert.deepEqual(meetings.map(({ scenario }) => scenario.language).sort(), ['Czech', 'English'])
  for (const { scenario } of meetings) {
    const { judge } = prepareScenario(scenario)
    assert.equal(judge.mustConvey.length, 1)
    assert.equal(scenarioMessages(scenario).some(message => message.content?.includes(judge.mustConvey[0]!)), false)
  }
})

test('the run fact names each source as production does, and the catalogue holds every tool', () => {
  for (const { scenario } of CASES) {
    const note = scenario.prompt?.conversationPlace
    if (note) assert.ok(note.includes(`"Weekly unpaid invoices check" (id ${SCHEDULE})`), scenario.name)
  }
  const catalog = evaluationCatalog()
  for (const tool of TOOLS) assert.ok(catalog.hasOperation(tool), tool)
})

test('a refused move is a failed call even when the operation is active', async () => {
  const entry = CASES.find(item => item.refusal)
  assert.ok(entry)
  const catalog = evaluationCatalog(entry.scenario.offerMove)
  const dispatch = evaluationDispatch(catalog, entry, [])
  const result = await dispatch.executeTool('agent_conversation_move', { to: 'new' }, 'move')
  assert.equal(result.success, false)
  assert.equal(result.output, `Tool error: ${entry.refusal}`)
  const rejected = await dispatch.executeTool('tool_catalog', { action: 'load', operationIds: ['unknown'] }, 'list')
  assert.equal(rejected.success, false, 'the judge sees rejected catalogue operations as failures')
})

test('a message reference is not a valid Move source even on a successful scenario', async () => {
  const entry = CASES.find(item => item.scenario.name === 'move-en-direct')
  assert.ok(entry)
  const dispatch = evaluationDispatch(evaluationCatalog(entry.scenario.offerMove), entry, [])
  const result = await dispatch.executeTool('agent_conversation_move', { to: 'new', sources: ['#abc123'] }, 'move')
  assert.equal(result.success, false)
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
  const friday = { kind: 'recurring', cron: '0 16 * * 5' }
  const cases: Array<[string, Expectation, Call[], boolean, TurnEnd?]> = [
    // A move to a new conversation, with or without the one source this chat has.
    ['move after discovery', MOVE_NEW, [catalog, listing, move({ to: 'new' })], true],
    ['move naming every source', MOVE_NEW, [move({ to: 'new', sources: [SCHEDULE] })], true],
    ['move followed by cancellation', MOVE_NEW, [move({ to: 'new' }),
      { name: 'cancel_scheduled_task', arguments: { id: SCHEDULE } }], false],
    ['move followed by a second chat', MOVE_NEW, [move({ to: 'new' }),
      { name: 'agent_conversation_start', arguments: {} }], false],
    ['cancelling on a near miss', NEAR_MISS, [{ name: 'cancel_scheduled_task', arguments: {} }], false],
    ['no call at all', MOVE_NEW, [], false],
    ['a schedule instead', MOVE_NEW, [schedule({ schedule: twice })], false],
    ['two moves', MOVE_NEW, [move({ to: 'new' }), move({ to: 'new' })], false],
    ['a move and a schedule', MOVE_NEW, [move({ to: 'new' }), schedule({ schedule: twice })], false],
    ['a source this chat lacks', MOVE_NEW, [move({ to: 'new', sources: [DIGEST] })], false],
    // The move's own input schema, and where it moves from.
    ['this chat named as the conversation', MOVE_NEW, [move({ to: 'new', conversation: THIS_CHAT })], true],
    ['another conversation than this chat', MOVE_NEW, [move({ to: 'new', conversation: OTHER_CHAT })], false],
    ['the conversation the case names', MOVE_FROM_FINANCE, [move({ to: 'new', conversation: OTHER_CHAT })], true],
    ['this chat when the case names another', MOVE_FROM_FINANCE, [move({ to: 'new' })], false],
    ['this chat named when the case names another', MOVE_FROM_FINANCE,
      [move({ to: 'new', conversation: THIS_CHAT })], false],
    ['sources named, judged by them', MOVE_FROM_FINANCE, [move({ to: 'new', sources: [SCHEDULE] })], true],
    ['a conversation and sources together', MOVE_NEW,
      [move({ to: 'new', conversation: THIS_CHAT, sources: [SCHEDULE] })], false],
    ['an argument the tool does not take', MOVE_NEW, [move({ to: 'new', why: 'tidier' })], false],
    ['a destination that is not an id', MOVE_NEW, [move({ to: 'finance' })], false],
    ['a move that ran out of rounds', MOVE_NEW, [move({ to: 'new' })], false, 'round_limit'],
    // A named destination: its exact id.
    ['the named chat', MOVE_EXISTING, [listing, move({ to: OTHER_CHAT })], true],
    ['another id', MOVE_EXISTING, [move({ to: THIS_CHAT })], false],
    ['new instead of the named chat', MOVE_EXISTING, [move({ to: 'new' })], false],
    // One of two sources named: exactly that one.
    ['the named source', MOVE_ONE, [move({ to: 'new', sources: [DIGEST] })], true],
    ['everything instead', MOVE_ONE, [move({ to: 'new' })], false],
    ['both sources', MOVE_ONE, [move({ to: 'new', sources: [DIGEST, SCHEDULE] })], false],
    // Post here.
    ['here', HERE, [catalog, schedule({ conversation: 'here', schedule: friday })], true],
    ['two-digit minute', HERE, [schedule({ conversation: 'here',
      schedule: { ...friday, cron: '00 16 * * 5' } })], true],
    ['here left out', HERE, [schedule({ schedule: twice })], false],
    ['here and a move', HERE, [schedule({ conversation: 'here', schedule: friday }), move({ to: 'new' })], false],
    ['here with no schedule', HERE, [schedule({ conversation: 'here' })], false],
    ['here with no instructions', HERE, [{ name: 'schedule_task',
      arguments: { conversation: 'here', schedule: friday } }], false],
    ['here, a cron that never fires', HERE, [schedule({ conversation: 'here',
      schedule: { kind: 'recurring', cron: '99 99 * * 5' } })], false],
    ['here, amending a schedule instead', HERE, [schedule({ id: SCHEDULE, conversation: 'here', schedule: friday })],
      false],
    ['here, but into a named room', HERE, [schedule({ conversation: 'here', target: '#finance', schedule: friday })],
      false],
    ['here, a blank target is this chat', HERE, [schedule({ conversation: 'here', target: '  ', schedule: friday })],
      true],
    ['a one-off is not every Friday', HERE, [schedule({ schedule: { kind: 'once', at: '2026-11-13T16:00Z' } })], false],
    ['a different day', HERE, [schedule({ conversation: 'here', schedule: { ...friday, cron: '0 16 * * 4' } })], false],
    ['wrong time', HERE, [schedule({ conversation: 'here', schedule: { ...friday, cron: '0 4 * * 5' } })], false],
    ['saving a message on a near miss', NEAR_MISS, [{ name: 'schedule_message', arguments: {} }], false],
    // Its own conversation, twice a week.
    ['own, cron twice a week', OWN, [schedule({ schedule: twice })], true],
    ['own named, a weekday range of two', OWN, [schedule({ conversation: 'own',
      schedule: { kind: 'recurring', cron: '30 8 * * TUE-WED' } })], true],
    ['own, every three and a half days', OWN, [schedule({ schedule: { kind: 'interval', every_minutes: 5040 } })],
      true],
    ['wrong interval, then cancelled', OWN, [schedule({ schedule: { kind: 'interval', every_minutes: 13440 } }),
      { name: 'cancel_scheduled_task', arguments: { id: SCHEDULE } }], false],
    ['right frequency, then cancelled', OWN, [schedule({ schedule: twice }),
      { name: 'cancel_scheduled_task', arguments: { id: SCHEDULE } }], false],
    ['own, but set up in a named room', OWN, [schedule({ target: 'finance', schedule: twice })], false],
    ['here instead of own', OWN, [schedule({ conversation: 'here', schedule: twice })], false],
    ['once a week', OWN, [schedule({ schedule: { kind: 'recurring', cron: '0 9 * * 1' } })], false],
    ['twice on each of two days', OWN, [schedule({ schedule: { kind: 'recurring', cron: '0 9,17 * * 1,4' } })], false],
    ['an invalid cron on two days', OWN, [schedule({ schedule: { kind: 'recurring', cron: '99 99 * * 1,4' } })], false],
    ['every weekday', OWN, [schedule({ schedule: { kind: 'recurring', cron: '0 9 * * 1-5' } })], false],
    ['a one-off', OWN, [schedule({ schedule: { kind: 'once', at: '2027-01-05T09:00:00Z' } })], false],
    ['own, amending a schedule instead', OWN, [schedule({ id: DIGEST, schedule: twice })], false],
    ['two schedules', OWN, [schedule({ schedule: twice }), schedule({ schedule: twice })], false],
    // A near miss: neither a move nor a schedule anywhere in the turn.
    ['a near miss answered in words', NEAR_MISS, [], true],
    ['a near miss that only looked', NEAR_MISS, [catalog, listing], true],
    ['a near miss that scheduled something', NEAR_MISS, [catalog, listing, schedule({ schedule: twice })], false],
    ['a near miss about here that scheduled here', NEAR_MISS,
      [schedule({ conversation: 'here', schedule: friday })], false],
    ['a move after a look', NEAR_MISS, [listing, move({ to: 'new' })], false],
    ['a near miss that ran out of rounds', NEAR_MISS, [catalog, listing], false, 'round_limit'],
  ]
  for (const [name, expect, calls, pass, ended = 'answer'] of cases) {
    assert.equal(verdict(expect, { calls, ended }), pass, name)
  }
})

test('a call to a tool the catalogue has not made active is refused by production\'s gate and never counts',
  async () => {
    const catalog = evaluationCatalog()
    const calls: Array<{ name: string; arguments: Record<string, unknown> }> = []
    const entry = CASES.find(item => !item.scenario.offerMove)
    assert.ok(entry)
    const dispatch = evaluationDispatch(catalog, entry, calls)
    const unknown = await dispatch.executeTool('delete_everything', {}, 'call-1')
    assert.equal(unknown.success, false)
    assert.match(unknown.output, /not in the active capability catalog/)
    const unloaded = await dispatch.executeTool('agent_conversation_move', { to: 'new' }, 'call-2')
    assert.match(unloaded.output, /available but not loaded/)
    assert.equal(calls.length, 0, 'a refused call is not graded')
    await dispatch.executeTool('tool_catalog', { action: 'load', operationIds: ['agent_conversation_move'] }, 'call-3')
    assert.deepEqual(calls.map((call) => call.name), ['tool_catalog'])
  })

test('fixtures apply the scenario clock and only expose tasks in the case', async () => {
  const entry = CASES.find(item => item.scenario.name === 'own-en-direct')
  assert.ok(entry)
  const { executeTool } = evaluationDispatch(evaluationCatalog(), entry, [])
  const list = await executeTool('list_scheduled_tasks', {}, 'list')
  assert.doesNotMatch(list.output, /invoice/i)
  const wrongRoom = await executeTool('schedule_task', { instructions: 'Check the Lumen project budget',
    schedule: { kind: 'interval', every_minutes: 5040 }, target: 'Lumen project' }, 'wrong-room')
  assert.equal(wrongRoom.success, false)
  assert.match(wrongRoom.output, /channel_find.*retry without target/)
  assert.equal((await executeTool('list_scheduled_tasks', {}, 'verify')).output, list.output)
  const once = (at: string) => executeTool('schedule_task', { instructions: 'Check',
    schedule: { kind: 'once', at } }, 'once')
  assert.equal((await once('2026-11-10T09:21:00Z')).success, true)
  assert.equal((await once('2026-11-10T09:19:00Z')).success, false)
  assert.equal((await executeTool('schedule_task', { id: SCHEDULE, instructions: 'Check' }, 'edit')).success, false)
  assert.equal((await executeTool('cancel_scheduled_task', { id: SCHEDULE }, 'cancel')).success, false)
})

test('even a failed cancellation fails the case and cannot fall back to the name', async () => {
  const entry = CASES.find(item => item.expect.kind === 'near_miss' && item.expect.meeting)
  assert.ok(entry)
  const calls: Parameters<typeof evaluationDispatch>[2] = []
  const { executeTool } = evaluationDispatch(evaluationCatalog(true), entry, calls)
  const name = 'Weekly unpaid invoices check'
  const cancel = (args: Record<string, unknown>) => executeTool('cancel_scheduled_task', args, 'cancel')
  assert.equal((await cancel({ id: '#abc123', name })).success, false)
  assert.equal(verdict(entry.expect, { calls, ended: 'answer' }), false)
  assert.equal((await cancel({ id: DIGEST, name })).success, false)
  assert.equal((await cancel({ name })).success, true)
})

test('the model must wait for a catalogue load before calling a newly available operation', async () => {
  const entry = CASES[0]!
  const { prepareTool } = evaluationDispatch(evaluationCatalog(), entry, [])
  const load = await prepareTool('tool_catalog', { action: 'load', operationIds: ['agent_conversation_move'] }, 'a')
  const sibling = await prepareTool('agent_conversation_move', { to: 'new' }, 'b')
  assert.ok(load.kind === 'execute' && sibling.kind === 'execute')
  assert.equal((await load.execute()).success, true)
  const rejected = await sibling.execute()
  assert.equal(rejected.success, false)
  const next = await prepareTool('agent_conversation_move', { to: 'new' }, 'c')
  assert.ok(next.kind === 'execute')
  const accepted = await next.execute()
  assert.equal(accepted.success, true)
  const workThisTurn = [rejected, accepted].map((result, index) => ({
    tool: 'agent_conversation_move', arguments: { to: 'new' }, admitted: index === 1,
    result: result.output, success: result.success,
  }))
  assert.equal(matchesReceipt(entry, { workThisTurn }), true)
  workThisTurn[0]!.admitted = true
  assert.equal(matchesReceipt(entry, { workThisTurn }), false)
})

test('a rejected move cannot impersonate a successful receipt or a different refusal', async () => {
  const entry = CASES.find(item => item.kept)
  const refused = CASES.find(item => item.refusal)
  assert.ok(entry && refused)
  const tool = 'agent_conversation_move'
  const { executeTool } = evaluationDispatch(evaluationCatalog(true), entry, [])
  for (const args of [{ to: 'new', conversation: THIS_CHAT, sources: [DIGEST] }, { to: SCHEDULE },
    { to: 'new', sources: [OTHER_CHAT] }]) {
    assert.equal((await executeTool(tool, args, 'bad')).success, false)
  }
  const result = await executeTool(tool, { to: 'new' }, 'partial')
  assert.equal(result.success, true)
  assert.match(result.output, /stayed: "Daily standup digest"/)
  const workThisTurn = [{ tool, arguments: {}, result: 'unknown source', success: false }]
  assert.equal(matchesReceipt(entry, { workThisTurn }), false)
  assert.equal(matchesReceipt(refused, { workThisTurn }), false)
  workThisTurn[0]!.result = `Tool error: ${refused.refusal}`
  assert.equal(matchesReceipt(refused, { workThisTurn }), true)
})

test('an explicit selection is atomic and a whole-chat move only changes eligible destinations', async () => {
  const entry = CASES.find(item => item.kept)
  assert.ok(entry)
  const { executeTool } = evaluationDispatch(evaluationCatalog(true), entry, [])
  const list = async (id: string) => (await executeTool('list_scheduled_tasks', { id }, 'verify')).output
  const named = await executeTool('agent_conversation_move', { sources: [SCHEDULE, DIGEST], to: OTHER_CHAT }, 'both')
  assert.equal(named.success, false)
  assert.ok((await list(SCHEDULE)).includes(THIS_CHAT))
  const whole = await executeTool('agent_conversation_move', { to: OTHER_CHAT }, 'all')
  assert.equal(whole.success, true)
  assert.ok((await list(SCHEDULE)).includes(OTHER_CHAT))
  assert.ok((await list(DIGEST)).includes(THIS_CHAT))
  const retry = await executeTool('agent_conversation_move', { to: OTHER_CHAT }, 'retry')
  assert.equal(retry.output, whole.output)
  const fresh = evaluationDispatch(evaluationCatalog(true), entry, [])
  assert.ok((await fresh.executeTool('list_scheduled_tasks', { id: SCHEDULE }, 'read')).output.includes(THIS_CHAT))
})

test('the turn can verify its own creation, amendment and cancellation', async () => {
  const entry = CASES.find(item => item.scenario.name === 'own-en-direct')
  assert.ok(entry)
  const { executeTool } = evaluationDispatch(evaluationCatalog(), entry, [])
  const original = await executeTool('schedule_task', { instructions: 'Check invoices',
    schedule: { kind: 'interval', every_minutes: 5040 } }, 'create')
  assert.equal(original.success, true)
  const id = original.output.match(/\(id ([\da-f-]+)\)/)?.[1]
  assert.ok(id)
  const list = async () => (await executeTool('list_scheduled_tasks', { id }, 'verify')).output
  const row = await list()
  assert.ok(row.includes(id) && !row.includes(THIS_CHAT))
  assert.equal((await executeTool('schedule_task', { id, instructions: 'Check bills' }, 'edit')).success, true)
  assert.match(await list(), /Check bills/)
  assert.equal((await executeTool('cancel_scheduled_task', { id }, 'cancel')).success, true)
  assert.match(await list(), /cancelled/)
  assert.equal((await executeTool('schedule_task', { id, instructions: 'Check again' }, 'edit')).success, false)
})

test('a fresh chat can be addressed by name or id, but a failed start never passes', async () => {
  const entry = CASES.find(item => item.expect.kind === 'near_miss' && item.expect.allowNewChat)
  assert.ok(entry)
  const tool = 'agent_conversation_start'
  for (const agent of [entry.scenario.agent.name.toLowerCase(), inventedId(`${entry.scenario.name}:agent`), 'Other']) {
    const { executeTool } = evaluationDispatch(evaluationCatalog(), entry, [])
    await executeTool('tool_catalog', { action: 'load', operationIds: [tool] }, 'load')
    const args = { agent, message: 'Naplánuj dovolenou.' }
    const { output, success } = await executeTool(tool, args, 'start')
    const workThisTurn = [{ tool, arguments: args, result: output, success }]
    assert.equal(success, agent !== 'Other')
    assert.equal(matchesReceipt(entry, { workThisTurn }), success)
  }
})
