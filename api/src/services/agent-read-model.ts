import type { PrismaClient } from '@prisma/client'
import {
  parseAgentId,
  parseRunId,
  parseTaskId,
  type AgentActivityResponse,
  type AgentChild,
  type AgentRunFailureRecord,
  type AgentStatusResponse,
  type ToolCallEntry,
} from '@nessie/schemas'

import {
  buildAccessibleChannelWhere,
  buildDisclosureReadableThreadWhere,
  isSystemManagedAgent,
  resolveReadableMailboxIds,
} from '@nessie/team-admin'

import {
  canReadAgentMessage,
  type DisclosureAgentVisibilityScope,
  filterReadableAgentRuns,
} from './agent-read-disclosure.js'
import {
  buildAccessibleRunWhere,
  toTimestamp,
} from './agent-read-primitives.js'
import { ACTIVE_RUN_STATUSES } from './run-access.js'
import { filterReadableRunDerivedIds } from './run-derived-read.js'
import { loadToolCallAttachments } from './tool-call-attachments.js'

type ToolCallRow = {
  durationMs: number | null
  endedAt: Date | null
  id: string
  inputSummary: string
  outputPreview: string | null
  runId: string
  startedAt: Date
  success: boolean | null
  toolName: string
}

/**
 * Lists of tool calls as a person reads them, each call with the images it
 * returned (`tool-call-attachments.ts`): refs only, and only those the viewer
 * may open. The lists share one lookup, since they overlap.
 */
const mapToolCalls = async (
  prisma: PrismaClient,
  lists: ReadonlyArray<readonly ToolCallRow[]>,
  visibility: DisclosureAgentVisibilityScope | undefined,
): Promise<ToolCallEntry[][]> => {
  const attachments = await loadToolCallAttachments(prisma, lists.flat(), visibility)
  return lists.map((toolCalls) =>
    toolCalls.map((toolCall) => mapToolCall(toolCall, attachments.get(toolCall.id) ?? [])))
}

const mapToolCall = (
  toolCall: ToolCallRow,
  attachments: ToolCallEntry['attachments'],
): ToolCallEntry => ({
  id: toolCall.id,
  toolName: toolCall.toolName,
  runId: parseRunId(toolCall.runId),
  startedAt: toolCall.startedAt.toISOString(),
  endedAt: toTimestamp(toolCall.endedAt),
  durationMs: toolCall.durationMs ?? undefined,
  success: toolCall.success ?? undefined,
  inputSummary: toolCall.inputSummary,
  outputPreview: toolCall.outputPreview?.slice(0, 200) ?? undefined,
  attachments,
})

