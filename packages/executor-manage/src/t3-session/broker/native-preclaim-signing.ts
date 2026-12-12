import { createPrivateKey, sign } from 'node:crypto'
import { T3ExecutionPreclaimAdmissionSchema, T3ExecutionSignedAdmissionSchema,
  executionPreclaimAdmissionBytes } from '@nessie/schemas/t3-session'
import { captureT3NativeExecutionPreclaimAdmission } from '../authorization/native-execution-preclaims.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { requireT3 } from './validation.js'
/** Exact persisted bytes from the canonical consumer seal; no nonce/time rewrite. */
export function signT3NativeExecutionPreclaimAdmission(issuer: T3NativeExecutionSigner,
  admission: Parameters<typeof captureT3NativeExecutionPreclaimAdmission>[0]) {
  const payload = captureT3NativeExecutionPreclaimAdmission(admission)
  const value = T3ExecutionPreclaimAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  requireT3(value.issuedAtMs <= now && value.expiresAtMs > now
    && value.expiresAtMs <= value.bound.observation.observedAtMs + 5000, 'T3_EXECUTION_PRECLAIM_EXPIRED')
  const key = createPrivateKey(issuer.privateKeyPem)
  requireT3(key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048,
    'T3_EXECUTION_SIGNER_INVALID')
  const signature = sign('RSA-SHA256', executionPreclaimAdmissionBytes(payload), key).toString('base64url')
  requireT3(value.expiresAtMs > Date.now(), 'T3_EXECUTION_PRECLAIM_EXPIRED')
  return T3ExecutionSignedAdmissionSchema.parse({ payload, keyId: issuer.kid, signature })
}
