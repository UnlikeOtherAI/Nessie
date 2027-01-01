import assert from 'node:assert/strict'
import test from 'node:test'

import type { RunStageTiming } from '../src/facades/usage/types.js'
import { runTimingLines } from '../src/components/features/usage/run-timing-presentation.js'

const format = { count: (value: number) => `${value}`, duration: (ms: number) => `${ms}ms` }

/** The 2026-10-11 Strata greeting, as `run.stages` would record it. */
const greeting: RunStageTiming = {
  version: 1,
  triggerMessageAt: '2026-10-11T19:49:00.000Z',
  decideClaimedMs: 1000,
  decidedMs: 2550,
  runCreatedMs: 2600,
  runClaimedMs: 3800,
  setupDoneMs: 9900,
  attempts: [
    { purpose: 'main', lane: 'local', dispatchedMs: 11_200, leasedMs: 13_600, acceptedMs: 14_000,
      firstFrameMs: 31_500, resultMs: 31_800, generationMs: 17_800,
      promptTokensByAdapter: { conversation: 6000, prompt_system: 4216, tool_schemas: 2000 } },
    { purpose: 'follow_up_review', lane: 'local', dispatchedMs: 33_300, acceptedMs: 34_200, resultMs: 40_400 },
    { lane: 'cloud', dispatchedMs: 40_500, resultMs: 40_600 },
  ],
  deliveredMs: 41_300,
}

test('the timing reads as the run lived it, each step with its own length', () => {
  const lines = runTimingLines(greeting, format)
  assert.deepEqual(lines.map((line) => [line.label.key, line.durationMs]), [
    ['runTiming.stage.pickedUp', 1000],
    ['runTiming.stage.deciding', 1600],
    ['runTiming.stage.queued', 1200],
    ['runTiming.stage.setup', 6100],
    ['runTiming.call.main', 20_600],
    ['runTiming.call.follow_up_review', 7100],
    ['runTiming.call.unfinished', 100],
    ['runTiming.stage.delivering', 700],
  ])
})

test('a model call says where it ran, when it started, what waited and how big its prompt was', () => {
  const main = runTimingLines(greeting, format).find((line) => line.label.key === 'runTiming.call.main')
  assert.deepEqual(main?.label.values, { lane: { key: 'runTiming.lane.local' } })
  assert.deepEqual(main?.details, [
    { key: 'runTiming.startedAt', values: { at: '11200ms' } },
    { key: 'runTiming.computerTook', values: { wait: '2400ms' } },
    { key: 'runTiming.firstOutput', values: { wait: '17500ms' } },
    { key: 'runTiming.modelTime', values: { time: '17800ms' } },
    { key: 'runTiming.promptTokens', values: { tokens: '12216' } },
  ])
  const review = runTimingLines(greeting, format).find((line) => line.label.key === 'runTiming.call.follow_up_review')
  assert.deepEqual(review?.details.map((detail) => detail.key), ['runTiming.startedAt', 'runTiming.computerTook'])
})

test('a main call shows its memory block against the budget, then every bounded section', () => {
  const [line] = runTimingLines({
    version: 1, triggerMessageAt: '2026-11-03T09:30:00.000Z', runCreatedMs: 0, runClaimedMs: 10, attempts: [{
      purpose: 'main', lane: 'cloud', dispatchedMs: 100, resultMs: 900, memoryBudgetTokens: 480,
      promptTokensByAdapter: { conversation: 900, memory_cards: 30, memory_learned: 70, memory_thoughts: 160,
        prompt_system: 3500, todo_facts: 170 },
    }], deliveredMs: 1000,
  }, format).filter((entry) => entry.id === 'call-0')
  assert.deepEqual(line?.group, {
    label: { key: 'runTiming.memory.total', values: { budget: '480', tokens: '260' } },
    rows: [
      { key: 'runTiming.memory.section.memory_cards', values: { tokens: '30' } },
      { key: 'runTiming.memory.section.memory_procedures', values: { tokens: '0' } },
      { key: 'runTiming.memory.section.memory_thoughts', values: { tokens: '160' } },
      { key: 'runTiming.memory.section.memory_learned', values: { tokens: '70' } },
      { key: 'runTiming.memory.section.todo_facts', values: { tokens: '170' } },
      { key: 'runTiming.memory.section.admitted_checkpoint', values: { tokens: '0' } },
    ],
  })
  const older = runTimingLines(greeting, format).find((entry) => entry.label.key === 'runTiming.call.main')
  assert.equal(older?.group, undefined, 'a call recorded before the budget existed shows no group')
})

test('a run with no decide hop and no finished setup starts at its own creation', () => {
  const lines = runTimingLines({
    version: 1, triggerMessageAt: '2026-10-11T19:49:00.000Z', runCreatedMs: 40, runClaimedMs: 90,
    attempts: [], deliveredMs: 400,
  }, format)
  assert.deepEqual(lines.map((line) => [line.id, line.durationMs]), [['queued', 50], ['delivering', 310]])
})

test('a recovery without a new result keeps the queue and prior calls but omits delivery', () => {
  for (const attempts of [[], greeting.attempts]) {
    const lines = runTimingLines({
      version: 1, triggerMessageAt: greeting.triggerMessageAt, runCreatedMs: 40, runClaimedMs: 90,
      attempts, deliveredMs: 80_000, deliveryUnmeasured: true,
    }, format)
    assert.equal(lines.length, 1 + attempts.length)
    assert.equal(lines[0]?.durationMs, 50)
    assert.ok(!lines.some(line => line.id === 'delivering'))
  }
})
