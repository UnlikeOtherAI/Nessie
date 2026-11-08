import { T3EffectSelectionSchema, T3ExecutionAssociationPayloadSchema,
  T3ExecutionAdmissionSchema, T3_EXECUTION_ASSOCIATION_DOMAIN,
  type T3EffectSelection } from '@nessie/schemas/t3-session'
import type { T3CredentialDb } from './credential-store.js'
import type { T3OperationAdmission } from './operation-admission.js'
import { consumeT3NativeExecutionContext, lockT3NativeReservation } from './native-execution-context.js'
import { executionDigest, executionBytesDigest, executionRefused,
  verifyExecutionReceipt } from './native-execution-crypto.js'

/** Product association derives only from accepted independent service output.
 * Alias rows, caller provider IDs and retained source consent are insufficient.
 */
export const consumeVerifiedT3NativeAssociation = async (
  tx: T3CredentialDb, admission: T3OperationAdmission, rawSelection: T3EffectSelection,
) => {
  const context = await consumeT3NativeExecutionContext(tx, admission)
  const selection = T3EffectSelectionSchema.parse(rawSelection)
  const existing = await tx.executorT3ExecutionReservation.findUnique({ where: {
    executorId_environmentId_correlationId: { executorId: context.request.executorId,
      environmentId: context.request.environmentId, correlationId: context.request.correlationId },
  } })
  if (!existing) return executionRefused()
  const { row } = await lockT3NativeReservation(tx, context, existing.id)
  if (!row.associationReceipt || !row.associatePayload || !row.nativeId || !row.providerSessionId) {
    return executionRefused()
  }
  const receipt = verifyExecutionReceipt(context.issuer.publicKey, context.issuer.keyId,
    T3_EXECUTION_ASSOCIATION_DOMAIN, row.associationReceipt)
  const evidence = T3ExecutionAssociationPayloadSchema.parse(JSON.parse(receipt.payload))
  const phase = T3ExecutionAdmissionSchema.parse(JSON.parse(row.associatePayload)), binding = context.binding
  if (phase.phase !== 'associate' || phase.processPurpose !== 'provider' || evidence.processPurpose !== 'provider'
    || evidence.admissionDigest !== executionBytesDigest(row.associatePayload)
    || evidence.nonce !== phase.nonce || evidence.launchDigest !== phase.launchDigest
    || evidence.providerSessionId !== row.providerSessionId || evidence.nativeId !== row.nativeId
    || executionDigest(evidence.binding) !== executionDigest(binding)
    || executionDigest(evidence.custody) !== executionDigest(context.graph.custody)
    || selection.executorId !== binding.executorId || selection.environmentId !== binding.environmentId
    || selection.threadId !== binding.threadId || selection.providerSessionId !== evidence.providerSessionId
    || selection.connectionEpoch !== binding.connectionEpoch
    || selection.runtimeGeneration !== binding.runtimeGeneration
    || selection.correlationId !== binding.correlationId || selection.commandId !== binding.commandId
    || selection.requestDigest !== binding.relayHmac || selection.nativeAssociation.driver !== binding.driver
    || selection.nativeAssociation.nativeId !== evidence.nativeId
    || selection.nativeAssociation.continuationHomeKey !== binding.continuationHomeKey
    || selection.nativeAssociation.historyHomeKey !== binding.historyHomeKey) return executionRefused()
  return { selection, binding, provider: evidence.provider, providerImageDigest: evidence.providerImageDigest,
    custody: evidence.custody, associationDigest: executionBytesDigest(receipt.payload),
    credentialBindingId: binding.credentialBindingId,
    expiresAt: new Date(Math.min(row.expiresAt.getTime(), context.expiresAt.getTime())).toISOString() }
}
