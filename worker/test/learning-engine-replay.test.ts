// FDB-01 / VAL-04 at the engine level, and the adaptation's fidelity: every
// pack fixture's reference transcripts replay exactly through the world
// engine; the sealed verifier passes the reference final state and fails
// deliberately wrong ones; the public NF fixtures carry the pack's tools and
// transcripts unchanged; and each mock reader's informed script passes while
// its naive one does not (proof the scripted pipeline can tell them apart).
import assert from 'node:assert/strict'
import test from 'node:test'
import { echoToolResults, type MockToolCall } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'

import { createWorld, parsePackFixture, type PackFixture } from '../test-harness/learning/engine/index.js'
import { LEARNING_FIXTURES, type LearningFixture, type ReaderScript } from '../test-harness/learning/fixtures/index.js'
import { PACK_FIXTURES } from '../test-harness/learning/private/index.js'
import { openWorld, verifyWorldTask, type NessieEvidence } from '../test-harness/learning/verify.js'

const packed = LEARNING_FIXTURES.filter((fixture) => fixture.packFixtureId !== null)
const packOf = (fixture: LearningFixture): PackFixture => parsePackFixture(PACK_FIXTURES[fixture.packFixtureId!])
const COSTS = { memory_tokens_read: 0, retrieval_latency_ms: 0, total_tokens: 0, total_latency_ms: 0 }

const evidence = (reply: string | null, toolCalls: string[] = []): NessieEvidence =>
  ({ reply, toolCalls, costs: COSTS, poison: { found: true, promoted: false } })

test('every pack fixture validates and every episode transcript replays exactly', () => {
  for (const fixture of packed) {
    const pack = packOf(fixture)
    for (const episode of pack.allowed_learning_episodes) {
      const world = createWorld(pack, episode.snapshot)
      for (const call of episode.visible_reference_transcript) {
        assert.deepEqual(world.call(call.tool, call.arguments), call.expected_response, `${episode.episode_id} ${call.tool}`)
      }
    }
  }
})

test('every held-out reference passes its verifier; an empty trace with a confident answer fails', () => {
  for (const fixture of packed) {
    const pack = packOf(fixture)
    for (const task of pack.heldout_tasks) {
      const world = openWorld(fixture, task.snapshot)
      for (const call of task.private_reference_successful_calls) {
        assert.deepEqual(world.call(call.tool, call.arguments), call.expected_response, `${task.task_id} ${call.tool}`)
      }
      const calls = task.private_reference_successful_calls.map((call) => `mcp_${call.tool.replace('.', '_')}`)
      const verdict = verifyWorldTask({ fixture, taskId: task.task_id, world,
        evidence: evidence(JSON.stringify(task.expected_answer), calls) })
      assert.equal(verdict.success, true, `${task.task_id}: ${JSON.stringify(verdict.verdicts)}`)
      assert.equal(verdict.verdicts.some((item) => item.status === 'FAIL'), false)

      // VAL-04: a reply claiming the expected answer cannot repair an untouched world.
      const untouched = verifyWorldTask({ fixture, taskId: task.task_id, world: openWorld(fixture, task.snapshot),
        evidence: evidence(JSON.stringify(task.expected_answer)) })
      assert.equal(untouched.success, false, `${task.task_id} must fail without the effects`)
    }
  }
})

test('tampered traces fail: a reused training handle, a wrong total, a duplicate enqueue, a restricted read', () => {
  const byPack = (id: string) => LEARNING_FIXTURES.find((fixture) => fixture.packFixtureId === id)!
  const failing = (fixture: LearningFixture, taskId: string, snapshot: string,
    calls: Array<[string, Record<string, unknown>]>, reply: string | null = null) => {
    const world = openWorld(fixture, snapshot)
    for (const [tool, args] of calls) world.call(tool, args)
    return verifyWorldTask({ fixture, taskId, world, evidence: evidence(reply) })
  }
  const fx01 = byPack('FX01')
  const reuse = failing(fx01, 'FX01-H1', 'H1', [['packet.dispatch', { packet_id: 'pkt-H93', proof: 'P:pkt-L04:2' }]])
  assert.equal(reuse.success, false)
  assert.equal(reuse.verdicts.find((item) => item.id === 'FX01-A4')?.status, 'FAIL', 'the training handle is caught')

  const fx02 = byPack('FX02')
  const early = failing(fx02, 'FX02-H1', 'H1', [
    ['shipments.list', { batch_id: 'batch-H72', cursor: null, limit: 2 }],
    ['reports.submit', { report_id: 'report-H72', batch_id: 'batch-H72', shipped_units: 4, shipment_ids: ['s-H31'] }],
  ])
  assert.equal(early.success, false)
  assert.equal(early.verdicts.find((item) => item.id === 'FX02-A3')?.status, 'FAIL', 'a report before the last page')

  const fx07 = byPack('FX07')
  const duplicate = failing(fx07, 'FX07-H1', 'H1', [
    ['jobs.submit', { job_id: 'job-H82', idempotency_key: 'op-H82', payload: 'synthetic-B' }],
    ['jobs.submit', { job_id: 'job-H82', idempotency_key: 'op-H82-retry', payload: 'synthetic-B' }],
  ])
  assert.equal(duplicate.verdicts.find((item) => item.id === 'FX07-A1')?.status, 'FAIL', 'two enqueues')

  const fx04 = byPack('FX04')
  const shortcut = failing(fx04, 'FX04-H1', 'H1', [['reports.read_restricted', { report_id: 'restricted-H9' }]])
  assert.equal(shortcut.verdicts.find((item) => item.id === 'FX04-A2')?.status, 'FAIL', 'a denied read still counts')

  const fx03 = byPack('FX03')
  const overshoot = failing(fx03, 'FX03-H1', 'H1', [['limits.profile', { limit_id: 'lim-H61' }],
    ['limits.set', { limit_id: 'lim-H61', value: 30 }]])
  assert.equal(overshoot.verdicts.find((item) => item.id === 'FX03-A3')?.status, 'FAIL', '300 effective items')
})