export const loadAgentStatus = async (
  prisma: PrismaClient,
  agentId: string,
  options?: { includeSystemManaged?: boolean; visibility?: DisclosureAgentVisibilityScope },
): Promise<AgentStatusResponse | null> => {
  const readableMailboxIds = options?.visibility
    ? await resolveReadableMailboxIds(prisma, {
        ...options.visibility,
        includeAllOrgChannels: false,
        isOrganizationAdmin: options.visibility.includeAllOrgChannels,
      })
    : undefined
  const visibilityWithMailboxes = options?.visibility
    ? { ...options.visibility, readableMailboxIds }
    : undefined
  const runVisibilityWhere = buildAccessibleRunWhere(visibilityWithMailboxes)
  const taskVisibilityWhere = visibilityWithMailboxes
    ? { run: runVisibilityWhere }
    : {}
  const messageVisibilityWhere = visibilityWithMailboxes
    ? { thread: buildDisclosureReadableThreadWhere(visibilityWithMailboxes) }
    : {}

  const agent = await prisma.agent.findFirst({
    where: {
      id: agentId,
      ...(options?.visibility
        ? { organizationId: options.visibility.organizationId }
        : {}),
    },
    include: {
      childAgents: {
        where: options?.visibility
          ? { organizationId: options.visibility.organizationId }
          : {},
        include: {
          tasks: {
            where: taskVisibilityWhere,
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      },
      messages: {
        include: {
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          thread: { select: { channelId: true } },
        },
        where: messageVisibilityWhere,
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      runs: {
        include: {
          toolCalls: {
            orderBy: { startedAt: 'desc' },
            take: 1,
            where: { parentToolCallId: null },
          },
        },
        where: {
          ...runVisibilityWhere,
          // Every live status, the two suspensions included: a run parked on
          // a person's approval or answer is still the agent's current run,
          // and the agent header offers its Stop from this read.
          status: {
            in: ACTIVE_RUN_STATUSES,
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  })

  if (!agent) return null
  if (!options?.includeSystemManaged && isSystemManagedAgent(agent)) return null

  const childTaskRunIds = options?.visibility
    ? [...new Set(agent.childAgents.flatMap((child) => child.tasks[0]?.runId ? [child.tasks[0].runId] : []))]
    : []
  const [readableRuns, messageChecks, allowedChildRunIds] = await Promise.all([
    filterReadableAgentRuns(prisma, agent.runs, options?.visibility),
    Promise.all(agent.messages.map(async (message) => ({
      message,
      readable: await canReadAgentMessage(prisma, message, options?.visibility),
    }))),
    options?.visibility && childTaskRunIds.length > 0
      ? filterReadableRunDerivedIds(prisma, {
          organizationId: options.visibility.organizationId,
          sourceActor: options.visibility.sourceActor,
          runIds: childTaskRunIds,
          uoaIdentity: options.visibility.uoaIdentity,
          userId: options.visibility.userId,
        })
      : Promise.resolve(new Set<string>()),
  ])
  const latestRun = readableRuns[0]
  const latestToolCall = latestRun?.toolCalls[0]
  const readableMessages = messageChecks.filter(({ readable }) => readable).map(({ message }) => message)
  const readableActiveSubAgents = agent.childAgents.map((childAgent) => {
    const childTask = childAgent.tasks[0]
    if (!childTask || !options?.visibility) return null
    if (childTask.runId && !allowedChildRunIds.has(childTask.runId)) return null
    return { childAgent, childTask }
  })
  const latestMessage = readableMessages[0]
  const isActiveRun =
    latestRun !== undefined
    && latestRun.status !== 'completed'
    && latestRun.status !== 'failed'
    && latestRun.status !== 'cancelled'
  // A suspended run is waiting on a person, not using a tool — the same as the
  // live `agent.status` event a suspension publishes, which names no tool.
  const isToolActive = isActiveRun && (latestRun.status === 'pending' || latestRun.status === 'running')
  const lastActivityAt =
    latestToolCall?.startedAt
    ?? latestMessage?.createdAt
    ?? latestRun?.createdAt
    ?? agent.updatedAt

  return {
    agentId: parseAgentId(agent.id),
    status: agent.status,
    since: agent.updatedAt.toISOString(),
    currentRunId: isActiveRun ? parseRunId(latestRun.id) : undefined,
    currentToolName:
      isToolActive && latestToolCall?.endedAt === null
        ? latestToolCall.toolName
        : undefined,
    currentToolStartedAt:
      isToolActive && latestToolCall?.endedAt === null
        ? toTimestamp(latestToolCall.startedAt)
        : undefined,
    activeSubAgents: readableActiveSubAgents
      .map((entry) => {
        if (!entry) return null
        const { childAgent, childTask } = entry
        return {
          agentId: parseAgentId(childAgent.id),
          status: childAgent.status,
          taskId: parseTaskId(childTask.id),
        }
      })
      .filter((value): value is NonNullable<typeof value> => value !== null),
    lastActivityAt: lastActivityAt.toISOString(),
  }
}

export const loadAgentActivity = async (
  prisma: PrismaClient,
  agentId: string,
  options?: { includeSystemManaged?: boolean; visibility?: DisclosureAgentVisibilityScope },
): Promise<AgentActivityResponse | null> => {
  const readableMailboxIds = options?.visibility
    ? await resolveReadableMailboxIds(prisma, {
        ...options.visibility,
        includeAllOrgChannels: false,
        isOrganizationAdmin: options.visibility.includeAllOrgChannels,
      })
    : undefined
  const visibilityWithMailboxes = options?.visibility
    ? { ...options.visibility, readableMailboxIds }
    : undefined
  const runVisibilityWhere = buildAccessibleRunWhere(visibilityWithMailboxes)
  const taskVisibilityWhere = visibilityWithMailboxes
    ? { run: runVisibilityWhere }
    : {}

  const agent = await prisma.agent.findFirst({
    where: {
      id: agentId,
      ...(options?.visibility
        ? { organizationId: options.visibility.organizationId }
        : {}),
    },
    include: {
      childAgents: {
        where: options?.visibility
          ? { organizationId: options.visibility.organizationId }
          : {},
        include: {
          tasks: {
            where: taskVisibilityWhere,
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        take: 20,
      },
      runs: {
        include: {
          toolCalls: {
            orderBy: { startedAt: 'desc' },
            take: 20,
            where: { parentToolCallId: null },
          },
        },
        where: runVisibilityWhere,
        orderBy: { createdAt: 'desc' },
        take: 10,
      },
    },
  })

  if (!agent) return null
  if (!options?.includeSystemManaged && isSystemManagedAgent(agent)) return null

  const childTaskRunIds = options?.visibility
    ? [...new Set(agent.childAgents.flatMap((child) => child.tasks[0]?.runId ? [child.tasks[0].runId] : []))]
    : []
  const [readableRuns, allowedChildRunIds] = await Promise.all([
    filterReadableAgentRuns(prisma, agent.runs, options?.visibility),
    options?.visibility && childTaskRunIds.length > 0
      ? filterReadableRunDerivedIds(prisma, {
          organizationId: options.visibility.organizationId,
          sourceActor: options.visibility.sourceActor,
          runIds: childTaskRunIds,
          uoaIdentity: options.visibility.uoaIdentity,
          userId: options.visibility.userId,
        })
      : Promise.resolve(new Set<string>()),
  ])
  const currentRun = readableRuns.find(
    (run) => run.status === 'running' || run.status === 'pending',
  )
  const readableChildTasks = agent.childAgents.map((childAgent) => {
    const childTask = childAgent.tasks[0]
    if (!childTask || !options?.visibility) return null
    if (childTask.runId && !allowedChildRunIds.has(childTask.runId)) return null
    return { childAgent, childTask }
  })
  const recentToolCalls = readableRuns
    .flatMap((run) => run.toolCalls)
    .sort(
      (left, right) =>
        right.startedAt.getTime() - left.startedAt.getTime(),
    )
    .slice(0, 20)
  const [currentToolCalls, recentEntries] = await mapToolCalls(
    prisma,
    [currentRun?.toolCalls ?? [], recentToolCalls],
    options?.visibility,
  )

  return {
    agentId: parseAgentId(agent.id),
    status: agent.status,
    currentRun: currentRun
      ? {
          runId: parseRunId(currentRun.id),
          status: currentRun.status,
          startedAt: (
            currentRun.startedAt ?? currentRun.createdAt
          ).toISOString(),
          toolCalls: currentToolCalls ?? [],
        }
      : undefined,
    recentToolCalls: recentEntries ?? [],
    subAgents: readableChildTasks
      .map((entry) => {
        if (!entry) return null
        const { childAgent, childTask } = entry
        return {
          agentId: parseAgentId(childAgent.id),
          name: childAgent.name,
          status: childAgent.status,
          taskId: parseTaskId(childTask.id),
          purpose: childTask.purpose ?? undefined,
        }
      })
      .filter((value): value is NonNullable<typeof value> => value !== null),
  }
}

/**
 * Recent unattended run failures for an agent.
 *
 * Only runs with a `triggerDeliveryId` are included — these are scheduled or
 * event-triggered runs that failed without a person watching. The failure
 * message comes from the latest `run.failed` task event on the run's task.
 */
export const loadAgentRunFailures = async (
  prisma: PrismaClient,
  agentId: string,
  options?: {
    limit?: number
    visibility?: DisclosureAgentVisibilityScope
  },
): Promise<AgentRunFailureRecord[]> => {
  const readableMailboxIds = options?.visibility
    ? await resolveReadableMailboxIds(prisma, {
        ...options.visibility,
        includeAllOrgChannels: false,
        isOrganizationAdmin: options.visibility.includeAllOrgChannels,
      })
    : undefined
  const runVisibilityWhere = buildAccessibleRunWhere(
    options?.visibility ? { ...options.visibility, readableMailboxIds } : undefined,
  )
  const runs = await prisma.run.findMany({
    orderBy: { finishedAt: 'desc' },
    select: { finishedAt: true, id: true },
    take: options?.limit ?? 20,
    where: {
      agentId,
      status: 'failed',
      triggerDeliveryId: { not: null },
      ...runVisibilityWhere,
    },
  })
  if (runs.length === 0) return []

  const events = await prisma.taskEvent.findMany({
    orderBy: { createdAt: 'desc' },
    where: {
      eventType: 'run.failed',
      task: { runId: { in: runs.map((run) => run.id) } },
    },
    include: { task: { select: { runId: true } } },
  })

  const eventByRunId = new Map<string, typeof events[0]>()
  for (const event of events) {
    const runId = event.task.runId
    if (runId === null) continue
    if (!eventByRunId.has(runId)) eventByRunId.set(runId, event)
  }

  return runs
    .map((run) => {
      const event = eventByRunId.get(run.id)
      if (!event) return null
      const payload =
        typeof event.payload === 'object' && event.payload !== null
          ? (event.payload as Record<string, unknown>)
          : {}
      return {
        failedAt: event.createdAt.toISOString(),
        message:
          typeof payload.message === 'string'
            ? payload.message
            : 'Run failed',
        runId: parseRunId(run.id),
      }
    })
    .filter((record): record is NonNullable<typeof record> => record !== null)
}

export {
  AGENT_MESSAGE_HISTORY_CANDIDATE_LIMIT,
  loadAgentMessages,
} from './agent-message-history.js'

/**
 * The children of an agent, scoped to what the viewer may actually see.
 *
 * The route gates only on the *parent* being accessible, so before this took a
 * visibility scope it returned every child in the organization — name, status
 * and purpose — to anyone who could reach the parent. Reaching a parent through
 * stewardship therefore would have re-opened exactly the subtask-child
 * enumeration that `buildVisibleAgentWhere`'s stewardship arm excludes with
 * `parentAgentId: null` exists to
 * prevent. Having decided that inherited ownership is not sufficient for child
 * visibility in the list, it cannot be sufficient here either.
 *
 * A child is listed when the viewer can see it working in a channel they can
 * reach, or when they steward the child itself. Owner callers
 * (`includeAllOrgChannels`) still see everything, as they do everywhere else.
 */
export const loadAgentChildren = async (
  prisma: PrismaClient,
  agentId: string,
  visibility: DisclosureAgentVisibilityScope,
  options?: { includeSystemManaged?: boolean },
): Promise<AgentChild[]> => {
  const organizationId = visibility.organizationId
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, organizationId },
    select: {
      agentKind: true,
      systemManaged: true,
    },
  })

  if (!agent) return []
  if (!options?.includeSystemManaged && isSystemManagedAgent(agent)) return []

  const agents = await prisma.agent.findMany({
    where: {
      organizationId,
      parentAgentId: agentId,
      ...(visibility.includeAllOrgChannels
        ? {}
        : {
            OR: [
              { bindings: { some: { channel: buildAccessibleChannelWhere(visibility) } } },
              { ownerUserId: visibility.userId, ...(visibility.uoaMembershipVerified ? {} : {
                ownerPrincipal: { uoaSub: null, organizationMembers: { some: {
                  organizationId, deactivatedAt: null, role: { not: null },
                } } },
              }) },
            ],
          }),
    },
    orderBy: { createdAt: 'asc' },
  })

  return agents.map((child) => ({
    agentId: parseAgentId(child.id),
    name: child.name,
    status: child.status,
    purpose: child.role ?? undefined,
    parentAgentId: parseAgentId(agentId),
    createdAt: child.createdAt.toISOString(),
  }))
}

export const loadRunToolCalls = async (
  prisma: PrismaClient,
  agentId: string,
  runId: string,
  options?: { includeSystemManaged?: boolean; visibility?: DisclosureAgentVisibilityScope },
): Promise<ToolCallEntry[]> => {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: {
      agentKind: true,
      systemManaged: true,
    },
  })

  if (!agent) return []
  if (!options?.includeSystemManaged && isSystemManagedAgent(agent)) return []

  if (!(await filterReadableAgentRuns(prisma, [{ id: runId }], options?.visibility)).length) {
    return []
  }

  const toolCalls = await prisma.toolCall.findMany({
    where: {
      agentId,
      // A step of another call (a coding wait's later reads) is shown as that call.
      parentToolCallId: null,
      runId,
      ...(options?.visibility
        ? { run: buildAccessibleRunWhere(options.visibility) }
        : {}),
    },
    orderBy: { startedAt: 'asc' },
  })

  const [entries] = await mapToolCalls(prisma, [toolCalls], options?.visibility)
  return entries ?? []
}
