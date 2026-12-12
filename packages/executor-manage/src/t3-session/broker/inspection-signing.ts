import { createPrivateKey, sign } from 'node:crypto'
import { T3ExecutionInspectionSchema, T3ExecutionSignedAdmissionSchema,
  T3_EXECUTION_INSPECTION_DOMAIN, t3ExecutionSigningBytes } from '@nessie/schemas/t3-session'
import { captureT3NativeExecutionInspection, type T3NativeExecutionInspection }
  from '../authorization/native-execution-inspection.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { requireT3 } from './validation.js'

/** Different opaque producer and signing domain from every executing phase. */
export function signT3NativeExecutionInspection(issuer: T3NativeExecutionSigner,
  admission: T3NativeExecutionInspection) {
  const payload = captureT3NativeExecutionInspection(admission)
  const parsed = T3ExecutionInspectionSchema.parse(JSON.parse(payload))
  requireT3(parsed.issuedAtMs <= Date.now() && parsed.expiresAtMs > Date.now(), 'T3_EXECUTION_INSPECTION_EXPIRED')
  const key = createPrivateKey(issuer.privateKeyPem)
  requireT3(key.asymmetricKeyType === 'rsa'
    && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048, 'T3_EXECUTION_SIGNER_INVALID')
  return T3ExecutionSignedAdmissionSchema.parse({ payload, keyId: issuer.kid,
    signature: sign('RSA-SHA256', Buffer.from(t3ExecutionSigningBytes(T3_EXECUTION_INSPECTION_DOMAIN, payload), 'utf8'),
      key).toString('base64url') })
}
