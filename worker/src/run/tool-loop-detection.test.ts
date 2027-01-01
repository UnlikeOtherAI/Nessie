import assert from 'node:assert/strict'
import test from 'node:test'

import { ToolCircuitBreaker } from './circuit-breaker.js'
import { CODING_SESSION_TOOL_NAME_SET, CODING_SESSION_TOOL_NAMES } from './coding-session-tools.js'
import { executorToolName } from './executor-toolset.js'
import { executeToolBatch } from './tool-batch.js'
import {
  CODING_NO_PROGRESS_NUDGE,
  CODING_OBSERVATION_TOOL_NAMES,
  CODING_REPEATED_LOOK_NUDGE,
  CODING_WAIT_END_TURN_NUDGE,
  CODING_WAIT_NEEDS_YOU_NUDGE,
  countToolCall,
  DEV_OBSERVATION_TOOL_NAMES,
  noteWatchProgress,
  OBSERVATION_LOOP_THRESHOLD,
  OBSERVATION_TOOL_NAMES,
  REPEATED_CALL_NUDGE,
  REPEATED_OBSERVATION_NUDGE,
  releaseToolCall,
  restoreLoopCounts,
  strongerNudge,
  WATCH_TOOL_NAMES,
  type WatchReport,
} from './tool-loop-detection.js'

const LIST = 'executor_mcp_tools'
const listKelpie = { server: 'kelpie' }

test('Enter after each new terminal command remains usable across a long run', () => {
  const counts = new Map<string, number>()
  for (let command = 0; command < 10; command += 1) {
    assert.equal(countToolCall(counts, 'terminal_session_write', { sessionId: 'a', data: `echo ${command}` }), null)
    assert.equal(countToolCall(counts, 'terminal_session_write', { sessionId: 'a', key: 'Enter' }), null)
    assert.equal(countToolCall(counts, 'terminal_session_read', { sessionId: 'a' }), null)
  }
})

test('reads and activity in another terminal do not disguise repeated input, including after resume', () => {
  let counts = new Map<string, number>()
  const input = { sessionId: 'a', key: 'Enter' }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(countToolCall(counts, 'terminal_session_write', input), null)
    countToolCall(counts, 'terminal_session_read', { sessionId: 'a' })
    countToolCall(counts, 'terminal_session_write', { sessionId: 'b', data: `echo ${attempt}` })
    counts = restoreLoopCounts(Object.fromEntries(counts))
  }
  assert.equal(countToolCall(counts, 'terminal_session_write', input)?.nudge, REPEATED_CALL_NUDGE)
  assert.equal(countToolCall(counts, 'terminal_session_write', { sessionId: 'a', key: 'CtrlC' }), null)
  assert.equal(countToolCall(counts, 'terminal_session_write', input), null)
})

test('the third identical call of an ordinary tool is refused, whatever came between', () => {
  const counts = new Map<string, number>()
  assert.equal(countToolCall(counts, 'kb_search', { q: 'x' }), null)
  assert.equal(countToolCall(counts, 'web_fetch', { url: 'a' }), null)
  assert.equal(countToolCall(counts, 'kb_search', { q: 'x' }), null)
  assert.equal(countToolCall(counts, 'web_fetch', { url: 'b' }), null)
  assert.equal(countToolCall(counts, 'kb_search', { q: 'x' })?.nudge, REPEATED_CALL_NUDGE)
})

test('a call released before it was sent gives back only its own count', () => {
  const counts = new Map<string, number>()
  assert.equal(countToolCall(counts, 'executor_command', { host: 'b' }), null)
  assert.equal(countToolCall(counts, 'executor_command', { host: 'b' }), null)
  // The person wrote while the second one was queued, so it never ran.
  releaseToolCall(counts, 'executor_command', { host: 'b' })
  assert.equal(countToolCall(counts, 'executor_command', { host: 'b' }), null, 're-issued, it is the second attempt')
  assert.equal(countToolCall(counts, 'executor_command', { host: 'b' })?.nudge, REPEATED_CALL_NUDGE)

  const watch = new Map<string, number>()
  countToolCall(watch, LIST, listKelpie)
  countToolCall(watch, LIST, listKelpie)
  releaseToolCall(watch, LIST, listKelpie)
  releaseToolCall(watch, LIST, listKelpie)
  assert.deepEqual([...watch.keys()], [], 'an observation streak given back to nothing leaves no key')
  releaseToolCall(watch, LIST, listKelpie)
  assert.deepEqual([...watch.keys()], [], 'and releasing what was never counted does nothing')
})

