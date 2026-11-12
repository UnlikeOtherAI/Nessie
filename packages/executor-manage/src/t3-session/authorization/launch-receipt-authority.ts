import type { T3CredentialDb } from './credential-store.js'
import { captureT3OperationReference, consumeT3OperationInspectionSource,
  type T3OperationAdmission } from './operation-admission.js'
import { matchesT3ReceiptInitiatorReference } from './inspection-retry-policy.js'
import { executionRefused } from './native-execution-crypto.js'

/** Metadata-only reconciliation after the saved execution deadline. The broker
 * supplies the protected relay reference, verifies its original request SHA/HMAC,
 * command fingerprint, correlation and reader in this transaction, and releases
 * receipt metadata only. This function neither restores the saved admission nor
 * admits results, targets, effects, enqueue, signing, renewal or acknowledgement.
 * Prelock this fresh opaque admission before executor/source/relay locks as usual.
 */
export const consumeT3LaunchReceiptAuthority = async (
  tx: T3CredentialDb, current: T3OperationAdmission, savedAuthorityReference: unknown,
): Promise<void> => {
  await consumeT3OperationInspectionSource(tx, current)
  if (!matchesT3ReceiptInitiatorReference(captureT3OperationReference(current), current.actor,
    current.initiation, savedAuthorityReference)) return executionRefused()
}
