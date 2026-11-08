import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ExecutorRunSessionListResponse } from '@nessie/schemas'

import { canManageExecutor } from './executor-access.js'
import { getExecutorForUser } from './executor-records.js'

/**
 * The sessions open on one computer and their unfinished commands
 * (`ExecutorRunSessionListResponse`), for the people who manage it — the
 * computer page and the Dev section read this one list. Null when the reader
 * cannot see the computer; empty for one who can see but not manage it.
 */
export const listExecutorRunSessions = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  executorId: string,
): Promise<ExecutorRunSessionListResponse | null> => {
  const found = await getExecutorForUser(prisma, actorContext, executorId)
  if (!found) return null
  const canManage = canManageExecutor({
    id: found.executor.id,
    projectId: found.executor.scope.kind === 'project' ? found.executor.scope.projectId : null,
    scopeKind: found.executor.scope.kind,
  }, found.access)
  if (!canManage) return { sessions: [] }
  const sessions = await prisma.executorRunSession.findMany({
    where: { executorId: found.executor.id, closedAt: null },
    orderBy: { openedAt: 'asc' },
    take: 50,
    select: {
      id: true, openedAt: true,
      run: { select: { agent: { select: { id: true, name: true } } } },
      commands: {
        where: { state: { in: ['leased', 'accepted', 'started'] } },
        orderBy: { createdAt: 'asc' },
        take: 20,
        select: {
          id: true, state: true, daemonWaitingFor: true, createdAt: true,
          binding: { select: { operationKey: true } }, toolCall: { select: { inputSummary: true } },
        },
      },
    },
  })
  return {
    sessions: sessions.map((session) => ({
      id: session.id,
      agent: { id: session.run.agent.id, name: session.run.agent.name },
      openedAt: session.openedAt.toISOString(),
      commands: session.commands.map((command) => ({
        id: command.id,
        operationKey: command.binding.operationKey.slice(0, 64),
        progress: command.daemonWaitingFor === 'owner' ? 'waiting_for_owner' as const
          : command.daemonWaitingFor === 'start' || command.state !== 'started' ? 'waiting_to_start' as const
            : 'running' as const,
        summary: command.toolCall.inputSummary.slice(0, 200),
        createdAt: command.createdAt.toISOString(),
      })),
    })),
  }
}
