import assert from 'node:assert/strict'
import test from 'node:test'
import { isUoaAuthorizationUnavailableRejection } from '../src/uoa-org-request.js'

test('integration uncertainty is retryable while explicit authentication refusals stay denied', () => {
  for (const upstreamCode of [undefined, 'CONFIG_FETCH_FAILED']) {
    assert.equal(isUoaAuthorizationUnavailableRejection({ statusCode: 400, upstreamCode }), true)
  }
  for (const upstreamCode of ['ACCESS_DENIED', 'INVALID_TOKEN', 'SUBJECT_REVOKED']) {
    assert.equal(isUoaAuthorizationUnavailableRejection({ statusCode: 400, upstreamCode }), false)
  }
  for (const statusCode of [401, 403, 404]) {
    assert.equal(isUoaAuthorizationUnavailableRejection({ statusCode }), false)
  }
  for (const statusCode of [408, 429]) {
    assert.equal(isUoaAuthorizationUnavailableRejection({ statusCode }), true)
  }
})
