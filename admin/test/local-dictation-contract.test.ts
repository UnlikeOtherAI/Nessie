import assert from 'node:assert/strict'
import test from 'node:test'
import { isDictationStatus } from '../../native/dictation/contract'

test('native progress refuses corrupt counters and unknown lifecycle states', () => {
  const status = { phase: 'downloading', downloadedBytes: 12, totalBytes: 100,
    enabled: false, error: null, serviceUrl: null }
  assert.equal(isDictationStatus(status), true)
  for (const patch of [{ phase: 'complete' }, { totalBytes: 0 }, { downloadedBytes: -1 },
    { downloadedBytes: 101 }, { downloadedBytes: Number.NaN }, { enabled: 'yes' }, { serviceUrl: 1 }]) {
    assert.equal(isDictationStatus({ ...status, ...patch }), false)
  }
})
