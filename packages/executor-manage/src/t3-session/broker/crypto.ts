import { createHmac } from 'node:crypto'
import { toEncryptionKeyRing, type EncryptionKeyRingInput } from '@nessie/runtime'
import { canonicalExecutorJson } from '../../executor-canonical-json.js'
import { requireT3 } from './validation.js'

export function t3FingerprintKey(input: EncryptionKeyRingInput, version?: string) {
  const ring = toEncryptionKeyRing(input)
  const keyVersion = version ?? ring.activeVersion
  const root = ring.keys[keyVersion]
  requireT3(root, 'T3_FINGERPRINT_KEY_UNAVAILABLE')
  return { version: keyVersion, key: createHmac('sha256', root).update('nessie.t3.broker.fingerprint.v1').digest() }
}

export function t3RelayDigest(input: EncryptionKeyRingInput, value: unknown, version?: string) {
  const key = t3FingerprintKey(input, version)
  return { version: key.version,
    digest: `hmac-sha256:${createHmac('sha256', key.key).update(canonicalExecutorJson(value)).digest('hex')}` }
}
