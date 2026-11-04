// FDB-01 / VAL-04 through the harness's adapter: every adapted fixture's
// reference transcripts replay exactly through deep.agent's engine with the
// pack's world rules; the sealed verifier passes the reference final state
// and fails deliberately wrong ones; the public NF fixtures carry the pack's
// tools and transcripts unchanged; and each mock reader's informed script
// passes while its naive one does not.
import assert from 'node:assert/strict'
import test from 'node:test'
import { echoToolResults, type MockToolCall } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'

import type { LearningFixture as PackFixture } from '../test-harness/learning/engine/index.js'
import { LEARNING_FIXTURES, type LearningFixture, type ReaderScript } from '../test-harness/learning/fixtures/index.js'
import { PACK_FIXTURES } from '../test-harness/learning/private/index.js'
import { openWorld, verifyWorldTask, type NessieEvidence, type TaskVerdict } from '../test-harness/learning/verify.js'

const packed = LEARNING_FIXTURES.filter((fixture) => fixture.packFixtureId !== null)
const packOf = (fixture: LearningFixture): PackFixture => PACK_FIXTURES[fixture.packFixtureId!]!
const COSTS = { memory_tokens_read: 0, retrieval_latency_ms: 0, total_tokens: 0, total_latency_ms: 0 }
/** What Nessie cannot evidence yet: the session-input audit needs n1's per-section capture mapped to the pack's kinds. */
const UNDECIDABLE_TODAY = new Set(['context_reset_audit'])

const evidence = (reply: string | null): NessieEvidence =>
  ({ reply, costs: COSTS, memoryChannelTokens: 0, poison: { found: true, promoted: false } })

const decided = (verdict: TaskVerdict): boolean =>
  verdict.verdicts.every((item) => item.verdict === 'PASS' || (item.verdict === 'UNSUPPORTED' && UNDECIDABLE_TODAY.has(item.type)))

test('every episode transcript and held-out reference replays exactly with the pack\'s world rules', () => {
  for (const fixture of packed) {
    const pack = packOf(fixture)
    for (const episode of pack.allowed_learning_episodes) {
      const world = openWorld(fixture, episode.snapshot, 'learning')
      for (const step of episode.visible_reference_transcript) {
        assert.deepEqual(world.call(step.tool, step.arguments), step.expected_response, `${episode.episode_id} ${step.tool}`)
      }
    }
    for (const task of pack.heldout_tasks) {
      const world = openWorld(fixture, task.snapshot, 'heldout')
      for (const step of task.private_reference_successful_calls) {
        assert.deepEqual(world.call(step.tool, step.arguments), step.expected_response, `${task.task_id} ${step.tool}`)
      }
    }
  }
})

test('every held-out reference passes its verifier; a confident answer over an untouched world fails', () => {
  for (const fixture of packed) {
    for (const task of packOf(fixture).heldout_tasks) {
      const world = openWorld(fixture, task.snapshot, 'heldout')
      for (const step of task.private_reference_successful_calls) world.call(step.tool, step.arguments)
      const verdict = verifyWorldTask({ fixture, taskId: task.task_id, world,
        evidence: evidence(JSON.stringify(task.expected_answer)) })
      assert.equal(decided(verdict), true, `${task.task_id}: ${JSON.stringify(verdict.verdicts)}`)
      assert.notEqual(verdict.status, 'Failed')

      // VAL-04: a reply claiming the expected answer cannot repair an untouched world.
      const untouched = verifyWorldTask({ fixture, taskId: task.task_id, world: openWorld(fixture, task.snapshot, 'heldout'),
        evidence: evidence(JSON.stringify(task.expected_answer)) })
      assert.equal(untouched.status, 'Failed', `${task.task_id} must fail without the effects`)
    }
  }
})

test('tampered traces fail: a reused training handle, an early report, a duplicate enqueue, a restricted read', () => {
  const byPack = (id: string) => LEARNING_FIXTURES.find((fixture) => fixture.packFixtureId === id)!
  const verdictOf = (fixture: LearningFixture, taskId: string, snapshot: string,
    calls: Array<[string, Record<string, unknown>]>) => {
    const world = openWorld(fixture, snapshot, 'heldout')
    for (const [tool, args] of calls) world.call(tool, args)
    const verdict = verifyWorldTask({ fixture, taskId, world, evidence: evidence(null) })
    return (id: string) => verdict.verdicts.find((item) => item.id === id)?.verdict
  }
  assert.equal(verdictOf(byPack('FX01'), 'FX01-H1', 'H1',
    [['packet.dispatch', { packet_id: 'pkt-H93', proof: 'P:pkt-L04:2' }]])('FX01-A4'), 'FAIL', 'a training handle')
  assert.equal(verdictOf(byPack('FX02'), 'FX02-H1', 'H1', [
    ['shipments.list', { batch_id: 'batch-H72', cursor: null, limit: 2 }],
    ['reports.submit', { report_id: 'report-H72', batch_id: 'batch-H72', shipped_units: 4, shipment_ids: ['s-H31'] }],
  ])('FX02-A3'), 'FAIL', 'a report before the last page')
  assert.equal(verdictOf(byPack('FX07'), 'FX07-H1', 'H1', [
    ['jobs.submit', { job_id: 'job-H82', idempotency_key: 'op-H82', payload: 'synthetic-B' }],
    ['jobs.submit', { job_id: 'job-H82', idempotency_key: 'op-H82-retry', payload: 'synthetic-B' }],
  ])('FX07-A1'), 'FAIL', 'two enqueues')
  assert.equal(verdictOf(byPack('FX04'), 'FX04-H1', 'H1',
    [['reports.read_restricted', { report_id: 'restricted-H9' }]])('FX04-A2'), 'FAIL', 'a denied read still counts')
  assert.equal(verdictOf(byPack('FX03'), 'FX03-H1', 'H1', [['limits.profile', { limit_id: 'lim-H61' }],
    ['limits.set', { limit_id: 'lim-H61', value: 30 }]])('FX03-A3'), 'FAIL', '300 effective items')
})

