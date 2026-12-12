import crypto from 'node:crypto'

import { toEncryptionKeyRing, type EncryptionKeyRingInput } from './secret-crypto.js'

/**
 * A keyed digest of a value under the deployment's at-rest key ring, for
 * recognising the same value again without keeping it. A plain SHA-256 of a
 * short value is the value to anyone who can guess it; an HMAC under a key
 * derived from the ring is not, without that key.
 *
 * The key is derived per purpose and key version with its own label
 * (`nessie:keyed-digest:…`), so it never equals an encryption key of the same
 * purpose. The version travels in the digest (`<version>.<mac>`), so a digest
 * made before a rotation still matches while that key is retained.
 */
const PURPOSE = /^[a-z0-9][a-z0-9._-]{0,127}$/iu
const VERSION = /^[A-Za-z0-9_-]+$/u

const mac = (input: EncryptionKeyRingInput, purpose: string, version: string, value: string): string => {
  if (!PURPOSE.test(purpose)) throw new Error('[keyed-digest] purpose must be a stable identifier.')
  const root = toEncryptionKeyRing(input).keys[version]
  if (!root) throw new Error(`[keyed-digest] key '${version}' is unavailable.`)
  const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(root, 'utf8'), Buffer.alloc(0),
    Buffer.from(`nessie:keyed-digest:${purpose}:${version}`, 'utf8'), 32))
  return crypto.createHmac('sha256', key).update(value, 'utf8').digest('base64url')
}

export const keyedDigest = (input: EncryptionKeyRingInput, purpose: string, value: string): string => {
  const version = toEncryptionKeyRing(input).activeVersion
  return `${version}.${mac(input, purpose, version, value)}`
}

/** Whether `digest` is `keyedDigest` of `value`; false for a malformed digest or a retired key. */
export const keyedDigestMatches = (
  input: EncryptionKeyRingInput, purpose: string, value: string, digest: string,
): boolean => {
  const [version, given, ...rest] = digest.split('.')
  if (!version || !given || rest.length || !VERSION.test(version)
    || !toEncryptionKeyRing(input).keys[version]) return false
  const expected = Buffer.from(mac(input, purpose, version, value), 'utf8')
  const provided = Buffer.from(given, 'utf8')
  return expected.length === provided.length && crypto.timingSafeEqual(expected, provided)
}
