import { createPrivateKey, sign } from 'node:crypto'
import { T3ExecutionSecretReadAdmissionSchema, T3ExecutionSignedAdmissionSchema,
  executionSecretReadAdmissionBytes } from '@nessie/schemas/t3-session'
import { captureT3NativeExecutionSecretReadAdmission }
  from '../authorization/native-execution-secret-reads.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { requireT3 } from './validation.js'

/** Capture accepts only the canonical consumer's seal. Its persisted payload
 * already carries the observation/current-parent deadline; never redate it.
 */
export function signT3NativeExecutionSecretReadAdmission(issuer: T3NativeExecutionSigner,
  admission: Parameters<typeof captureT3NativeExecutionSecretReadAdmission>[0]) {
  const payload = captureT3NativeExecutionSecretReadAdmission(admission)
  const parsed = T3ExecutionSecretReadAdmissionSchema.parse(JSON.parse(payload))
  const now = Date.now()
  requireT3(parsed.issuedAtMs <= now && parsed.expiresAtMs > now
    && parsed.expiresAtMs - parsed.issuedAtMs <= 5_000, 'T3_EXECUTION_SECRET_READ_EXPIRED')
  const key = createPrivateKey(issuer.privateKeyPem)
  requireT3(key.asymmetricKeyType === 'rsa'
    && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048, 'T3_EXECUTION_SIGNER_INVALID')
  const signature = sign('RSA-SHA256', executionSecretReadAdmissionBytes(payload), key).toString('base64url')
  requireT3(parsed.expiresAtMs > Date.now(), 'T3_EXECUTION_SECRET_READ_EXPIRED')
  return T3ExecutionSignedAdmissionSchema.parse({ payload, keyId: issuer.kid, signature })
}
