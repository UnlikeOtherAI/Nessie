import { createPrivateKey, sign } from 'node:crypto'
import { T3ExecutionFrameAdmissionSchema, T3ExecutionSignedAdmissionSchema,
  T3_EXECUTION_FRAME_DOMAIN, t3ExecutionSigningBytes } from '@nessie/schemas/t3-session'
import { captureT3NativeExecutionFrameAdmission } from '../authorization/native-execution-frames.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { requireT3 } from './validation.js'

/** Only the actual frame consumer's opaque result can reach the application
 * signer. The producer owns immutable receipt retry state and finite expiry.
 */
export function signT3NativeExecutionFrameAdmission(issuer: T3NativeExecutionSigner,
  admission: Parameters<typeof captureT3NativeExecutionFrameAdmission>[0]) {
  const payload = captureT3NativeExecutionFrameAdmission(admission)
  const parsed = T3ExecutionFrameAdmissionSchema.parse(JSON.parse(payload))
  const now = Date.now()
  requireT3(parsed.issuedAtMs <= now && parsed.expiresAtMs > now
    && parsed.expiresAtMs > parsed.issuedAtMs && parsed.expiresAtMs - parsed.issuedAtMs <= 5_000,
  'T3_EXECUTION_FRAME_EXPIRED')
  const key = createPrivateKey(issuer.privateKeyPem)
  requireT3(key.asymmetricKeyType === 'rsa'
    && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048, 'T3_EXECUTION_SIGNER_INVALID')
  return T3ExecutionSignedAdmissionSchema.parse({ payload, keyId: issuer.kid,
    signature: sign('RSA-SHA256', Buffer.from(t3ExecutionSigningBytes(T3_EXECUTION_FRAME_DOMAIN, payload), 'utf8'),
      key).toString('base64url') })
}