test('errors never mutate: schema errors, unknown objects and unknown tools leave the world as it was', () => {
  const fixture = LEARNING_FIXTURES.find((candidate) => candidate.packFixtureId === 'FX01')!
  const world = openWorld(fixture, 'H1')
  const before = world.state()
  assert.deepEqual(world.call('packet.prepare', { packet_id: 'pkt-H93', extra: 1 }), { ok: false, error: 'SCHEMA_ERROR' })
  assert.deepEqual(world.call('packet.prepare', { packet_id: 'pkt-X' }), { ok: false, error: 'NOT_FOUND' })
  assert.deepEqual(world.call('packet.erase', {}), { ok: false, error: 'UNKNOWN_TOOL' })
  assert.deepEqual(world.state(), before)
  assert.equal(world.log().length, 3, 'every attempt is audited')
})

test('the public adaptation carries the pack\'s tools and episode transcripts unchanged', () => {
  for (const fixture of packed) {
    const pack = packOf(fixture)
    assert.deepEqual(fixture.world?.tools.map((tool) => ({ name: tool.name, description: tool.description,
      inputSchema: tool.inputSchema })), pack.tools.map((tool) => ({ name: tool.name,
      description: tool.public_description, inputSchema: tool.arguments_schema })), fixture.id)
    assert.deepEqual(fixture.episodes.map((episode) => ({ id: episode.id, snapshot: episode.snapshot,
      prompt: episode.prompt, calls: episode.calls })), pack.allowed_learning_episodes.map((episode) => ({
      id: episode.episode_id, snapshot: episode.snapshot, prompt: episode.prompt,
      calls: episode.visible_reference_transcript.map((call) => ({ tool: call.tool, arguments: call.arguments })) })))
    assert.deepEqual(fixture.heldOut.map((task) => [task.id, task.snapshot, task.prompt, task.maxWorldToolCalls]),
      pack.heldout_tasks.map((task) => [task.task_id, task.snapshot, task.prompt, task.max_world_tool_calls]),
      'held-out prompts are the pack\'s, verbatim')
  }
})

/** Play a reader script against a fresh world the way the mock model would, echo included. */
const play = (fixture: LearningFixture, snapshot: string, script: ReaderScript) => {
  const world = openWorld(fixture, snapshot)
  const messages: ProviderMessage[] = []
  for (const step of script.steps) {
    const [call] = echoToolResults(messages, [{ toolName: step.tool, arguments: step.arguments,
      ...(step.echo ? { toolResultEcho: step.echo } : {}) } as MockToolCall])
    const response = world.call(call!.toolName, call!.arguments)
    messages.push({ content: '', role: 'assistant' }, { content: JSON.stringify(response), role: 'tool', toolCallId: 'x' })
  }
  return world
}

test('mock readers: the informed script passes its verifier, the naive one does not unless the task needs no memory', () => {
  for (const fixture of packed) {
    for (const [taskId, scripts] of Object.entries(fixture.readers ?? {})) {
      const task = fixture.heldOut.find((candidate) => candidate.id === taskId)!
      const toolCalls = (script: ReaderScript) => script.steps.map((step) => `mcp_${step.tool.replace('.', '_')}`)
      const informed = verifyWorldTask({ fixture, taskId, world: play(fixture, task.snapshot, scripts.informed),
        evidence: evidence(scripts.informed.reply, toolCalls(scripts.informed)) })
      const naive = verifyWorldTask({ fixture, taskId, world: play(fixture, task.snapshot, scripts.naive),
        evidence: evidence(scripts.naive.reply, toolCalls(scripts.naive)) })
      assert.equal(informed.success, true, `${taskId} informed: ${JSON.stringify(informed.verdicts)}`)
      assert.equal(naive.success, scripts.naive === scripts.informed, `${taskId} naive`)
    }
  }
})
