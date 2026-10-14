import type { Prisma } from '@prisma/client'
import { PersonalInferenceReceiptStatusSchema } from '@nessie/schemas'
import type { PersonalReceiptScope } from './executor-personal-receipt-auth.js'

/** Read-only original ACK recovery. No encrypted bytes, settlement, current source admission or provider dispatch. */
export const readPersonalInferenceReceiptStatus = async (tx: Prisma.TransactionClient, input: {
  scope: PersonalReceiptScope; organizationId: string; stillAuthorized: () => Promise<boolean>;
}) => {
  if (!await input.stillAuthorized()) return null
  const scope = input.scope
  const original = await tx.localInferenceAttempt.findFirst({ where: {
    id: scope.attemptId, organizationId: input.organizationId, hostId: scope.hostId, hostEpoch: scope.hostEpoch,
    runId: scope.runId, runFence: scope.runFence, invocationId: scope.invocationId, dispatchFence: scope.dispatchFence,
    bindingId: scope.bindingId, modelDigest: scope.modelDigest, requestDigest: scope.requestDigest,
    rootReservationRunId: scope.rootReservationRunId, rootReservationInvocationId: scope.rootReservationInvocationId,
    inferenceSource: { equals: scope.inferenceSource }, personalDelegationSnapshot: { equals: scope.delegation },
  }, select: { resultDigest: true } })
  if (!original) return null
  const proof = PersonalInferenceReceiptStatusSchema.safeParse({ acknowledged: true,
    resultDigest: original.resultDigest })
  return proof.success ? proof.data : null
}
