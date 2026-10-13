import type { LocalInferenceAttempt, Prisma } from '@prisma/client'
import { ExecutorInferenceSourceSchema, PersonalInferenceAuthoritySchema, sameExecutorInferenceSource,
  type LocalInferenceResult } from '@nessie/schemas'
import { rootInferenceInvocationId, settleRootInferenceInTransaction } from './goal-budget.js'

/** Called only after original-attempt receipt authentication; this operation grants no spend authority. */
export const settlePersonalInferenceAttemptUsage = async (
  tx: Prisma.TransactionClient, attempt: LocalInferenceAttempt, result: LocalInferenceResult,
): Promise<void> => {
  const source = ExecutorInferenceSourceSchema.safeParse(attempt.inferenceSource)
  const authority = PersonalInferenceAuthoritySchema.safeParse(attempt.personalAuthority)
  if (!source.success || source.data.kind !== 'chatgpt' || !authority.success || !attempt.acceptedAt
    || authority.data.runId !== attempt.runId || authority.data.rootRunId !== attempt.rootReservationRunId
    || attempt.rootReservationInvocationId !== rootInferenceInvocationId(attempt.runId, attempt.invocationId)
    || result.modelDigest !== attempt.modelDigest
    || !sameExecutorInferenceSource(source.data, result.inferenceSource)) {
    throw new Error('The personal receipt does not match its original reservation.')
  }
  const known = result.usage.inputTokens !== null && result.usage.outputTokens !== null
    && result.generationMs !== undefined
  await settleRootInferenceInTransaction(tx, { rootRunId: attempt.rootReservationRunId!,
    invocationId: attempt.rootReservationInvocationId!, status: known ? 'confirmed' : 'unknown',
    ...(known ? { inputTokens: result.usage.inputTokens!, outputTokens: result.usage.outputTokens!,
      activeMs: result.generationMs! } : {}),
  })
}