test('browser observations remain usable after navigation, including checkpoint resume', () => {
  let counts = new Map<string, number>()
  for (let page = 0; page < 5; page += 1) {
    assert.equal(countToolCall(counts, 'browser_act', { action: 'navigate', url: `https://example.com/${page}` }), null)
    assert.equal(countToolCall(counts, 'browser_observe', {}), null)
    counts = restoreLoopCounts(Object.fromEntries(counts))
  }
  for (let call = 1; call < OBSERVATION_LOOP_THRESHOLD - 1; call += 1) {
    assert.equal(countToolCall(counts, 'browser_observe', {}), null)
  }
  assert.equal(countToolCall(counts, 'browser_observe', {})?.nudge, REPEATED_OBSERVATION_NUDGE)
})

test('observing a browser does not reset the cumulative guard on repeated actions', () => {
  const counts = new Map<string, number>()
  const action = { action: 'click', nodeId: 1 }
  for (let call = 0; call < 2; call += 1) {
    assert.equal(countToolCall(counts, 'browser_act', action), null)
    assert.equal(countToolCall(counts, 'browser_observe', {}), null)
  }
  assert.equal(countToolCall(counts, 'browser_act', action)?.nudge, REPEATED_CALL_NUDGE)
})

test('an observation tool is refused only on the fourth identical call in a row', () => {
  const counts = new Map<string, number>()
  for (let call = 1; call < OBSERVATION_LOOP_THRESHOLD; call += 1) {
    assert.equal(countToolCall(counts, LIST, listKelpie), null, `call ${call} in a row is allowed`)
  }
  const verdict = countToolCall(counts, LIST, listKelpie)
  assert.equal(verdict?.nudge, REPEATED_OBSERVATION_NUDGE)
  assert.match(verdict?.output ?? '', /3 times in a row/)
  // The streak goes on refusing until something else is called.
  assert.equal(countToolCall(counts, LIST, listKelpie)?.nudge, REPEATED_OBSERVATION_NUDGE)
})

test('any other call resets an observation streak', () => {
  const counts = new Map<string, number>()
  for (let round = 0; round < 5; round += 1) {
    for (let call = 1; call < OBSERVATION_LOOP_THRESHOLD; call += 1) {
      assert.equal(countToolCall(counts, LIST, listKelpie), null)
    }
    // A different call — here the same tool with other arguments — in between.
    assert.equal(countToolCall(counts, LIST, { server: 'ollama-search' }), null)
  }
  // Observation calls are also exempt from the cumulative rule: fifteen
  // identical listings across the run, none refused.
})

test('an ordinary call between observations resets the streak too', () => {
  const counts = new Map<string, number>()
  countToolCall(counts, LIST, listKelpie)
  countToolCall(counts, LIST, listKelpie)
  countToolCall(counts, LIST, listKelpie)
  countToolCall(counts, 'executor_mcp_call', { server: 'kelpie', tool: 'navigate' })
  assert.equal(countToolCall(counts, LIST, listKelpie), null)
  assert.equal(
    [...counts.keys()].filter((key) => key.includes(LIST)).length,
    1,
    'only the live streak is kept in the checkpointed counts',
  )
})

test('counts from before the observation rule are dropped on resume', () => {
  const restored = restoreLoopCounts({
    // Written by the previous rule: name and arguments, no prefix.
    [`kb_search:${JSON.stringify({ q: 'x' })}`]: 2,
    [`${LIST}:${JSON.stringify(listKelpie)}`]: 2,
  })
  assert.equal(restored.size, 0)
  // So the next identical call is the first under the new keys, not the third.
  assert.equal(countToolCall(restored, 'kb_search', { q: 'x' }), null)
})

test('counts written under the current rule survive a resume', () => {
  const counts = new Map<string, number>()
  countToolCall(counts, 'kb_search', { q: 'x' })
  countToolCall(counts, 'kb_search', { q: 'x' })
  const restored = restoreLoopCounts(Object.fromEntries(counts))
  assert.equal(countToolCall(restored, 'kb_search', { q: 'x' })?.nudge, REPEATED_CALL_NUDGE)
  assert.deepEqual(restoreLoopCounts(undefined), new Map())
})

test('the observation set names the executor listing tool by its real wire name', () => {
  assert.equal(OBSERVATION_TOOL_NAMES.has(executorToolName('mcp.tools')), true)
  assert.equal(OBSERVATION_TOOL_NAMES.has(executorToolName('mcp.call')), false)
})

