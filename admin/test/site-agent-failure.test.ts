import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { siteAgentFailure } from '../src/lib/site-agent-failure'

test('only the authoritative credit refusal offers funding recovery', () => {
  assert.equal(siteAgentFailure(new ApiClientError('safe', 'CREDITS_EXHAUSTED', 402)), 'credits')
  for (const [code, status] of [['SITE_AGENT_MODEL_INVALID', 502], ['UOA_BILLING_RESPONSE_INVALID', 502],
    ['SITE_AGENT_UNAVAILABLE', 503],
    ['CREDITS_EXHAUSTED', 502], ['PROVIDER_BILLING', 402]] as const) {
    assert.equal(siteAgentFailure(new ApiClientError('safe', code, status)), 'service')
  }
  assert.equal(siteAgentFailure(new ApiClientError('safe', 'BILLING_PAYMENT_PROVIDER_UNAVAILABLE', 503)), 'billing')
  assert.equal(siteAgentFailure(new ApiClientError('safe', 'SITE_AGENT_SCOPE_REQUIRED', 403)), 'access')
  assert.equal(siteAgentFailure(new TypeError('network')), 'connection')
})
