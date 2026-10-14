import type { Prisma } from '@prisma/client'
import {
  ExecutorInferenceSourceSchema, sameExecutorInferenceSource, type LocalInferenceTermination,
} from '@nessie/schemas'
import type { PersonalReceiptScope } from './executor-personal-receipt-auth.js'

/** Only a purpose-authenticated closed never-accepted original scope can dispose transport intent. */
export const acknowledgeNeverAcceptedPersonalTermination = async (
  tx: Prisma.TransactionClient, scope: PersonalReceiptScope, termination: LocalInferenceTermination,
): Promise<boolean> => {
  if (scope.disposition !== 'never_accepted_closed' || !termination.confirmed
    || scope.attemptId !== termination.attemptId || !sameExecutorInferenceSource(
      scope.inferenceSource, termination.inferenceSource)) return false
  await tx.$queryRaw`SELECT id FROM local_inference_resources WHERE id = ${termination.resourceId}::uuid FOR UPDATE`
  const attempt = await tx.localInferenceAttempt.findFirst({ where: { id: scope.attemptId, hostId: scope.hostId,
    acceptedAt: null, failureReason: 'personal_not_accepted', state: { in: ['cancelled', 'expired', 'failed'] },
  } })
  const admission = await tx.inferenceResourceAdmission.findUnique({ where: { id: termination.admissionId } })
  const resource = await tx.localInferenceResource.findUnique({ where: { id: termination.resourceId } })
  const source = ExecutorInferenceSourceSchema.safeParse(resource?.inferenceSource)
  if (!attempt?.terminalAt || attempt.resourceAdmissionId !== termination.admissionId
    || attempt.runId !== scope.runId || !admission || admission.runId !== attempt.runId
    || admission.resourceId !== termination.resourceId || admission.fence !== termination.fence
    || !source.success || source.data.kind !== 'chatgpt'
    || !sameExecutorInferenceSource(source.data, scope.inferenceSource)) return false
  await tx.localInferenceAttempt.updateMany({ where: { id: attempt.id, personalTransportReleasedAt: null },
    data: { personalTransportReleasedAt: new Date() } })
  // Earlier intent may be acknowledged after reuse; it cannot clear a newer slot or assert provider termination.
  if (admission.attemptId !== attempt.id) return true
  const run = await tx.run.findUnique({ where: { id: attempt.runId }, select: { inferenceResourceAdmissionId: true } })
  await tx.inferenceResourceAdmission.update({ where: { id: admission.id }, data: {
    attemptId: null, confirmedAt: null,
    state: run?.inferenceResourceAdmissionId === admission.id ? 'reserved' : 'released',
  } })
  return true
}
