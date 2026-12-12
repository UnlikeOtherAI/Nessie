import { createPrivateKey, sign } from 'node:crypto'
import { T3ExecutionAdmissionSchema, T3ExecutionSignedAdmissionSchema,
  T3_EXECUTION_ADMISSION_DOMAIN, t3ExecutionSigningBytes } from '@nessie/schemas/t3-session'
import { captureT3NativeExecutionAdmission, type T3NativeExecutionAdmission }
  from '../authorization/native-execution-admission.js'
import { requireT3 } from './validation.js'

export type T3NativeExecutionSigner = { kid: string; privateKeyPem: string }

/** Only the canonical producer's sealed phase can reach the application JWKS
 * signer. Never sign a caller's phase DTO, digest or raw serialized payload.
 */
export function signT3NativeExecutionAdmission(issuer: T3NativeExecutionSigner,
  admission: T3NativeExecutionAdmission) {
  const payload = captureT3NativeExecutionAdmission(admission)
  const parsed = T3ExecutionAdmissionSchema.parse(JSON.parse(payload))
  const now = Date.now()
  requireT3(parsed.issuedAtMs <= now && parsed.expiresAtMs > now
    && parsed.expiresAtMs - parsed.issuedAtMs <= 5_000, 'T3_EXECUTION_PHASE_EXPIRED')
  const key = createPrivateKey(issuer.privateKeyPem)
  requireT3(key.asymmetricKeyType === 'rsa'
    && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048, 'T3_EXECUTION_SIGNER_INVALID')
  return T3ExecutionSignedAdmissionSchema.parse({ payload, keyId: issuer.kid,
    signature: sign('RSA-SHA256', Buffer.from(t3ExecutionSigningBytes(T3_EXECUTION_ADMISSION_DOMAIN, payload), 'utf8'),
      key).toString('base64url') })
}
