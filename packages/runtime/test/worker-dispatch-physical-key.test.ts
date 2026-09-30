import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { parseSweepPhysicalKey } from '../src/worker-dispatch-target.js'

test('physical sweep keys preserve exact UUID and BIGINT identities', () => {
  const id = randomUUID()
  assert.equal(parseSweepPhysicalKey(id), id)
  // These must remain strings; conversion to Number loses event identity.
  for (const key of ['1', '9007199254740993', '9223372036854775807']) {
    assert.equal(parseSweepPhysicalKey(key), key)
  }
})

test('invalid, aliased and overflowing physical keys cannot reach a continuation', () => {
  for (const key of [null, {}, 1, '', '0', '-1', '01', '1.0', '1e3', ' 1', '1 ',
    '9223372036854775808', '9999999999999999999999999', "1' OR true", 'not-a-uuid']) {
    assert.throws(() => parseSweepPhysicalKey(key))
  }
})
