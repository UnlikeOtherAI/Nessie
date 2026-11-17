import type { AgentPageActivityFacts } from './agent-page-activity-facts.js'
import type { Agent, Run, ToolCall } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  parseAgentId,
  parseRunId,
  parseTaskId,
  type AgentActivityResponse,
  type AgentChild,
  type AgentStatusResponse,
  type ToolCallEntry,
} from '@nessie/schemas'

import {
  buildAccessibleChannelWhere,
  buildDisclosureReadableThreadWhere,
  isSystemManagedAgent,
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
import { canUserReadRunDerivedRecord } from './run-derived-read.js'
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
  options?: { includeSystemManaged?: boolean; visibility?: DisclosureAgentVisibilityScope;
    prepared?: { agent: Pick<Agent, 'id' | 'agentKind' | 'systemManaged' | 'status' | 'updatedAt'>;
      activity: AgentPageActivityFacts } },
): Promise<AgentStatusResponse | null> => {
  const runVisibilityWhere = buildAccessibleRunWhere(options?.visibility)
  const taskVisibilityWhere = options?.visibility
    ? { run: runVisibilityWhere }
    : {}
  const messageVisibilityWhere = options?.visibility
    ? { thread: buildDisclosureReadableThreadWhere(options.visibility) }
    : {}

  const agent = options?.prepared ? { ...options.prepared.agent,
    childAgents: options.prepared.activity.children } : await prisma.agent.findFirst({
    where: {
      id: agentId,
      ...(options?.visibility
        ? { organizationId: options.visibility.organizationId }
        : {}),
    },
    select: {
      id: true, agentKind: true, systemManaged: true, status: true, updatedAt: true,
      childAgents: {
        orderBy: { id: 'asc' },
        where: options?.visibility
          ? { organizationId: options.visibility.organizationId }
          : {},
        select: {
          id: true, status: true,

        },
      },
    },
  })

  if (!agent) return null
  if (!options?.includeSystemManaged && isSystemManagedAgent(agent)) return null

  // Top-level limits reach SQL. Nested relation limits can materialise the
  // agent's entire history before Prisma trims it to one row.
  const [message, run] = options?.prepared
    ? [options.prepared.activity.message, options.prepared.activity.run] : await Promise.all([
    prisma.message.findFirst({
      where: { agentId, ...messageVisibilityWhere },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, agentId: true, createdAt: true,
        basisScopes: { select: { scopeId: true, scopeType: true } },
        disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
        thread: { select: { channelId: true } },
      },
    }),
    prisma.run.findFirst({
      where: { agentId, ...runVisibilityWhere, status: { in: ACTIVE_RUN_STATUSES } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, status: true },
    }),
  ])
  const toolCall = options?.prepared ? options.prepared.activity.run?.toolCalls[0] ?? null
    : run ? await prisma.toolCall.findFirst({
    where: { runId: run.id, parentToolCallId: null }, orderBy: { startedAt: 'desc' },
    select: { endedAt: true, startedAt: true, toolName: true },
  }) : null
  const runs = run ? [{ ...run, toolCalls: toolCall ? [toolCall] : [] }] : []
  const messages = message ? [message] : []
  const readableRuns = await filterReadableAgentRuns(prisma, runs, options?.visibility,
    options?.prepared?.activity.run
      ? new Map([[options.prepared.activity.run.id, options.prepared.activity.run]]) : undefined)
  const readableMessages = (await Promise.all(messages.map(async (message) => ({
    message,
    readable: await canReadAgentMessage(prisma, message, options?.visibility),
  })))).filter(({ readable }) => readable).map(({ message }) => message)
  const readableActiveSubAgents = await Promise.all(agent.childAgents.map(async (childAgent) => {
    const preparedChild = options?.prepared?.activity.children.find(child => child.id === childAgent.id)
    const childTask = options?.prepared
      ? preparedChild?.task ?? null
      : await prisma.task.findFirst({
      where: { agentId: childAgent.id, ...taskVisibilityWhere }, orderBy: { createdAt: 'desc' },
      select: { id: true, runId: true },
    })
    const visibility = options?.visibility
    const childBasis = [...(preparedChild?.basisScopes ?? []),
      ...(preparedChild?.source?.triggerMessage?.basisScopes ?? [])]
    const viewer = preparedChild?.source && childBasis.length > 0 && visibility?.preparedViewer
      ? await visibility.preparedViewer(childBasis) : null
    if (!childTask || !visibility || !(await canUserReadRunDerivedRecord(prisma, {
      organizationId: visibility.organizationId, sourceActor: visibility.sourceActor,
      liveEntitlements: visibility.liveEntitlements,
      runId: childTask.runId,
      uoaIdentity: visibility.uoaIdentity,
      userId: visibility.userId,
      ...(options?.prepared && childTask.runId ? { readFacts: {
        organizationId: visibility.organizationId, userId: visibility.userId,
        teamId: visibility.teamId, uoaMembershipVerified: visibility.liveEntitlements?.kind === 'uoa',
        runId: childTask.runId, source: preparedChild?.source ?? null, basis: preparedChild?.basisScopes ?? [],
        ...(preparedChild?.source?.mailboxFacts && visibility.preparedMailboxAuthority ? {
          mailboxAuthority: await visibility.preparedMailboxAuthority(preparedChild.source.mailboxFacts),
        } : {}),
        ...(viewer && preparedChild?.source ? { disclosure: {
          organizationId: visibility.organizationId, userId: visibility.userId, owningTeamId: visibility.teamId,
          channelId: preparedChild.source.thread.channelId, viewer,
          grantAbsence: visibility.preparedGrantAbsence,
        } } : {}),
      } } : {}),
    }))) return null
    return { childAgent, childTask }
  }))
  return projectAgentRunningStatus({ agent, readableRuns, readableMessages, readableActiveSubAgents })
}

export type AgentStatusProjectionFacts = {
  agent: Pick<Agent, 'id' | 'status' | 'updatedAt'>
  readableRuns: Array<Pick<Run, 'id' | 'status' | 'createdAt'> & {
    toolCalls: Array<Pick<ToolCall, 'endedAt' | 'startedAt' | 'toolName'>> }>
  readableMessages: Array<{ createdAt: Date }>
  readableActiveSubAgents: Array<{ childAgent: Pick<Agent, 'id' | 'status'>; childTask: { id: string } } | null>
}

export const projectAgentRunningStatus = ({ agent, readableRuns, readableMessages,
  readableActiveSubAgents }: AgentStatusProjectionFacts): AgentStatusResponse => {
  const latestRun = readableRuns[0]
  const latestToolCall = latestRun?.toolCalls[0]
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
  const runVisibilityWhere = buildAccessibleRunWhere(options?.visibility)
  const taskVisibilityWhere = options?.visibility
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

  const readableRuns = await filterReadableAgentRuns(prisma, agent.runs, options?.visibility)
  const currentRun = readableRuns.find(
    (run) => run.status === 'running' || run.status === 'pending',
  )
  const readableChildTasks = await Promise.all(agent.childAgents.map(async (childAgent) => {
    const childTask = childAgent.tasks[0]
    if (!childTask || !options?.visibility || !(await canUserReadRunDerivedRecord(prisma, {
      organizationId: options.visibility.organizationId, sourceActor: options.visibility.sourceActor,
      liveEntitlements: options.visibility.liveEntitlements,
      runId: childTask.runId,
      uoaIdentity: options.visibility.uoaIdentity,
      userId: options.visibility.userId,
    }))) return null
    return { childAgent, childTask }
  }))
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

export { countAgentRunFailures, loadAgentRunFailures } from './agent-run-failures.js'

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
