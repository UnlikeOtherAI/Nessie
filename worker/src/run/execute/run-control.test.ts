import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { RunInterruption, runInterruptionOf, watchRunControl } from './run-control.js'

const settle = async (turns = 10): Promise<void> => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

const fakeRun = () => {
  const flags = { cancelRequestedAt: null as Date | null, pauseRequestedAt: null as Date | null }
  const reads: unknown[] = []
  const prisma = { run: { findUnique: async (args: unknown) => {
    reads.push(args)
    return { ...flags }
  } } } as unknown as PrismaClient
  return { flags, prisma, reads }
}

test('one read of both flags a second; Stop aborts the run-scoped signal with its kind', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const run = fakeRun()
  const watch = watchRunControl(run.prisma, 'run-1')
  t.after(watch.dispose)
  t.mock.timers.tick(1_000)
  await settle()
  assert.deepEqual(run.reads, [{
    select: { cancelRequestedAt: true, pauseRequestedAt: true }, where: { id: 'run-1' },
  }])
  assert.equal(watch.signal.aborted, false)
  run.flags.cancelRequestedAt = new Date()
  t.mock.timers.tick(1_000)
  await settle()
  assert.equal(watch.signal.aborted, true)
  assert.equal(runInterruptionOf(watch.signal)?.kind, 'stop')
  t.mock.timers.tick(5_000)
  await settle()
  assert.equal(run.reads.length, 2, 'an aborted watch stops reading')
})

test('Pause aborts with its own kind, and Stop wins when both are pressed', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  for (const [flags, kind] of [
    [{ pause: true }, 'pause'], [{ pause: true, cancel: true }, 'stop'],
  ] as const) {
    const run = fakeRun()
    if ('cancel' in flags) run.flags.cancelRequestedAt = new Date()
    run.flags.pauseRequestedAt = new Date()
    const watch = watchRunControl(run.prisma, 'run-1')
    t.mock.timers.tick(1_000)
    await settle()
    assert.ok(watch.signal.reason instanceof RunInterruption)
    assert.equal(runInterruptionOf(watch.signal)?.kind, kind)
    watch.dispose()
  }
})

test('the watch answers only while the loop runs, and a narrow client never throws from its timer', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const watch = watchRunControl({} as PrismaClient, 'run-1')
  assert.equal(watch.current(), watch.signal)
  t.mock.timers.tick(3_000)
  await settle()
  assert.equal(watch.signal.aborted, false)
  watch.dispose()
  assert.equal(watch.current(), undefined, 'a disposed watch governs nothing the outcome does')
  assert.equal(runInterruptionOf(undefined), null)
})

test('the fixed deadline aborts in-flight work without waiting for another tool or database read', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.now() })
  const run = fakeRun()
  const reason = new Error('Service time budget spent')
  const watch = watchRunControl(run.prisma, 'service-run', { at: new Date(Date.now() + 600_000), reason })
  t.after(watch.dispose)
  const stalledCall = new Promise<unknown>((resolve) => {
    watch.signal.addEventListener('abort', () => resolve(watch.signal.reason), { once: true })
  })
  t.mock.timers.tick(599_999)
  assert.equal(watch.signal.aborted, false)
  t.mock.timers.tick(1)
  assert.equal(await stalledCall, reason)
  assert.equal(runInterruptionOf(watch.signal), null, 'a budget failure is not a person pressing Stop')
  await settle()
  const readsAtDeadline = run.reads.length
  t.mock.timers.tick(5_000)
  await settle()
  assert.equal(run.reads.length, readsAtDeadline)
})

test('disposing the run watch cancels its deadline before outcome work starts', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.now() })
  const watch = watchRunControl(fakeRun().prisma, 'service-run',
    { at: new Date(Date.now() + 1), reason: new Error('expired') })
  watch.dispose()
  t.mock.timers.tick(1_000)
  assert.equal(watch.signal.aborted, false)
})
