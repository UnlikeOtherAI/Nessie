import type { Prisma } from '@prisma/client'
import { inspectLocalInferenceAttemptLifecycle } from '@nessie/runtime'

export const controlLocalInferenceAttempt = async (input: {
  attemptId: string
  dispatchFence: number
  hostId: string
  now?: Date
  stillAuthorized: () => Promise<boolean>
  tx: Prisma.TransactionClient
}): Promise<'active' | 'cancelled' | 'expired' | 'fenced'> => {
  if (!await input.stillAuthorized()) return 'fenced'
  const { attempt, state } = await inspectLocalInferenceAttemptLifecycle(input.tx, input)
  if (!attempt || attempt.dispatchFence !== input.dispatchFence) return 'fenced'
  if (state !== 'active') return state === 'completed' ? 'fenced' : state
  const now = input.now ?? new Date()
  const renewed = await input.tx.localInferenceAttempt.updateMany({
    where: {
      id: input.attemptId,
      dispatchFence: input.dispatchFence,
      state: { in: ['leased', 'accepted'] },
    },
    data: {
      acceptedAt: attempt.state === 'leased' ? now : undefined,
      leaseExpiresAt: new Date(now.getTime() + 60_000),
      state: 'accepted',
    },
  })
  return renewed.count === 1 ? 'active' : 'fenced'
}