test('a plain repeat outranks a repeated observation in the one nudge a batch gets', () => {
  const repeat = { nudge: REPEATED_CALL_NUDGE, output: '' }
  const observation = { nudge: REPEATED_OBSERVATION_NUDGE, output: '' }
  assert.equal(strongerNudge(null, observation), REPEATED_OBSERVATION_NUDGE)
  assert.equal(strongerNudge(REPEATED_OBSERVATION_NUDGE, repeat), REPEATED_CALL_NUDGE)
  assert.equal(strongerNudge(REPEATED_CALL_NUDGE, observation), REPEATED_CALL_NUDGE)
})

test('the coding observation tools are the coding-session tools that only look', () => {
  for (const name of CODING_OBSERVATION_TOOL_NAMES) {
    assert.ok(CODING_SESSION_TOOL_NAME_SET.has(name), `${name} is a coding-session tool`)
    assert.ok(OBSERVATION_TOOL_NAMES.has(name), `${name} is an observation tool`)
  }
  assert.deepEqual([...CODING_OBSERVATION_TOOL_NAMES].sort(), [
    CODING_SESSION_TOOL_NAMES.list, CODING_SESSION_TOOL_NAMES.review, CODING_SESSION_TOOL_NAMES.wait,
    // Reading a terminal's screen only looks too.
    CODING_SESSION_TOOL_NAMES.terminalRead,
  ].sort())
  const acting = [
    CODING_SESSION_TOOL_NAMES.start, CODING_SESSION_TOOL_NAMES.send, CODING_SESSION_TOOL_NAMES.close,
    CODING_SESSION_TOOL_NAMES.terminalStart, CODING_SESSION_TOOL_NAMES.terminalWrite,
  ]
  for (const name of acting) {
    assert.equal(OBSERVATION_TOOL_NAMES.has(name), false, `${name} acts rather than only observing`)
  }
})

test('listing or reviewing a coding session four times in a row is refused with the coding nudge', () => {
  const counts = new Map<string, number>()
  const review = { sessionId: 'a' }
  for (let call = 1; call < OBSERVATION_LOOP_THRESHOLD; call += 1) {
    assert.equal(countToolCall(counts, CODING_SESSION_TOOL_NAMES.review, review), null)
  }
  const verdict = countToolCall(counts, CODING_SESSION_TOOL_NAMES.review, review)
  // A repeated look says nothing of whether the agent is still working.
  assert.equal(verdict?.nudge, CODING_REPEATED_LOOK_NUDGE)
  assert.doesNotMatch(CODING_REPEATED_LOOK_NUDGE, /still working/)
})

test('a watching wait is never refused before it runs, however often it is repeated', () => {
  const counts = new Map<string, number>()
  for (let call = 0; call < 20; call += 1) {
    assert.equal(countToolCall(counts, CODING_SESSION_TOOL_NAMES.wait, { sessionId: 'a' }), null)
    noteWatchProgress(counts, CODING_SESSION_TOOL_NAMES.wait, { sessionId: 'a' }, { progressed: true, state: 'watching' })
  }
})

const watching = (progressed: boolean): WatchReport => ({ progressed, state: 'watching' })

test('the third wait in a row that saw nothing move earns the nudge, and progress restarts the count', () => {
  const counts = new Map<string, number>()
  const wait = CODING_SESSION_TOOL_NAMES.wait
  const args = { sessionId: 'a' }
  const look = (progressed: boolean): string | null => {
    countToolCall(counts, wait, args)
    return noteWatchProgress(counts, wait, args, watching(progressed))
  }
  assert.equal(
    CODING_NO_PROGRESS_NUDGE,
    'The coding agent is still working; that is normal. Wait again, or tell the person where things stand and end your turn.',
  )
  assert.equal(look(false), null)
  assert.equal(look(false), null)
  assert.equal(look(true), null, 'a wait that saw progress restarts the count')
  assert.equal(look(false), null)
  assert.equal(look(false), null)
  assert.equal(look(false), CODING_NO_PROGRESS_NUDGE)
  assert.equal(look(false), null, 'the nudge restarts the count too')
  // Another call in between ends the streak.
  look(false)
  countToolCall(counts, CODING_SESSION_TOOL_NAMES.review, args)
  assert.equal(look(false), null)
  assert.equal(noteWatchProgress(counts, 'kb_search', {}, watching(false)), null, 'only a watch tool reports progress')
  assert.ok(WATCH_TOOL_NAMES.has(wait))
})

