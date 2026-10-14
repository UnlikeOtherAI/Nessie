import { recordPersonalInferenceResult } from './personal-inference-attempt-result.js'
import type { PersonalReceiptScope } from './executor-personal-receipt-auth.js'
import crypto from 'node:crypto'

import type { Prisma } from '@prisma/client'
import {
  inspectLocalInferenceAttemptLifecycle, notifyLocalInferenceAttempt, sealLocalInferenceAttempt,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'
import {
  LOCAL_INFERENCE_MAX_RESULT_BYTES, assertLocalInferenceSerializedSize, type LocalInferenceAttemptResultReceipt,
} from '@nessie/schemas'

export type LocalInferenceResultOutcome = 'accepted' | 'fenced' | 'remote' | 'too_large'

/** The digest an exact replay of a completed receipt must match. */
export const localInferenceResultDigest = (receipt: LocalInferenceAttemptResultReceipt): string => (
  crypto.createHash('sha256').update(JSON.stringify(receipt.result)).digest('hex')
)

/** Refusals that need no transaction: remote output and an oversized result. */
export const preflightLocalInferenceResult = (
  receipt: LocalInferenceAttemptResultReceipt,
): 'remote' | 'too_large' | null => {
  if (receipt.result.remoteHost !== null || receipt.result.remoteModel !== null) return 'remote'
  try {
    assertLocalInferenceSerializedSize(receipt.result, LOCAL_INFERENCE_MAX_RESULT_BYTES)
  } catch {
    return 'too_large'
  }
  return null
}

/**
 * The receipt is the only durable capture of a local generation: sealed onto
 * its attempt, and announced in the same transaction so the waiting worker
 * reads it at once. An exact replay of a completed receipt is accepted again;
 * a late or changed one is fenced.
 */
export const recordLocalInferenceResult = async (tx: Prisma.TransactionClient, input: {
  encryptionKeyRing: EncryptionKeyRingInput
  hostId: string
  receipt: LocalInferenceAttemptResultReceipt
  resourceId: string | null
  stillAuthorized: () => Promise<boolean>
  personalReceiptScope?: PersonalReceiptScope
}): Promise<boolean> => {
  const { receipt } = input
  const digest = localInferenceResultDigest(receipt)
  if (receipt.result.inferenceSource?.kind === 'chatgpt') {
    return input.personalReceiptScope ? recordPersonalInferenceResult(tx, { scope: input.personalReceiptScope,
      receipt, digest, encryptionKeyRing: input.encryptionKeyRing, stillAuthorized: input.stillAuthorized }) : false
  }
  if (input.personalReceiptScope) return false
  if (!await input.stillAuthorized()) return false
  const { state, attempt } = await inspectLocalInferenceAttemptLifecycle(tx, {
    attemptId: receipt.attemptId, hostId: input.hostId, dispatchFence: receipt.dispatchFence,
  })
  if (!attempt) return false
  if (state === 'completed') return attempt.resultDigest === digest
  if (state !== 'active') return false
  const announce = () => notifyLocalInferenceAttempt(tx, {
    attemptId: attempt.id, event: 'result', hostId: input.hostId, resourceId: input.resourceId,
  })
  const now = new Date()
  const expired = attempt.deadlineAt <= now
  if (expired || attempt.modelDigest !== receipt.result.modelDigest) {
    const refused = await tx.localInferenceAttempt.updateMany({
      where: { id: receipt.attemptId, state: { in: ['queued', 'leased', 'accepted'] } },
      data: {
        failureReason: expired ? 'deadline_exceeded' : 'model_digest_mismatch',
        state: expired ? 'expired' : 'failed', terminalAt: now,
      },
    })
    if (refused.count === 1) await announce()
    return false
  }
  const updated = await tx.localInferenceAttempt.updateMany({
    where: {
      id: receipt.attemptId, deadlineAt: { gt: now }, dispatchFence: attempt.dispatchFence,
      state: { in: ['leased', 'accepted'] },
    },
    data: {
      encryptedResult: Uint8Array.from(sealLocalInferenceAttempt(input.encryptionKeyRing, receipt.result)),
      resultDigest: digest, state: 'completed', terminalAt: now,
    },
  })
  if (updated.count !== 1) return false
  await announce()
  return true
}
