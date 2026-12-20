import assert from 'node:assert/strict'
import test from 'node:test'

import { validateHostIdentityInput } from '../src/components/features/site-agents/SiteAgentHostIdentityForm.js'

test('validateHostIdentityInput flags both required fields when both are empty', () => {
  assert.deepEqual(validateHostIdentityInput('', ''), {
    ok: false,
    tenantErrorKey: 'requiredField',
    keyErrorKey: 'requiredField',
  })
  assert.deepEqual(validateHostIdentityInput('   ', '   '), {
    ok: false,
    tenantErrorKey: 'requiredField',
    keyErrorKey: 'requiredField',
  })
})

test('validateHostIdentityInput reports missing tenant alongside invalid JWK JSON', () => {
  assert.deepEqual(validateHostIdentityInput('', '{not json'), {
    ok: false,
    tenantErrorKey: 'requiredField',
    keyErrorKey: 'hostKeyInvalid',
  })
})

test('validateHostIdentityInput accepts trimmed tenant reference and valid JWK object', () => {
  assert.deepEqual(
    validateHostIdentityInput('  tenant-ref-1  ', '{"kty":"RSA","n":"abc","e":"AQAB"}'),
    {
      ok: true,
      externalTenantRef: 'tenant-ref-1',
      publicKey: { kty: 'RSA', n: 'abc', e: 'AQAB' },
    },
  )
})
