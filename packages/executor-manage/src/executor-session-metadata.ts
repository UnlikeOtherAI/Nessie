import type { Prisma, PrismaClient } from '@prisma/client'
import { ExecutorLocalMcpReportSchema, type AuthorizedActionContext, type ExecutorLocalMcpReport } from '@nessie/schemas'

import { sessionAccessWhere } from './executor-session-access.js'
import { localMcpFor } from './executor-view-projections.js'

/**
 * Computer management grants no coding-session metadata authority. Admit the
 * whole snapshot through the canonical session boundary, once per response,
 * after other asynchronous hydration. Unknown legacy entries fail closed;
 * this read never removes retained index rows or invents grants from a report.
 */
export const readExecutorSessionMetadata = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  executorId: string,
  stored: unknown,
  observedAt: Date | null,
): Promise<{ localMcp?: ExecutorLocalMcpReport; localMcpObservedAt?: string }> => {
  const report = ExecutorLocalMcpReportSchema.safeParse(stored)
  if (!report.success) return {}
  const sessionIds = [...new Set(report.data.flatMap(entry => (
    entry.codingSessions?.map(session => session.sessionId) ?? []
  )))]
  const admitted = sessionIds.length === 0 ? [] : await prisma.executorHostSession.findMany({
    where: { AND: [await sessionAccessWhere(prisma, actor), { executorId, sessionId: { in: sessionIds } }] },
    select: { sessionId: true, ownerKey: true },
  })
  return localMcpFor(report.data, observedAt, new Map(admitted.map(row => [row.sessionId, row.ownerKey])))
}
