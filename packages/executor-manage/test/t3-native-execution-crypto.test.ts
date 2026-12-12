import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'
import { T3_EXECUTION_ISSUER_DOMAIN, T3_EXECUTION_RESERVATION_DOMAIN } from '@nessie/schemas/t3-session'
import { executionBytesDigest, executionDigest, executionIssuerKeyId,
  verifyExecutionReceipt } from '../src/t3-session/authorization/native-execution-crypto.js'

test('execution receipts verify exact bytes under the independently enrolled Ed25519 key and domain', () => {
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const keyId = executionIssuerKeyId(publicKey)
  const payload = '{"version":1, "literal":"\\n"}'
  const receipt = { domain: T3_EXECUTION_ISSUER_DOMAIN, keyId, payload,
    signature: sign(null, Buffer.from(`${T3_EXECUTION_ISSUER_DOMAIN}\n${payload}`), keys.privateKey)
      .toString('base64url') }
  assert.deepEqual(verifyExecutionReceipt(publicKey, keyId, receipt.domain, receipt), receipt)
  const denied = { code: 'T3_ENVIRONMENT_SCOPE_DENIED' }
  for (const changed of [
    { ...receipt, payload: JSON.stringify(JSON.parse(payload)) },
    { ...receipt, domain: T3_EXECUTION_RESERVATION_DOMAIN },
    { ...receipt, keyId: 'b'.repeat(64) },
    { ...receipt, signature: sign(null, Buffer.from(`${receipt.domain}\\n${payload}`), keys.privateKey)
      .toString('base64url') },
  ]) assert.throws(() => verifyExecutionReceipt(publicKey, keyId, receipt.domain, changed), denied)
  const other = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  assert.throws(() => verifyExecutionReceipt(other, executionIssuerKeyId(other), receipt.domain,
    { ...receipt, keyId: executionIssuerKeyId(other) }), denied)
  assert.throws(() => executionIssuerKeyId(publicKey + '\n'), denied)
})

test('admission digest uses exact UTF8 while protected-reference digest has canonical object order', () => {
  assert.notEqual(executionBytesDigest('{"a":1}'), executionBytesDigest('{ "a":1}'))
  assert.equal(executionDigest({ a: 1, b: 2 }), executionDigest({ b: 2, a: 1 }))
})