test('a wait that stopped because the model must act is not repeated until an acting call', () => {
  const counts = new Map<string, number>()
  const wait = CODING_SESSION_TOOL_NAMES.wait
  const args = { sessionId: 'a' }
  assert.equal(countToolCall(counts, wait, args), null)
  assert.equal(noteWatchProgress(counts, wait, args, { progressed: true, state: 'needs_model' }), null,
    'the wait’s own answer says what to do')
  const again = countToolCall(counts, wait, args)
  assert.equal(again?.nudge, CODING_WAIT_NEEDS_YOU_NUDGE)
  assert.match(again?.output ?? '', /^Not run: your last wait on this session already returned because it needs you/)
  assert.doesNotMatch(CODING_WAIT_NEEDS_YOU_NUDGE, /still working/)
  // Looking at it (a review) changes nothing; another session is another wait.
  countToolCall(counts, CODING_SESSION_TOOL_NAMES.review, args)
  assert.equal(countToolCall(counts, wait, args)?.nudge, CODING_WAIT_NEEDS_YOU_NUDGE)
  assert.equal(countToolCall(counts, wait, { sessionId: 'b' }), null)
  // Sending it a message can: the next wait runs.
  countToolCall(counts, CODING_SESSION_TOOL_NAMES.send, { message: 'Also add a test.', sessionId: 'a' })
  assert.equal(countToolCall(counts, wait, args), null)
})

test('a settled wait is the session it names, however the rest of its arguments are written', () => {
  const counts = new Map<string, number>()
  const wait = CODING_SESSION_TOOL_NAMES.wait
  // Every one of these reaches the same session_status call on the machine:
  // execution parses a double-encoded object and leaves a key the tool does
  // not define behind.
  const sameSession = [
    { sessionId: 'a' },
    { extra: 1, sessionId: 'a' },
    { sessionId: 'a', extra: '1' },
    '{ "sessionId": "a" }' as unknown as Record<string, unknown>,
  ]
  countToolCall(counts, wait, sameSession[1]!)
  noteWatchProgress(counts, wait, sameSession[1]!, { progressed: true, state: 'needs_model' })
  for (const args of sameSession) {
    assert.equal(countToolCall(counts, wait, args)?.nudge, CODING_WAIT_NEEDS_YOU_NUDGE, JSON.stringify(args))
  }
  // Another session is another wait, whichever way it is written.
  assert.equal(countToolCall(counts, wait, { extra: 1, sessionId: 'b' }), null)
  assert.equal(countToolCall(counts, wait, '{"sessionId":"b"}' as unknown as Record<string, unknown>), null)
})

test('a stall streak is the session it waits on, however each wait’s arguments are written', () => {
  const counts = new Map<string, number>()
  const wait = CODING_SESSION_TOOL_NAMES.wait
  const stalled = (args: Record<string, unknown>): string | null => {
    countToolCall(counts, wait, args)
    return noteWatchProgress(counts, wait, args, watching(false))
  }
  assert.equal(stalled({ sessionId: 'a' }), null)
  assert.equal(stalled({ extra: 1, sessionId: 'a' }), null)
  assert.equal(stalled('{ "sessionId": "a" }' as unknown as Record<string, unknown>), CODING_NO_PROGRESS_NUDGE,
    'three stalled waits on one session in a row')
  // A wait on another session is another streak, and ends this one.
  assert.equal(stalled({ sessionId: 'a' }), null)
  assert.equal(stalled({ sessionId: 'b' }), null)
  assert.equal(stalled({ sessionId: 'a', timeout: 5 }), null)
  assert.equal(stalled({ sessionId: 'a' }), null)
  assert.equal(stalled({ extra: true, sessionId: 'a' }), CODING_NO_PROGRESS_NUDGE)
})

test('a wait settled under the old key, by its whole arguments, stays settled across a resume', () => {
  const wait = CODING_SESSION_TOOL_NAMES.wait
  const restored = restoreLoopCounts({
    [`#settled:${wait}:${JSON.stringify({ sessionId: 'a' })}`]: 1,
    [`#observe:${wait}:${JSON.stringify({ sessionId: 'a' })}`]: 0,
  })
  assert.deepEqual([...restored.keys()].sort(), [`#observe:${wait}:"a"`, `#settled:${wait}:"a"`])
  assert.equal(countToolCall(restored, wait, { sessionId: 'a' })?.nudge, CODING_WAIT_NEEDS_YOU_NUDGE)
  assert.equal(countToolCall(restored, wait, { sessionId: 'b' }), null)
  // Keys already written by session come back as they were.
  const current = new Map<string, number>()
  countToolCall(current, wait, { sessionId: 'a' })
  noteWatchProgress(current, wait, { sessionId: 'a' }, { progressed: true, state: 'needs_model' })
  assert.deepEqual(restoreLoopCounts(Object.fromEntries(current)), current)
})

