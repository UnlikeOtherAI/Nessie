import { keyedDigest, keyedDigestMatches, type EncryptionKeyRingInput } from '@nessie/runtime'
import { stableStringify } from '@nessie/db'

const PURPOSE = 'executor.t3.session-secret-save'
// PostgreSQL jsonb reorders object keys. Recovery must bind the same structural tuple.
const source = (target: unknown, value: string): string => stableStringify([target, value])
export const sessionSecretFingerprint = (encryption: EncryptionKeyRingInput, target: unknown, value: string): string =>
  keyedDigest(encryption, PURPOSE, source(target, value))
export const matchesSessionSecretFingerprint = (
  encryption: EncryptionKeyRingInput, target: unknown, value: string, fingerprint: string,
): boolean => keyedDigestMatches(encryption, PURPOSE, source(target, value), fingerprint)
