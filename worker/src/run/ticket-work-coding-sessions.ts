import type { PrismaClient } from '@prisma/client'
import {
  appendTicketWorkSession,
  executorCodingSessionOwnerKey,
  liveTicketWorkSessions,
  recordTicketWorkPullRequest,
  recordTicketWorkSessionObservation,
  reportedExecutorCodingSessions,
  ticketWorkSessionOriginsOf,
  type ObservedPullRequest,
} from '@nessie/executor-manage'
import type { ToolSchemaDescriptor } from '@nessie/runtime'
import {
  ExecutorCapabilityDescriptorSchema,
  ticketWorkCodingSessionContext,
  type ExecutorCodingAgentName,
  type ExecutorCodingSessionsFacts,
} from '@nessie/schemas'
import { ticketWorkThreadTitle } from '@nessie/team-admin'

import {
  CODING_AGENT_LABELS,
  CODING_SESSION_TOOL_NAMES,
  codingSessionDescriptors,
  TERMINAL_SESSION_TOOL_NAMES,
  type CodingSessionToolName,
} from './coding-session-tools.js'
import type { CodingWaitTiming } from './coding-session-wait.js'
import type { CodingSessionHooks, ExecutorCodingSessions } from './executor-coding-sessions.js'
import { writeTicketWorkCodingAudit } from './ticket-work-coding-audit.js'
import { withdrawSeenSessionWakes } from '../control/ticket-work-session-withdraw.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'

/**
 * Each bound computer supplies its reviewed coding agents and roots through
 * Computers. Sessions stay scoped to this ticket, computer and owner context,
 * including sessions created before the configuration migration.
 *
 * The wrapper resolves omitted session ids only within that scope, rejects a
 * second live session on the same computer, records starts and observations,
 * and derives review targets from the ticket's recorded pull request. Session
 * results wake the existing work thread; observations withdraw already-seen
 * wakes. Terminal sessions remain outside the ticket coding-session interface.
 */

export type TicketWorkCodingScope = {
  agentId: string
  allowedRootNames: readonly string[]
  codingAgents: readonly ExecutorCodingAgentName[]
  contextId: string
  executorId: string
  organizationId: string
  ownerKey: string
  actorUserId: string
  runId: string
  taskId: string
  title: string
  workId: string
}

/** A ticket-mode wait reads for about a minute, then hands back what it saw. */
export const TICKET_WORK_CODING_WAIT_TIMING: CodingWaitTiming = { timeoutMs: 90_000, windowMs: 60_000 }
export const TICKET_WORK_CODING_WAIT_TOOL_TIMEOUT_MS = 100_000

const TITLE_MAX = 120

/** One scope per bound computer; Computers supplies its reviewed capabilities. */
export const loadTicketWorkCodingScopes = async (
  prisma: Pick<PrismaClient, 'agentTicketWork' | 'executorBinding' | 'executorAvailabilityCandidate'>,
  input: { runId: string; workId: string },
): Promise<TicketWorkCodingScope[]> => {
  const bindings = await prisma.executorBinding.findMany({
    where: { operationKey: 'mcp.call', runId: input.runId, ticketWorkId: input.workId },
    select: { executorId: true, candidateHandleDigest: true, capabilityRevision: { select: { descriptor: true } } },
  })
  const work = await prisma.agentTicketWork.findUnique({
    where: { id: input.workId },
    select: { agentId: true, organizationId: true, taskId: true, policyId: true,
      task: { select: { externalLink: { select: { externalKey: true } }, title: true } } },
  })
  if (!work) return []
  const scopes: TicketWorkCodingScope[] = []
  for (const binding of bindings) {
    const descriptor = ExecutorCapabilityDescriptorSchema.safeParse(binding.capabilityRevision.descriptor)
    const facts = descriptor.success ? descriptor.data.codingSessions : undefined
    const candidate = await prisma.executorAvailabilityCandidate.findUnique({
      where: { handleDigest: binding.candidateHandleDigest }, select: { actorUserId: true },
    })
    if (!facts || !candidate) continue
    // Existing sessions retain their namespace through the configuration migration.
    const contextId = ticketWorkCodingSessionContext(work.policyId ?? input.workId, work.taskId)
    scopes.push({
      agentId: work.agentId, allowedRootNames: facts.rootNames, codingAgents: facts.agents,
      contextId, executorId: binding.executorId, organizationId: work.organizationId,
      ownerKey: executorCodingSessionOwnerKey(binding.executorId, {
        actorUserId: candidate.actorUserId, agentId: work.agentId, contextId,
      }),
      actorUserId: candidate.actorUserId, runId: input.runId, taskId: work.taskId,
      title: ticketWorkThreadTitle(work.task).slice(0, TITLE_MAX), workId: input.workId,
    })
  }
  return scopes
}

