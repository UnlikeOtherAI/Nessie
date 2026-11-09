import { createPrivateKey, sign } from 'node:crypto'
import { T3ExecutionShutdownAdmissionSchema, T3ExecutionSignedAdmissionSchema,
  executionShutdownAdmissionBytes } from '@nessie/schemas/t3-session'
import { captureT3NativeShutdownAdmission } from '../authorization/native-execution-shutdown.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { requireT3 } from './validation.js'

export function signT3NativeShutdownAdmission(issuer: T3NativeExecutionSigner,
  admission: Parameters<typeof captureT3NativeShutdownAdmission>[0]) {
  const payload = captureT3NativeShutdownAdmission(admission)
  const value = T3ExecutionShutdownAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  requireT3(value.issuedAtMs <= now && value.expiresAtMs > now
    && value.expiresAtMs <= value.observation.selectionAtMs + 5000, 'T3_SHUTDOWN_EXPIRED')
  const key = createPrivateKey(issuer.privateKeyPem)
  requireT3(key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048,
    'T3_EXECUTION_SIGNER_INVALID')
  const signature = sign('RSA-SHA256', executionShutdownAdmissionBytes(payload), key).toString('base64url')
  requireT3(value.expiresAtMs > Date.now(), 'T3_SHUTDOWN_EXPIRED')
  return T3ExecutionSignedAdmissionSchema.parse({ payload, keyId: issuer.kid, signature })
}
