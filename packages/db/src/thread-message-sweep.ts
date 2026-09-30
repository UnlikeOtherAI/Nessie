import { Prisma, type PrismaClient } from '@prisma/client'

import { currentAdmittedTeamScope, TeamScopeError } from './team-data-scope.js'
import { drainPendingThreadMessages } from './thread-serialization.js'

export const sweepPendingThreadMessages = async (
  prisma: PrismaClient,
  input: { limit?: number; pendingSeq?: bigint } = {},
): Promise<number> => {
  if (currentAdmittedTeamScope()?.authorityKind === 'sweep_claim' && input.pendingSeq === undefined) {
    throw new TeamScopeError('A pending-thread sweep requires its exact admitted sequence target.')
  }
  const pairs = await prisma.$queryRaw<{
    agentId: string
    principalUserId: string | null
    threadId: string
  }[]>(
    Prisma.sql`
      SELECT DISTINCT p.agent_id AS "agentId",
             p.principal_user_id AS "principalUserId",
             p.thread_id AS "threadId"
      FROM run_thread_pending_messages p
      WHERE ${input.pendingSeq === undefined ? Prisma.sql`TRUE` : Prisma.sql`p.seq = ${input.pendingSeq}`}
        AND NOT EXISTS (
        SELECT 1 FROM runs r
        WHERE r.agent_id = p.agent_id
          AND r.thread_id = p.thread_id
          AND r.principal_user_id IS NOT DISTINCT FROM p.principal_user_id
          AND r.status IN ('pending', 'running', 'waiting_approval', 'waiting_input')
      )
      LIMIT ${input.limit ?? 20}
    `,
  )

  let drained = 0
  for (const pair of pairs) {
    const runId = await drainPendingThreadMessages(prisma, {
      agentId: pair.agentId,
      ...(pair.principalUserId ? { principalUserId: pair.principalUserId } : {}),
      threadId: pair.threadId,
    })
    if (runId) {
      drained += 1
    }
  }
  return drained
}