const SESSION_TOOLS: ReadonlySet<string> = new Set([
  CODING_SESSION_TOOL_NAMES.close, CODING_SESSION_TOOL_NAMES.interrupt, CODING_SESSION_TOOL_NAMES.review,
  CODING_SESSION_TOOL_NAMES.send, CODING_SESSION_TOOL_NAMES.wait,
])

const TICKET_DESCRIPTIONS: Partial<Record<CodingSessionToolName, string>> = {
  coding_session_list: 'List what this ticket may use on this computer — the coding agent and its '
    + 'folders — and this ticket\'s own coding session.',
  coding_session_review: 'Read what this ticket\'s session changed and its pull request, from git on the machine. '
    + 'Run it before moving the ticket to Done, so the merged pull request is recorded. Leave sessionId out.',
  coding_session_send: 'Give the coding agent new information or a correction, then end your turn. Leave sessionId '
    + 'out: it is this ticket\'s session.',
  coding_session_wait: 'Read what the session said at the end of its last turn. It returns within a minute. Do not use '
    + 'it to watch work in progress. Leave sessionId out: it is this ticket\'s session.',
}

/**
 * The seven, described for ticket work: each by its purpose, sessionId
 * optional, the start's title the ticket's; never a terminal.
 */
export const ticketWorkCodingDescriptors = (
  facts: ExecutorCodingSessionsFacts,
  scope: Pick<TicketWorkCodingScope, 'allowedRootNames' | 'codingAgents'>,
): ToolSchemaDescriptor[] => {
  const agents = facts.agents.filter((agent) => scope.codingAgents.includes(agent))
  const roots = facts.rootNames.filter((root) => scope.allowedRootNames.includes(root))
  const offered = codingSessionDescriptors(facts)
    .filter((descriptor) => !TERMINAL_SESSION_TOOL_NAMES.has(descriptor.toolName))
  return offered.map((descriptor) => {
    const schema = descriptor.inputSchema as { properties: Record<string, unknown>; required?: string[] }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.start) {
      const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== 'title'))
      return {
        ...descriptor,
        description: 'Start the coding agent for this ticket. Put the goal, the ticket id and link, the acceptance '
          + 'criteria and the pull-request and merge rule in the task. Then post one short ticket comment and end your '
          + `turn. Nessie wakes you here when its turn ends. It works in one of these folders: ${roots.join(', ')}.`,
        inputSchema: {
          ...schema,
          properties: { ...properties, agent: { enum: agents, type: 'string' }, root: { enum: roots, type: 'string' } },
        },
      }
    }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.list) {
      return { ...descriptor, description: TICKET_DESCRIPTIONS.coding_session_list ?? descriptor.description }
    }
    if (!SESSION_TOOLS.has(descriptor.toolName)) return descriptor
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.review) {
      const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== 'pullRequest'))
      return {
        ...descriptor,
        description: TICKET_DESCRIPTIONS.coding_session_review ?? descriptor.description,
        inputSchema: {
          ...schema,
          properties,
          required: (schema.required ?? []).filter((key) => key !== 'sessionId' && key !== 'pullRequest'),
        },
      }
    }
    return {
      ...descriptor,
      description: TICKET_DESCRIPTIONS[descriptor.toolName as CodingSessionToolName] ?? descriptor.description,
      inputSchema: { ...schema, required: (schema.required ?? []).filter((key) => key !== 'sessionId') },
    }
  })
}

