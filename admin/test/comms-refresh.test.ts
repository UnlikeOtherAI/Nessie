import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { retainCommsReadAfterError } from '../src/facades/comms/refresh'

test('only transient refresh failures preserve the same query rows', () => {
  const rows = { data: [], isError: true }
  for (const status of [429, 500, 503]) {
    assert.equal(retainCommsReadAfterError({ ...rows, error: new ApiClientError('Unavailable', undefined, status) }), true)
  }
  assert.equal(retainCommsReadAfterError({ ...rows, error: new TypeError('Network error') }), true)
  for (const status of [400, 401, 403, 404]) {
    assert.equal(retainCommsReadAfterError({ ...rows, error: new ApiClientError('Refused', undefined, status) }), false)
  }
  assert.equal(retainCommsReadAfterError({ ...rows, data: undefined, error: new TypeError('Network error') }), false)
  assert.equal(retainCommsReadAfterError({ ...rows, isError: false, error: null }), false)
})
