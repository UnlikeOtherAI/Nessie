import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { acknowledgeUoaRevocationReadiness } from '../src/uoa-revocation-readiness.js'
import type { requestUoaOrganization } from '../src/uoa-org-request.js'

const settings = { sourceDomain: 'api.nessie.example', authBaseUrl: 'https://identity.example',
  configUrl: 'https://api.nessie.example/auth/config', clientSecret: 'synthetic-client-secret' }
const input = { keyId: 'rotation-2', challenge: 'a'.repeat(43) }
const secret = 'test-only-independent-delivery-secret-'.repeat(2)

test('ready acknowledgement binds the installed key, exact product domain and fixed receiver contract', async () => {
  const request: typeof requestUoaOrganization = async (actual, path, init) => {
    assert.equal(actual, settings)
    assert.equal(path, '/domain/revocation-consumers/ready')
    assert.deepEqual(init, { method: 'POST', includeConfigUrl: false, body: {
      key_id: input.keyId, challenge: input.challenge,
      proof: createHmac('sha256', secret).update(
        `uoa.revocation-ready.v1\n${settings.sourceDomain}\n${input.keyId}\n${input.challenge}`,
      ).digest('hex'), capabilities: { version: 1, feed: true, reconciliation: true,
        use_time_assurance: true, immutable_custody: true },
    } })
    assert.equal(JSON.stringify(init).includes(secret), false)
    return { ok: true, delivery_enabled: true, key_id: input.keyId }
  }
  await acknowledgeUoaRevocationReadiness(settings, input, new Map([[input.keyId, secret]]), { request })
})

test('a missing installed key refuses before making a request', async () => {
  let called = false
  await assert.rejects(acknowledgeUoaRevocationReadiness(settings, input, new Map(), {
    request: async () => { called = true; return null },
  }), /NOT_CONFIGURED/)
  assert.equal(called, false)
})

test('a mismatched or incomplete upstream acknowledgement is not success', async () => {
  for (const response of [{ ok: true, delivery_enabled: false, key_id: input.keyId },
    { ok: true, delivery_enabled: true, key_id: 'another-key' }, { ok: true }]) {
    await assert.rejects(acknowledgeUoaRevocationReadiness(settings, input,
      new Map([[input.keyId, secret]]), { request: async () => response }))
  }
})
