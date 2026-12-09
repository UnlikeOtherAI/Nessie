import assert from 'node:assert/strict'
import test from 'node:test'

import { CREDIT_FAREWELL_NOTICE, scheduleCreditEnding } from '../src/facades/voice/voice-credit-ending.js'

test('a browser call refused more credits beeps, tries once more, says goodbye, then hangs up', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const steps: string[] = []
  // The renewal is refused a minute before the current session runs out.
  scheduleCreditEnding(60_000, {
    warn: () => steps.push('warn'),
    retry: () => steps.push('retry'),
    farewell: () => steps.push('farewell'),
    hangUp: () => steps.push('hang up'),
  })
  t.mock.timers.tick(0)
  assert.deepEqual(steps, ['warn'])
  t.mock.timers.tick(25_000)
  assert.deepEqual(steps, ['warn', 'retry'])
  t.mock.timers.tick(15_000)
  assert.deepEqual(steps, ['warn', 'retry', 'farewell'])
  t.mock.timers.tick(16_999)
  assert.deepEqual(steps, ['warn', 'retry', 'farewell'])
  t.mock.timers.tick(1)
  assert.deepEqual(steps, ['warn', 'retry', 'farewell', 'hang up'])
})

test('a refusal well before the end waits to warn until a minute is left', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const steps: string[] = []
  scheduleCreditEnding(600_000, {
    warn: () => steps.push('warn'), retry: () => steps.push('retry'),
    farewell: () => steps.push('farewell'), hangUp: () => steps.push('hang up'),
  })
  t.mock.timers.tick(539_999)
  assert.deepEqual(steps, [])
  t.mock.timers.tick(1)
  assert.deepEqual(steps, ['warn'])
})

test('the goodbye is an instruction the model voices in the call\'s own language', () => {
  assert.match(CREDIT_FAREWELL_NOTICE, /run out of credits/)
  assert.match(CREDIT_FAREWELL_NOTICE, /in the language you have been speaking/)
})
