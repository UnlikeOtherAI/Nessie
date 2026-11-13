import { createHash, createPublicKey, verify } from 'node:crypto'
import { canonicalExecutorJson } from '@nessie/schemas'
import { T3ExecutionReceiptSchema, t3ExecutionSigningBytes } from '@nessie/schemas/t3-session'
import { T3EnvironmentError } from './errors.js'

export const executionRefused = (): never => { throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED') }
export const executionDigest = (value: unknown): string => executionBytesDigest(canonicalExecutorJson(value))
export const executionBytesDigest = (value: string): string =>
  `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`

export const executionIssuerKeyId = (publicKey: string): string => {
  try {
    const bytes = Buffer.from(publicKey, 'base64')
    if (bytes.length !== 44 || bytes.toString('base64') !== publicKey) return executionRefused()
    const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' })
    if (key.asymmetricKeyType !== 'ed25519') return executionRefused()
    return createHash('sha256').update(bytes).digest('hex')
  } catch { return executionRefused() }
}

/** Trust comes from the immutable enrolled key, never a key embedded in a receipt.
 * Payload remains its exact signed string until cryptographic verification succeeds.
 */
export const verifyExecutionReceipt = (publicKey: string, keyId: string, domain: string, raw: unknown) => {
  const receipt = T3ExecutionReceiptSchema.parse(raw)
  if (receipt.domain !== domain || receipt.keyId !== keyId || executionIssuerKeyId(publicKey) !== keyId
    || Buffer.byteLength(receipt.payload, 'utf8') > 32768) return executionRefused()
  const signature = Buffer.from(receipt.signature, 'base64url')
  if (signature.length !== 64 || signature.toString('base64url') !== receipt.signature
    || !verify(null, Buffer.from(t3ExecutionSigningBytes(receipt.domain, receipt.payload), 'utf8'),
      createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' }), signature)) {
    return executionRefused()
  }
  return receipt
}
