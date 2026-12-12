import { createPrivateKey, sign } from 'node:crypto'
import { T3ExecutionLegacyShellAdmissionSchema, T3ExecutionSignedAdmissionSchema,
  executionLegacyShellAdmissionBytes } from '@nessie/schemas/t3-session'
import { captureT3NativeLegacyShellAdmission } from '../authorization/native-execution-legacy-shells.js'
import type { T3NativeExecutionSigner } from './native-execution-signing.js'
import { requireT3 } from './validation.js'

export function signT3NativeLegacyShellAdmission(issuer: T3NativeExecutionSigner,
  admission: Parameters<typeof captureT3NativeLegacyShellAdmission>[0]) {
  const payload = captureT3NativeLegacyShellAdmission(admission)
  const value = T3ExecutionLegacyShellAdmissionSchema.parse(JSON.parse(payload)), now = Date.now()
  requireT3(value.issuedAtMs <= now && value.expiresAtMs > now
    && value.expiresAtMs <= value.observation.observedAtMs + 5000, 'T3_LEGACY_SHELL_EXPIRED')
  const key = createPrivateKey(issuer.privateKeyPem)
  requireT3(key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048,
    'T3_EXECUTION_SIGNER_INVALID')
  const signature = sign('RSA-SHA256', executionLegacyShellAdmissionBytes(payload), key).toString('base64url')
  requireT3(value.expiresAtMs > Date.now(), 'T3_LEGACY_SHELL_EXPIRED')
  return T3ExecutionSignedAdmissionSchema.parse({ payload, keyId: issuer.kid, signature })
}
