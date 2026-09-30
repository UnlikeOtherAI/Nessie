import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'

type TargetTransaction = Pick<Prisma.TransactionClient, '$queryRaw'>
const uuid = z.string().uuid()

const requireClaim = (): void => {
  const scope = requireAdmittedTeamScope()
  if (scope.authorityKind !== 'job_claim' && scope.authorityKind !== 'sweep_claim') {
    throw new TeamScopeError('The original exact target claim is required.')
  }
}

/** One fixed handoff inside the winning expiry transaction; SQL chooses the captured child source. */
export const enqueueWorkflowContinuationForAdmittedTarget = async (
  tx: TargetTransaction, input: { instanceId: string },
): Promise<boolean> => {
  requireClaim()
  const instanceId = uuid.parse(input.instanceId)
  const rows = await tx.$queryRaw<Array<{ permitted: boolean }>>`
    SELECT security.enqueue_workflow_continuation_for_admitted_target(${instanceId}::uuid) AS permitted`
  return rows.length === 1 && rows[0]!.permitted === true
}

/** Cancel delivery has an exact call/invite sink and obtains no human directory authority. */
export const assertAdmittedCallCancellationTarget = async (
  tx: TargetTransaction, input: { callId: string; userId: string; revision: number },
): Promise<boolean> => {
  requireClaim()
  const target = z.object({
    callId: uuid, userId: uuid, revision: z.number().int().nonnegative(),
  }).strict().parse(input)
  const rows = await tx.$queryRaw<Array<{ permitted: boolean }>>`
    SELECT security.assert_admitted_call_cancellation_target(${JSON.stringify(target)}::jsonb) AS permitted`
  return rows.length === 1 && rows[0]!.permitted === true
}