test('once the person has written, every later wait in the run is refused with “end your turn”', () => {
  const counts = new Map<string, number>()
  const wait = CODING_SESSION_TOOL_NAMES.wait
  countToolCall(counts, wait, { sessionId: 'a' })
  noteWatchProgress(counts, wait, { sessionId: 'a' }, { progressed: false, state: 'end_turn' })
  countToolCall(counts, CODING_SESSION_TOOL_NAMES.send, { message: 'x', sessionId: 'a' })
  for (const args of [{ sessionId: 'a' }, { sessionId: 'b' }]) {
    const verdict = countToolCall(counts, wait, args)
    assert.equal(verdict?.nudge, CODING_WAIT_END_TURN_NUDGE)
    assert.match(verdict?.output ?? '', /End your turn now/)
  }
  // It survives a resume, as the rest of the counts do.
  assert.equal(countToolCall(restoreLoopCounts(Object.fromEntries(counts)), wait, { sessionId: 'c' })?.nudge,
    CODING_WAIT_END_TURN_NUDGE)
  // Recorded even for a wait whose streak a later call in its batch ended.
  const batch = new Map<string, number>()
  countToolCall(batch, wait, { sessionId: 'a' })
  countToolCall(batch, 'kb_search', { q: 'x' })
  noteWatchProgress(batch, wait, { sessionId: 'a' }, { progressed: false, state: 'end_turn' })
  assert.equal(countToolCall(batch, wait, { sessionId: 'a' })?.nudge, CODING_WAIT_END_TURN_NUDGE)
})

test('a batch turns a stalled wait’s report into the loop nudge, and a wait that moved into none', async () => {
  const counts = new Map<string, number>()
  const run = (watch: WatchReport) => executeToolBatch({
    callbacks: { onToolCallEnd: async () => undefined, onToolCallStart: async () => undefined },
    circuitBreaker: new ToolCircuitBreaker(),
    executeTool: async () => ({ inputSummary: '', output: 'still working', success: true, watch }),
    signatureCounts: counts,
    toolCalls: [{ arguments: { sessionId: 'a' }, toolCallId: `w-${counts.size}-${Math.random()}`, toolName: CODING_SESSION_TOOL_NAMES.wait }],
  })
  assert.equal((await run(watching(false))).loopNudge, null)
  assert.equal((await run(watching(false))).loopNudge, null)
  assert.equal((await run(watching(false))).loopNudge, CODING_NO_PROGRESS_NUDGE)
  assert.equal((await run(watching(true))).loopNudge, null)
  // A wait that ended on the session needing the model: the next one in a row is refused, and not run.
  assert.equal((await run({ progressed: true, state: 'needs_model' })).loopNudge, null)
  const refused = await run(watching(true))
  assert.equal(refused.loopNudge, CODING_WAIT_NEEDS_YOU_NUDGE)
  assert.equal(refused.results[0]?.success, false)
})


test('common snapshots reset after gestures while repeated common mutations retain cumulative limits', () => {
  for (const toolName of ['browser_control', 'executor_browser_control']) {
    const counts = new Map<string, number>()
    const snapshot = { request: { version: 1, method: 'tab.snapshot', tabId: 'a', params: {} } }
    for (let step = 0; step < 6; step += 1) {
      assert.equal(countToolCall(counts, toolName, snapshot), null)
      countToolCall(counts, toolName, { request: { version: 1, method: 'page.scroll', tabId: 'a',
        params: { deltaY: step + 1 } } })
    }
    assert.equal(countToolCall(counts, toolName, snapshot), null)
    assert.equal(countToolCall(counts, toolName, snapshot), null)
    assert.equal(countToolCall(counts, toolName, snapshot), null)
    assert.equal(countToolCall(counts, toolName, snapshot)?.nudge, REPEATED_OBSERVATION_NUDGE)
    const click = { request: { version: 1, method: 'tab.click', tabId: 'a', params: { ref: 'same' } } }
    assert.equal(countToolCall(counts, toolName, click), null)
    countToolCall(counts, toolName, snapshot)
    assert.equal(countToolCall(counts, toolName, click), null)
    countToolCall(counts, toolName, snapshot)
    assert.equal(countToolCall(counts, toolName, click)?.nudge, REPEATED_CALL_NUDGE)
  }
})

