import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { mapAcceptResponse, mapCallFailure } from '../src/facades/calls/call-presentation'

test('only a successful no-code response means the call is open', () => {
  assert.equal(mapAcceptResponse(undefined), 'open')
  for (const failure of [new TypeError('Failed to fetch'), new DOMException('Retired', 'AbortError'),
    new ApiClientError('Internal server error', undefined, 500), undefined]) {
    assert.equal(mapCallFailure(failure), 'retry')
  }
})

test('call failures retain the known conflict presentations', () => {
  assert.equal(mapCallFailure(new ApiClientError('Accepted', 'CALL_ALREADY_ACCEPTED', 409)), 'open')
  assert.equal(mapCallFailure(new ApiClientError('Expired', 'CALL_NO_LONGER_RINGING', 409)), 'missed')
  assert.equal(mapCallFailure(new ApiClientError('Denied', 'FORBIDDEN', 403)), 'retry')
})
