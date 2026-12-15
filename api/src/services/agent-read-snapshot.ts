import type { Prisma, PrismaClient } from '@prisma/client'
import { parseAgentId, parseRunId, type WsScope, type WsSnapshot } from '@nessie/schemas'
import {
  buildAccessibleChannelWhere,
  isSystemManagedAgent,
  resolveReadableMailboxIds,
} from '@nessie/team-admin'

import { filterReadableAgentRuns, type DisclosureAgentVisibilityScope } from './agent-read-disclosure.js'
import {
  buildAccessibleRunWhere,
  toTimestamp,
} from './agent-read-primitives.js'
import { ACTIVE_RUN_STATUSES } from './run-access.js'

export const buildSnapshotForScopes = async (
  prisma: PrismaClient,
  scopes: WsScope[],
  options?: { visibility?: DisclosureAgentVisibilityScope },
): Promise<WsSnapshot> => {
  if (scopes.length === 0) return { agents: [] }

  const readableMailboxIds = options?.visibility
    ? await resolveReadableMailboxIds(prisma, options.visibility)
    : undefined
  const visibilityWithMailboxes = options?.visibility
    ? { ...options.visibility, readableMailboxIds }
    : undefined

  const agentIds = new Set<string>()
  const bindingOr: Prisma.AgentBindingWhereInput[] = []
  for (const scope of scopes) {
    if (scope.kind === 'agent') {
      agentIds.add(scope.agentId)
      continue
    }
    if (scope.kind === 'channel') {
      bindingOr.push({
        channelId: scope.channelId,
        ...(visibilityWithMailboxes
          ? { channel: buildAccessibleChannelWhere(visibilityWithMailboxes) }
          : {}),
      })
      continue
    }
    if (scope.kind === 'user' || scope.kind === 'dashboard' || scope.kind === 'executor_inventory') continue
    bindingOr.push({
      channel: visibilityWithMailboxes
        ? buildAccessibleChannelWhere(visibilityWithMailboxes)
        : { organizationId: scope.organizationId },
    })
  }

  if (bindingOr.length > 0) {
    const bindings = await prisma.agentBinding.findMany({
      where: { OR: bindingOr },
      select: { agentId: true },
    })
    bindings.forEach((binding) => agentIds.add(binding.agentId))
  }
  if (agentIds.size === 0) return { agents: [] }

  const runVisibilityWhere = buildAccessibleRunWhere(visibilityWithMailboxes)
  const agents = await prisma.agent.findMany({
    where: {
      id: { in: Array.from(agentIds) },
      ...(options?.visibility ? { organizationId: options.visibility.organizationId } : {}),
    },
    select: {
      id: true,
      status: true,
      updatedAt: true,
      agentKind: true,
      systemManaged: true,
      runs: {
        select: {
          id: true,
          status: true,
          toolCalls: {
            orderBy: { startedAt: 'desc' },
            take: 1,
            where: { parentToolCallId: null },
            select: {
              toolName: true,
              startedAt: true,
              endedAt: true,
            },
          },
        },
        // Every live status, as the status read and the live `agent.status`
        // events report it: a suspended run is still the agent's current run.
        where: { ...runVisibilityWhere, status: { in: ACTIVE_RUN_STATUSES } },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  })

  const visibleAgents = agents.filter((agent) => !isSystemManagedAgent(agent))
  const allRuns = visibleAgents.flatMap((agent) => agent.runs)
  const readableRuns = allRuns.length > 0
    ? await filterReadableAgentRuns(prisma, allRuns, options?.visibility)
    : []
  const readableRunIds = new Set(readableRuns.map((run) => run.id))

  return {
    agents: visibleAgents.map((agent) => {
      const latestRun = agent.runs.find((run) => readableRunIds.has(run.id))
      const latestToolCall = latestRun?.toolCalls[0]
      const isActiveRun = latestRun !== undefined
        && latestRun.status !== 'completed'
        && latestRun.status !== 'failed'
        && latestRun.status !== 'cancelled'
      const isToolActive = isActiveRun && (latestRun.status === 'pending' || latestRun.status === 'running')
      return {
        agentId: parseAgentId(agent.id),
        status: agent.status,
        since: agent.updatedAt.toISOString(),
        currentRunId: isActiveRun ? parseRunId(latestRun.id) : undefined,
        currentToolName: isToolActive && latestToolCall?.endedAt === null
          ? latestToolCall.toolName
          : undefined,
        currentToolStartedAt: isToolActive && latestToolCall?.endedAt === null
          ? toTimestamp(latestToolCall.startedAt)
          : undefined,
      }
    }),
  }
}
