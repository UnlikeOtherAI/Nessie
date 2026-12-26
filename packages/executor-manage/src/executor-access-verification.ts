import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { executorContinuationValuesMatch, hashExecutorContinuationValue } from './executor-continuation-security.js'
import { isPromotionRunInSelectedTeam } from './executor-workspace-reviews.js'

/** One prepared change a person proves themselves for, and which kind of change it is. */
export type ExecutorVerificationTarget = {
  confirmationToken: string
  continuationId: string
  kind: 'access_change' | 'workspace_promotion'
}

/** Each kind signs under its own name, so a proof for one kind can never confirm the other. */
const KINDS = {
  access_change: {
    digestDomain: 'nessie.executor-access.v1', notFound: EXECUTOR_ERROR_CODES.ACCESS_CHANGE_NOT_FOUND,
    notFoundMessage: 'Access change not found.', stale: EXECUTOR_ERROR_CODES.ACCESS_CHANGE_STALE,
    subject: 'access_change',
  },
  workspace_promotion: {
    digestDomain: 'nessie.executor-promotion.v1', notFound: EXECUTOR_ERROR_CODES.PROMOTION_NOT_FOUND,
    notFoundMessage: 'Workspace promotion not found.', stale: EXECUTOR_ERROR_CODES.PROMOTION_STALE,
    subject: 'invocation',
  },
} as const

/** Bind external fresh authentication to the exact immutable prepared change. */
export const executorVerificationBinding = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: ExecutorVerificationTarget,
): Promise<{ actionDigest: string; executorId: string }> => {
  const kind = KINDS[input.kind]
  const row = await prisma.executorContinuation.findFirst({ where: {
    id: input.continuationId, actorUserId: actor.actor.actorId, subject: kind.subject,
    executor: { organizationId: actor.tenant.organizationId },
  } })
  if (!row || !executorContinuationValuesMatch(
    hashExecutorContinuationValue(input.confirmationToken), row.confirmationTokenHash,
  ) || (input.kind === 'workspace_promotion'
    && !await isPromotionRunInSelectedTeam(prisma, actor, actor.actor.actorId, row.revisions))
  ) throw new ExecutorError(kind.notFound, kind.notFoundMessage)
  if (row.status !== 'pending' || row.expiresAt <= new Date() || !row.verificationChallengeId) {
    throw new ExecutorError(kind.stale, 'Reopen this change to verify it again.')
  }
  return {
    executorId: row.executorId,
    actionDigest: createHash('sha256').update(JSON.stringify([
      kind.digestDomain, row.id, row.actorUserId, row.executorId,
      row.verificationChallengeId, row.subjectDigest,
    ])).digest('hex'),
  }
}