const refusal = (args: Record<string, unknown>, output: string): AgenticToolResult => ({
  correctable: true, inputSummary: summarizeToolInput(args), output, success: false,
})

/**
 * The ticket's sessions as the record and the machine's last report hold
 * them: a start whose answer was lost is taken back onto the record here, by
 * its forced title under the ticket's own owner key. Live is
 * `liveTicketWorkSessions`'s rule.
 */
const ticketSessions = async (
  prisma: PrismaClient,
  scope: TicketWorkCodingScope,
): Promise<{ live: Array<{ sessionId: string; status: string }>; recorded: string[] }> => {
  const [work, executor] = await Promise.all([
    prisma.agentTicketWork.findUnique({
      where: { id: scope.workId }, select: { sessionIds: true, sessionOrigins: true },
    }),
    prisma.executor.findUnique({
      where: { id: scope.executorId }, select: { localMcp: true, localMcpObservedAt: true },
    }),
  ])
  const origins = ticketWorkSessionOriginsOf(work?.sessionOrigins)
  const recorded = (work?.sessionIds ?? []).filter((id) =>
    !origins[id] || origins[id]?.executorId === scope.executorId)
  const reported = reportedExecutorCodingSessions(executor?.localMcp)
    .filter((session) => session.ownerKey === scope.ownerKey)
  for (const session of reported) {
    // A lost start has no origin. One with an origin was recorded and then let go — closed by the
    // agent, released when the work left, or closed in the heartbeat intake (T5) — and stays out.
    if (!recorded.includes(session.sessionId) && !origins[session.sessionId] && session.title === scope.title
      && session.status !== 'closed') {
      await appendTicketWorkSession(prisma, {
        executorId: scope.executorId, actorUserId: scope.actorUserId, contextId: scope.contextId,
        sessionId: session.sessionId, workId: scope.workId,
      })
      recorded.push(session.sessionId)
    }
  }
  const live = liveTicketWorkSessions({
    executorId: scope.executorId,
    localMcp: executor?.localMcp ?? null,
    localMcpObservedAt: executor?.localMcpObservedAt ?? null,
    origins,
    ownerKey: scope.ownerKey,
    sessionIds: recorded,
  }).filter((session) => recorded.includes(session.sessionId))
  return { live, recorded }
}

const ticketListAnswer = (
  args: Record<string, unknown>,
  scope: TicketWorkCodingScope,
  live: ReadonlyArray<{ sessionId: string; status: string }>,
): AgenticToolResult => ({
  inputSummary: summarizeToolInput(args),
  output: [
    `On this computer the ticket may use ${scope.codingAgents.map((agent) => CODING_AGENT_LABELS[agent])
      .join(', ')}, in these folders: ${scope.allowedRootNames.join(', ')}.`,
    live.length === 0
      ? 'This ticket has no live coding session: start one with coding_session_start.'
      : `This ticket's coding session${live.length === 1 ? '' : 's'}: ${live
        .map((session) => `${session.sessionId} (${session.status})`).join('; ')}. Use coding_session_send.`,
  ].join(' '),
  success: true,
})

