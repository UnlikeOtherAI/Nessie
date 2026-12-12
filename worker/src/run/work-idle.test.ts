import assert from 'node:assert/strict'
import test from 'node:test'

import { noteWorkActivity, startIdleWatchdog, withWorkActivity, WorkIdleError } from './work-idle.js'

const MINUTE = 60_000

test('the idle limit runs from the last sign of life, never from the start', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let idled = 0
  const watchdog = startIdleWatchdog(30 * MINUTE, () => { idled += 1 })
  for (let minute = 0; minute < 120; minute += 29) {
    t.mock.timers.tick(29 * MINUTE)
    watchdog.touch()
  }
  assert.equal(idled, 0, 'work that shows a sign every 29 minutes for two hours was cut off')
  t.mock.timers.tick(30 * MINUTE - 1)
  assert.equal(idled, 0)
  t.mock.timers.tick(1)
  assert.equal(idled, 1, 'thirty silent minutes end the wait, once')
  t.mock.timers.tick(60 * MINUTE)
  assert.equal(idled, 1)
})

test('a limit beyond one Node timer re-arms instead of firing early', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let idled = false
  const limitMs = 40 * 24 * 60 * MINUTE
  const watchdog = startIdleWatchdog(limitMs, () => { idled = true })
  t.mock.timers.tick(30 * 24 * 60 * MINUTE)
  assert.equal(idled, false)
  t.mock.timers.tick(10 * 24 * 60 * MINUTE)
  assert.equal(idled, true)
  watchdog.dispose()
})

test('a disposed watchdog never fires', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  let idled = false
  startIdleWatchdog(MINUTE, () => { idled = true }).dispose()
  t.mock.timers.tick(10 * MINUTE)
  assert.equal(idled, false)
})

test('a sign of life deep inside nested work reaches every wait enclosing it', async () => {
  const touched: string[] = []
  await withWorkActivity(() => touched.push('outer'), async () => {
    await withWorkActivity(() => touched.push('inner'), async () => {
      await Promise.resolve()
      noteWorkActivity()
    })
  })
  assert.deepEqual(touched, ['inner', 'outer'])
  noteWorkActivity()
  assert.deepEqual(touched, ['inner', 'outer'], 'outside any call a sign of life touches nothing')
})

test('the idle error names what was silent and the limit in whole minutes', () => {
  const error = new WorkIdleError('mcp_crm_search', 30 * MINUTE)
  assert.equal(error.subject, 'mcp_crm_search')
  assert.equal(error.minutes, 30)
  assert.equal(new WorkIdleError('x', 1_000).minutes, 1)
})
