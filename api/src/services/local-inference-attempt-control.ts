import { authorizeBoardResearchAttemptDelivery, type PreparedBoardResearchAttempts } from './board-research-attempt-authority.js'
import type { Prisma } from '@prisma/client'
import { ExecutorInferenceSourceSchema } from '@nessie/schemas'
import { inspectLocalInferenceAttemptLifecycle } from '@nessie/runtime'

export const controlLocalInferenceAttempt = async (input: {
  attemptId: string
  authorizePersonalAttempt?: () => Promise<boolean>
  boardResearch?: PreparedBoardResearchAttempts
  requiresPersonalAuthority?: boolean
  dispatchFence: number
  hostId: string
  hostEpoch: number
  now?: Date
  stillAuthorized: () => Promise<boolean>
  tx: Prisma.TransactionClient
}): Promise<'active' | 'cancelled' | 'expired' | 'fenced'> => {
  if (!await input.stillAuthorized()) return 'fenced'
  if (!await authorizeBoardResearchAttemptDelivery(input.tx, { hostId: input.hostId,
    attemptId: input.attemptId, prepared: input.boardResearch })) return 'fenced'
  const route = await input.tx.localInferenceAttempt.findFirst({ where: { id: input.attemptId, hostId: input.hostId },
    select: { inferenceSource: true, personalAuthority: true } })
  if (!route) return 'fenced'
  const source = ExecutorInferenceSourceSchema.safeParse(route.inferenceSource ?? { kind: 'local_weights' })
  if (!source.success) return 'fenced'
  if ((input.requiresPersonalAuthority || source.data.kind === 'chatgpt' || route.personalAuthority != null)
    && !await input.authorizePersonalAttempt?.()) return 'fenced'
  const { attempt, state } = await inspectLocalInferenceAttemptLifecycle(input.tx, input)
  if (!attempt || attempt.dispatchFence !== input.dispatchFence || attempt.hostEpoch !== input.hostEpoch) return 'fenced'
  if (state !== 'active') return state === 'completed' ? 'fenced' : state
  if (!await input.stillAuthorized()) return 'fenced'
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
