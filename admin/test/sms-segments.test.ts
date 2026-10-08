import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateSmsSegments } from '../src/components/features/comms/sms-segments'

test('SMS estimates distinguish septets, extension characters and UTF-16 units', () => {
  assert.deepEqual(estimateSmsSegments(''), { encoding: 'GSM-7', segments: 0 })
  assert.deepEqual(estimateSmsSegments('a'.repeat(160)), { encoding: 'GSM-7', segments: 1 })
  assert.deepEqual(estimateSmsSegments('a'.repeat(161)), { encoding: 'GSM-7', segments: 2 })
  assert.deepEqual(estimateSmsSegments('€'.repeat(81)), { encoding: 'GSM-7', segments: 2 })
  assert.deepEqual(estimateSmsSegments('č'.repeat(70)), { encoding: 'UCS-2', segments: 1 })
  assert.deepEqual(estimateSmsSegments('č'.repeat(71)), { encoding: 'UCS-2', segments: 2 })
  assert.deepEqual(estimateSmsSegments('🙂'.repeat(36)), { encoding: 'UCS-2', segments: 2 })
})