/** What the record learns from one answer, in the same step. */
export const ticketWorkCodingObserver = (prisma: PrismaClient, scope: TicketWorkCodingScope) => async (
  toolName: CodingSessionToolName, args: Record<string, unknown>, body: Record<string, unknown>,
): Promise<void> => {
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId
    : typeof args.sessionId === 'string' ? args.sessionId : null
  if (toolName === CODING_SESSION_TOOL_NAMES.start && sessionId && body.replayed !== true) {
    await appendTicketWorkSession(prisma, {
      executorId: scope.executorId, actorUserId: scope.actorUserId, contextId: scope.contextId,
      sessionId, workId: scope.workId,
    })
    await writeTicketWorkCodingAudit(prisma, scope, { action: 'executor.coding_session.started', sessionId })
  }
  if (toolName === CODING_SESSION_TOOL_NAMES.close && sessionId) {
    await writeTicketWorkCodingAudit(prisma, scope, { action: 'executor.coding_session.closed', sessionId })
  }
  if (toolName === CODING_SESSION_TOOL_NAMES.send && sessionId) {
    await writeTicketWorkCodingAudit(prisma, scope, { action: 'executor.coding_session.sent', sessionId })
  }
  if (sessionId) {
    await recordTicketWorkSessionObservation(prisma, {
      sessionId, workId: scope.workId,
      // The agent's own close: the session leaves the ticket's live set, and its closing wakes nobody.
      ...(toolName === CODING_SESSION_TOOL_NAMES.close ? { closedByAgent: true } : {}),
      withdrawWakes: (tx, observed) => withdrawSeenSessionWakes(tx, { ...observed, workId: scope.workId }),
      ...(typeof body.status === 'string' ? { status: body.status } : {}),
      ...(typeof body.totalCostUsd === 'number' ? { totalCostUsd: body.totalCostUsd } : {}),
      ...(typeof body.turn === 'number' ? { turn: body.turn } : {}),
    })
  }
  if (toolName === CODING_SESSION_TOOL_NAMES.review) {
    const byBranch = body.pullRequests && typeof body.pullRequests === 'object' && !Array.isArray(body.pullRequests)
      ? Object.values(body.pullRequests as Record<string, ObservedPullRequest>)
      : []
    const byUrl = body.pullRequest && typeof body.pullRequest === 'object' ? [body.pullRequest as ObservedPullRequest] : []
    await recordTicketWorkPullRequest(prisma, { pullRequests: [...byUrl, ...byBranch], workId: scope.workId })
  }
}

/** The ticket's own rules in front of every call. */
export const ticketWorkCodingSessions = (
  prisma: PrismaClient,
  base: ExecutorCodingSessions,
  scope: TicketWorkCodingScope,
): ExecutorCodingSessions => ({
  ...base,
  execute: async (toolName, rawArgs, providerToolCallId, hooks?: CodingSessionHooks) => {
    const args = { ...rawArgs }
    if (TERMINAL_SESSION_TOOL_NAMES.has(toolName)) {
      return refusal(args, 'This ticket interface offers coding sessions; terminal sessions are unavailable.')
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.list) {
      return ticketListAnswer(args, scope, (await ticketSessions(prisma, scope)).live)
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.start) {
      if ((await ticketSessions(prisma, scope)).live.length > 0) {
        return refusal(args, 'This ticket already has a coding session; use coding_session_send.')
      }
      const agent = typeof args.agent === 'string' && args.agent.trim() ? args.agent : scope.codingAgents[0]
      if (!agent || !scope.codingAgents.includes(agent as ExecutorCodingAgentName)) {
        return refusal(args, 'Choose one of the coding agents available on this computer.')
      }
      if (typeof args.root !== 'string' || !scope.allowedRootNames.includes(args.root)) {
        return refusal(args, `Ticket work may use only these coding roots: ${scope.allowedRootNames.join(', ')}.`)
      }
      return base.execute(toolName, { ...args, agent, title: scope.title }, providerToolCallId, hooks)
    }
    if (!SESSION_TOOLS.has(toolName)) return base.execute(toolName, args, providerToolCallId, hooks)
    const sessions = await ticketSessions(prisma, scope)
    const named = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId : null
    if (named && !sessions.recorded.includes(named)) {
      return refusal(args, 'That session is not this ticket\'s. Leave sessionId out to use this ticket\'s own session.')
    }
    if (!named) {
      if (sessions.live.length === 0) {
        return refusal(args, 'This ticket has no open coding session yet. Start one with coding_session_start.')
      }
      if (sessions.live.length > 1) {
        return refusal(args, `This ticket has more than one open coding session (${sessions.live
          .map((session) => session.sessionId).join(', ')}): name the sessionId.`)
      }
      args.sessionId = sessions.live[0]!.sessionId
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.review) {
      // Only the record names the ticket's pull request: never the model.
      delete args.pullRequest
      const work = await prisma.agentTicketWork.findUnique({
        where: { id: scope.workId }, select: { pullRequestUrl: true },
      })
      if (work?.pullRequestUrl) args.pullRequest = work.pullRequestUrl
    }
    return base.execute(toolName, args, providerToolCallId, hooks)
  },
})
