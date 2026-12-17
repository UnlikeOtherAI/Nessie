import assert from 'node:assert/strict'
import test from 'node:test'

import { buildNextScheduledRunAt, mergeScheduleTiming } from '../src/scheduling.js'

/** A one-off given a recurring timing stops being one, so the scheduler fires it again. */

const oneOff = { mode: 'once', at: '2030-01-01T09:00:00.000Z', prompt: 'Remind me', createdByUserId: 'u1' }

test('a cron with no mode drops the one-off\'s mode and time; everything else stays', () => {
  const merged = mergeScheduleTiming(oneOff, { cron: '0 9 * * 1' })
  assert.deepEqual(merged, { prompt: 'Remind me', createdByUserId: 'u1', cron: '0 9 * * 1' })
  const from = new Date('2030-01-07T09:00:00.000Z')
  assert.ok(buildNextScheduledRunAt({ config: merged, type: 'scheduled', from, now: from }), 'it fires again')
})

test('a patch that names a mode, or brings no recurring timing, merges as it is', () => {
  assert.deepEqual(mergeScheduleTiming(oneOff, { prompt: 'New words' }), { ...oneOff, prompt: 'New words' })
  assert.deepEqual(mergeScheduleTiming(oneOff, { mode: null, cron: '0 9 * * 1' }),
    { ...oneOff, mode: null, cron: '0 9 * * 1' })
  assert.deepEqual(mergeScheduleTiming(oneOff, { cron: null }), { ...oneOff, cron: null })
})