test('dev observation tools reset after other calls while dev mutations retain cumulative limits', () => {
  const expectedDevObservations = [
    'dev_build_read', 'dev_builds', 'dev_machines', 'dev_t3_readiness', 'dev_thread_read', 'dev_thread_wait',
  ]
  assert.deepEqual([...DEV_OBSERVATION_TOOL_NAMES].sort(), expectedDevObservations)
  for (const name of expectedDevObservations) {
    assert.ok(OBSERVATION_TOOL_NAMES.has(name), `${name} is an observation tool`)
    assert.equal(CODING_OBSERVATION_TOOL_NAMES.has(name), false, `${name} is not a native coding-session tool`)
  }
  for (const acting of [
    'dev_thread_start', 'dev_thread_recover', 'dev_thread_provision', 'dev_thread_review',
    'dev_thread_publish', 'dev_thread_send', 'dev_thread_configure', 'dev_thread_move',
    'dev_thread_organize', 'dev_thread_group', 'dev_thread_interrupt', 'dev_thread_coordinate',
  ]) {
    assert.equal(OBSERVATION_TOOL_NAMES.has(acting), false, `${acting} mutates rather than only observing`)
  }
  // Reproduces post-settlement re-verification: read -> organize -> read -> organize -> read succeeds.
  let counts = new Map<string, number>()
  const readRefs = { references: true }
  for (let step = 0; step < 4; step += 1) {
    assert.equal(countToolCall(counts, 'dev_thread_read', readRefs), null)
    assert.equal(countToolCall(counts, 'dev_thread_organize', {
      sessionId: `s-${step}`, action: 'settle', retire: true,
    }), null)
    counts = restoreLoopCounts(Object.fromEntries(counts))
  }
  // A live Dev observation streak also survives checkpoint restore and refuses on the 4th consecutive call.
  assert.equal(countToolCall(counts, 'dev_thread_read', readRefs), null)
  assert.equal(countToolCall(counts, 'dev_thread_read', readRefs), null)
  counts = restoreLoopCounts(Object.fromEntries(counts))
  assert.equal(countToolCall(counts, 'dev_thread_read', readRefs), null)
  assert.equal(countToolCall(counts, 'dev_thread_read', readRefs)?.nudge, REPEATED_OBSERVATION_NUDGE)

  const coord = new Map<string, number>()
  for (const action of ['status', 'question', 'result']) {
    const readArgs = { sessionId: 's1', action }
    for (let step = 0; step < 3; step += 1) {
      assert.equal(countToolCall(coord, 'dev_thread_coordinate', readArgs), null)
      assert.equal(countToolCall(coord, 'dev_thread_send', { sessionId: 's1', message: `m-${action}-${step}` }), null)
    }
  }
  const statusRead = { sessionId: 's1', action: 'status' }
  for (let call = 1; call < OBSERVATION_LOOP_THRESHOLD; call += 1) {
    assert.equal(countToolCall(coord, 'dev_thread_coordinate', statusRead), null)
  }
  assert.equal(countToolCall(coord, 'dev_thread_coordinate', statusRead)?.nudge, REPEATED_OBSERVATION_NUDGE)

  // Mutating and malformed dev_thread_coordinate actions stay under the cumulative 3-call limit.
  for (const nonObservationArgs of [
    { sessionId: 's1', action: 'decide', itemId: 'i1', answers: { q1: 'yes' } },
    { sessionId: 's1' },
    { sessionId: 's1', action: 123 },
    { sessionId: 's1', action: 'STATUS' },
    { sessionId: 's1', action: ' status ' },
  ]) {
    const isolated = new Map<string, number>()
    assert.equal(countToolCall(isolated, 'dev_thread_coordinate', nonObservationArgs), null)
    assert.equal(countToolCall(isolated, 'dev_thread_coordinate', statusRead), null)
    assert.equal(countToolCall(isolated, 'dev_thread_coordinate', nonObservationArgs), null)
    assert.equal(countToolCall(isolated, 'dev_thread_coordinate', statusRead), null)
    assert.equal(countToolCall(isolated, 'dev_thread_coordinate', nonObservationArgs)?.nudge, REPEATED_CALL_NUDGE)
  }
})
