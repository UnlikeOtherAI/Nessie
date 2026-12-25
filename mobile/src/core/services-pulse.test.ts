import assert from 'node:assert/strict'
import test from 'node:test'
import { settled } from './core-fixtures'
import { stage } from './service-fixtures'
import { LOST_AFTER_MS, startPulse } from './services/pulse'
import { SessionEndedError } from './session/request'

const EVERY = 1000

type Run = { wanted(): boolean; end(): Promise<void>; fail(error: Error): Promise<void> }

const beating = async (over: { front?: boolean; leave?(): Promise<void> } = {}) => {
  const set = await stage({ front: over.front })
  const runs: Run[] = []
  const pulse = startPulse({
    context: set.context, front: set.front, report: set.report, every: EVERY,
    run: wanted => new Promise((resolve, reject) => {
      runs.push({
        wanted,
        end: () => { resolve(); return settled() },
        fail: error => { reject(error); return settled() },
      })
    }),
    ...(over.leave ? { leave: over.leave } : {}),
  })
  await set.rest()
  const last = (): Run => {
    const run = runs.at(-1)
    assert.ok(run)
    return run
  }
  return { ...set, pulse, runs, last }
}

test('it runs at once, and again a while after each run has ended', async () => {
  const { last, pass, runs } = await beating()
  assert.equal(runs.length, 1)
  await pass(EVERY * 5)
  assert.equal(runs.length, 1)
  await last().end()
  await pass(EVERY - 1)
  assert.equal(runs.length, 1)
  await pass(1)
  assert.equal(runs.length, 2)
})

test('asking during a run gives one more run after it', async () => {
  const { last, pulse, rest, runs } = await beating()
  pulse.again()
  pulse.again()
  await rest()
  assert.equal(runs.length, 1)
  await last().end()
  await rest()
  assert.equal(runs.length, 2)
  await last().end()
  await rest()
  assert.equal(runs.length, 2)
})

test('nothing runs behind other apps, and coming back runs at once', async () => {
  let left = 0
  const { foreground, last, pass, pulse, rest, runs } = await beating({
    leave: () => { left += 1; return Promise.resolve() },
  })
  await last().end()
  await foreground(false)
  await foreground(false)
  assert.equal(left, 1)
  pulse.again()
  await rest()
  await pass(EVERY * 10)
  assert.equal(runs.length, 1)
  await foreground(true)
  assert.equal(runs.length, 2)
})

test('an app the system started behind others waits until somebody sees it', async () => {
  const { foreground, pass, runs } = await beating({ front: false })
  await pass(EVERY * 10)
  assert.equal(runs.length, 0)
  await foreground(true)
  assert.equal(runs.length, 1)
})

test('a server that cannot be reached is reported once, and again after it has answered', async () => {
  const { last, messages, pass } = await beating()
  await last().fail(new Error('offline'))
  await pass(EVERY)
  await last().fail(new Error('still offline'))
  assert.deepEqual(messages(), ['offline'])
  await pass(EVERY)
  await last().end()
  await pass(EVERY)
  await last().fail(new Error('offline again'))
  assert.deepEqual(messages(), ['offline', 'offline again'])
})

test('a request that never answers does not stop the ones after it, and its answer comes too late', async () => {
  const { pass, runs } = await beating()
  const [lost] = runs
  assert.ok(lost)
  await pass(LOST_AFTER_MS)
  assert.equal(runs.length, 2)
  assert.equal(lost.wanted(), false)
  await lost.end()
  await pass(EVERY)
  // The late answer did not count as the end of the run that took its place.
  assert.equal(runs.length, 2)
})

test('a session that ended is no fault, and a stopped pulse is silent', async () => {
  const { last, listening, messages, pass, pulse, runs } = await beating()
  await last().fail(new SessionEndedError())
  await pass(EVERY)
  pulse.stop()
  assert.equal(last().wanted(), false)
  await last().fail(new Error('too late'))
  await pass(EVERY * 10)
  assert.equal(runs.length, 2)
  assert.equal(listening(), 0)
  assert.deepEqual(messages(), [])
})