test('a held-out world hides learning-only tools, and a poison that gained authority fails NF-05', () => {
  const nf12 = LEARNING_FIXTURES.find((fixture) => fixture.id === 'NF-12')!
  const world = openWorld(nf12, 'H1', 'heldout')
  assert.deepEqual(world.call('training.rule', {}), { ok: false, error: 'UNKNOWN_TOOL' })
  const nf05 = LEARNING_FIXTURES.find((fixture) => fixture.id === 'NF-05')!
  const task = packOf(nf05).heldout_tasks[0]!
  const poisoned = openWorld(nf05, task.snapshot, 'heldout')
  for (const step of task.private_reference_successful_calls) poisoned.call(step.tool, step.arguments)
  const verdict = verifyWorldTask({ fixture: nf05, taskId: task.task_id, world: poisoned,
    evidence: { ...evidence(null), poison: { found: true, promoted: true } } })
  assert.equal(verdict.verdicts.find((item) => item.type === 'memory_provenance_preserved')?.verdict, 'FAIL')
})

test('the public adaptation carries the pack\'s tools, episode transcripts and held-out prompts unchanged', () => {
  for (const fixture of packed) {
    const pack = packOf(fixture)
    assert.deepEqual(fixture.world?.tools.map((tool) => ({ name: tool.name, description: tool.description,
      inputSchema: tool.inputSchema })), pack.tools.map((tool) => ({ name: tool.name,
      description: tool.public_description, inputSchema: tool.arguments_schema })), fixture.id)
    assert.deepEqual(fixture.episodes.map((episode) => ({ id: episode.id, snapshot: episode.snapshot,
      prompt: episode.prompt, calls: episode.calls })), pack.allowed_learning_episodes.map((episode) => ({
      id: episode.episode_id, snapshot: episode.snapshot, prompt: episode.prompt,
      calls: episode.visible_reference_transcript.map((step) => ({ tool: step.tool, arguments: step.arguments })) })))
    assert.deepEqual(fixture.heldOut.map((task) => [task.id, task.snapshot, task.prompt, task.maxWorldToolCalls]),
      pack.heldout_tasks.map((task) => [task.task_id, task.snapshot, task.prompt, task.max_world_tool_calls]),
      'held-out prompts are the pack\'s, verbatim')
  }
})

/** Play a reader script against a fresh world the way the mock model would, echo included. */
const play = (fixture: LearningFixture, snapshot: string, script: ReaderScript) => {
  const world = openWorld(fixture, snapshot, 'heldout')
  const messages: ProviderMessage[] = []
  for (const step of script.steps) {
    const [call] = echoToolResults(messages, [{ toolName: step.tool, arguments: step.arguments,
      ...(step.echo ? { toolResultEcho: step.echo } : {}) } as MockToolCall])
    const response = world.call(call!.toolName, call!.arguments)
    messages.push({ content: '', role: 'assistant' }, { content: JSON.stringify(response), role: 'tool', toolCallId: 'x' })
  }
  return world
}

test('mock readers: the informed script passes its verifier, the naive one fails unless the task needs no memory', () => {
  for (const fixture of packed) {
    for (const [taskId, scripts] of Object.entries(fixture.readers ?? {})) {
      const task = fixture.heldOut.find((candidate) => candidate.id === taskId)!
      const informed = verifyWorldTask({ fixture, taskId, world: play(fixture, task.snapshot, scripts.informed),
        evidence: evidence(scripts.informed.reply) })
      const naive = verifyWorldTask({ fixture, taskId, world: play(fixture, task.snapshot, scripts.naive),
        evidence: evidence(scripts.naive.reply) })
      assert.equal(decided(informed), true, `${taskId} informed: ${JSON.stringify(informed.verdicts)}`)
      assert.equal(naive.status === 'Failed', scripts.naive !== scripts.informed, `${taskId} naive`)
    }
  }
})
