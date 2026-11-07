import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { isAdminApiLoadFailure } from '../src/lib/native-admin-api-recovery'

test('failed API reads can offer an update without replacing authentication or field errors', () => {
  for (const status of [404, 426, 500, 502, 503]) {
    assert.equal(isAdminApiLoadFailure(new ApiClientError('Request failed', undefined, status)), true)
  }
  assert.equal(isAdminApiLoadFailure(new ApiClientError('Schema changed', 'INVALID_RESPONSE', 200)), true)
  assert.equal(isAdminApiLoadFailure(new TypeError('Failed to fetch')), true)
  assert.equal(isAdminApiLoadFailure(new SyntaxError('Invalid JSON')), true)
  for (const status of [400, 401, 403, 409, 422, 429]) {
    assert.equal(isAdminApiLoadFailure(new ApiClientError('Request refused', undefined, status)), false)
  }
  assert.equal(isAdminApiLoadFailure(new DOMException('Cancelled', 'AbortError')), false)
  assert.equal(isAdminApiLoadFailure(new Error('Unrelated error')), false)
})
