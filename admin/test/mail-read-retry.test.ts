import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { retryMailRead } from '../src/facades/mail/mail-retry.js'

test('mail reads retry a temporary provider failure twice without retrying entitlement or session failures', () => {
  const error = new ApiClientError('Unavailable', 'PROVIDER_FAILED', 502)
  assert.equal(retryMailRead(0, error), true)
  assert.equal(retryMailRead(1, error), true)
  assert.equal(retryMailRead(2, error), false)
  for (const [code, status] of [['NEEDS_REAUTHORIZATION', 409], ['CAPABILITY_UNSUPPORTED', 409],
    ['NOT_FOUND', 404], ['UNAUTHORIZED', 401], ['FORBIDDEN', 403], ['OTHER_FAILURE', 502]] as const) {
    assert.equal(retryMailRead(0, new ApiClientError('Unavailable', code, status)), false)
  }
})
