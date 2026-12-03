import type { PrismaClient } from '@prisma/client'
import {
  appendTicketWorkSession,
  executorCodingSessionOwnerKey,
  liveTicketWorkSessions,
  recordTicketWorkPullRequest,
  recordTicketWorkSessionObservation,
  reportedCodingModelCatalog,
  reportedExecutorCodingSessions,
  ticketWorkSessionOriginsOf,
  type ObservedPullRequest,
} from '@nessie/executor-manage'
import type { ToolSchemaDescriptor } from '@nessie/runtime'
import {
  ExecutorCapabilityDescriptorSchema,
  freshExecutorCodingModelCatalog,
  ticketWorkCodingSessionContext,
  type ExecutorCodingAgentName,
  type ExecutorCodingSessionsFacts,
  type ExecutorCodingModelCatalog,
} from '@nessie/schemas'
import { ticketWorkThreadTitle } from '@nessie/team-admin'

import {
  CODING_AGENT_LABELS,
  CODING_SESSION_TOOL_NAMES,
  codingAgentGuidance,
  codingChoiceGuidance,
  codingChoiceProperties,
  codingSessionDescriptors,
  structuredCodingAgents,
  TERMINAL_SESSION_TOOL_NAMES,
  type CodingSessionToolName,
} from './coding-session-tools.js'
import type { CodingWaitTiming } from './coding-session-wait.js'
import type { ExecutorCodingSessions } from './executor-coding-sessions.js'
import { writeTicketWorkCodingAudit } from './ticket-work-coding-audit.js'
import { TICKET_MODEL_GUIDANCE, ticketModelCatalogText } from './ticket-coding-model-guidance.js'
import { withdrawSeenSessionWakes } from '../control/ticket-work-session-withdraw.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'

/**
 * Each bound computer supplies its reviewed coding agents and roots through
 * Computers. Sessions stay scoped to this ticket, computer and owner context,
 * including sessions created before the configuration migration.
 *
 * A ticket holds at most two live sessions on a computer: the implementing
 * one, and one independent review session (`role: "reviewer"`) that reviews
 * its pull request, each with its own choice of Claude Code or Codex, model
 * and effort. A tool call without a sessionId names one of them by role — the
 * implementer unless it says otherwise — so it is never ambiguous. The
 * wrapper records starts with their role and observations, and derives review
 * targets from the ticket's recorded pull request. Session results wake the
 * existing work thread; observations withdraw already-seen wakes. Terminal
 * sessions remain outside the ticket coding-session interface.
 */

export type TicketWorkCodingScope = {
  agentId: string
  ticketQuestions?: boolean
  allowedRootNames: readonly string[]
  /** Claude Code and Codex as the computer offers them; never the terminal. */
  codingAgents: readonly ExecutorCodingAgentName[]
  /** The models and efforts each agent takes, from the reviewed facts; absent from an older computer's. */
  codingChoices?: Pick<ExecutorCodingSessionsFacts, 'models' | 'efforts'>
  modelCatalog?: ExecutorCodingModelCatalog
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

/** Which of a ticket's sessions: the one working the ticket, or the one reviewing its pull request. */
export type TicketWorkSessionRole = 'implementer' | 'reviewer'

/** A ticket-mode wait reads for about a minute, then hands back what it saw. */
export const TICKET_WORK_CODING_WAIT_TIMING: CodingWaitTiming = { timeoutMs: 90_000, windowMs: 60_000 }
export const TICKET_WORK_CODING_WAIT_TOOL_TIMEOUT_MS = 100_000

const TITLE_MAX = 120

/** The review session's title: how a start whose answer was lost is still known as the reviewer. */
export const ticketWorkReviewTitle = (title: string): string => `Review: ${title}`.slice(0, TITLE_MAX)

/** One scope per bound computer; Computers supplies its reviewed capabilities. */
export const loadTicketWorkCodingScopes = async (
  prisma: Pick<PrismaClient, 'agentTicketWork' | 'executorBinding' | 'executorAvailabilityCandidate'>,
  input: { runId: string; workId: string },
): Promise<TicketWorkCodingScope[]> => {
  const bindings = await prisma.executorBinding.findMany({
    where: { operationKey: 'mcp.call', runId: input.runId, ticketWorkId: input.workId },
    select: { executorId: true, candidateHandleDigest: true, capabilityRevision: { select: { descriptor: true } },
      executor: { select: { localMcp: true } } },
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
    const modelCatalog = reportedCodingModelCatalog(binding.executor?.localMcp, facts.configDigest)
    scopes.push({
      agentId: work.agentId, allowedRootNames: facts.rootNames, codingAgents: structuredCodingAgents(facts),
      ...(facts.models || facts.efforts ? { codingChoices: {
        ...(facts.models ? { models: facts.models } : {}), ...(facts.efforts ? { efforts: facts.efforts } : {}),
      } } : {}),
      ...(modelCatalog ? { modelCatalog } : {}),
      contextId, executorId: binding.executorId, organizationId: work.organizationId,
      ownerKey: executorCodingSessionOwnerKey(binding.executorId, {
        actorUserId: candidate.actorUserId, agentId: work.agentId, contextId,
      }),
      actorUserId: candidate.actorUserId, runId: input.runId, taskId: work.taskId,
      ticketQuestions: facts.ticketQuestions,
      title: ticketWorkThreadTitle(work.task).slice(0, TITLE_MAX), workId: input.workId,
    })
  }
  return scopes
}

const SESSION_TOOLS: ReadonlySet<string> = new Set([
  CODING_SESSION_TOOL_NAMES.answer, CODING_SESSION_TOOL_NAMES.close, CODING_SESSION_TOOL_NAMES.interrupt, CODING_SESSION_TOOL_NAMES.review,
  CODING_SESSION_TOOL_NAMES.send, CODING_SESSION_TOOL_NAMES.wait,
])

const LEAVE_ID_OUT = 'Leave sessionId out for this ticket\'s implementing session, or set role "reviewer" for its '
  + 'review session.'

const TICKET_DESCRIPTIONS: Partial<Record<CodingSessionToolName, string>> = {
  coding_session_list: 'List what this ticket may use on this computer — its coding agents, the models and efforts '
    + 'each takes, and its folders — and this ticket\'s own coding sessions with their roles.',
  coding_session_review: 'Read what one of this ticket\'s sessions changed and its pull request, from git on the '
    + 'machine. Run it before moving the ticket to Done, so the merged pull request is recorded. ' + LEAVE_ID_OUT,
  coding_session_send: 'Give a coding session new information or a correction, then end your turn. Send the review '
    + 'session\'s real findings to the implementing session. ' + LEAVE_ID_OUT,
  coding_session_wait: 'Read what a session said at the end of its last turn. It returns within a minute. Do not use '
    + 'it to watch work in progress. ' + LEAVE_ID_OUT,
}

const ROLE_PROPERTY = {
  description: 'Which of this ticket\'s sessions when sessionId is left out: implementer (the default) or reviewer.',
  enum: ['implementer', 'reviewer'],
  type: 'string',
}

const startDescription = (
  facts: ExecutorCodingSessionsFacts, agents: readonly ExecutorCodingAgentName[], roots: readonly string[],
  live: boolean,
): string => [
  'Start a coding agent for this ticket.',
  ...(live ? ['Call coding_session_list before selecting a model and effort for either role. '
    + 'Use the provider evidence for the task, and record your reasoning in selectionReason.'] : [
    codingAgentGuidance(agents),
    'This computer has not reported a provider catalog. The configured options have unknown availability.',
    codingChoiceGuidance(facts, agents),
  ]),
  'Put the goal, the ticket id and link, the acceptance criteria and the pull-request and merge rule in the task. '
    + 'Then post one short ticket comment and end your turn. Nessie wakes you here when its turn ends. It works in '
    + `one of these folders: ${roots.join(', ')}.`,
  'Once its pull request is open, start one independent review session with role "reviewer", preferably with the '
    + 'other agent or a different model: ask it to review the pull request adversarially and report concrete '
    + 'findings, then send its real findings to the implementing session with coding_session_send. A ticket holds '
    + 'one implementing and one review session at a time.',
].filter(Boolean).join(' ')

/**
 * The seven, described for ticket work: each by its purpose, sessionId
 * optional with a role in its place, the start's title the ticket's; never a
 * terminal.
 */
export const ticketWorkCodingDescriptors = (
  facts: ExecutorCodingSessionsFacts,
  scope: Pick<TicketWorkCodingScope, 'allowedRootNames' | 'codingAgents' | 'modelCatalog'>,
): ToolSchemaDescriptor[] => {
  const agents = structuredCodingAgents(facts).filter((agent) => scope.codingAgents.includes(agent))
  const roots = facts.rootNames.filter((root) => scope.allowedRootNames.includes(root))
  const live = scope.modelCatalog !== undefined
  const offered = codingSessionDescriptors(facts)
    .filter((descriptor) => !TERMINAL_SESSION_TOOL_NAMES.has(descriptor.toolName))
  if (facts.ticketQuestions && agents.length) offered.push({
    toolName: CODING_SESSION_TOOL_NAMES.answer,
    description: 'Answer an ordinary engineering question from coding_session_wait on the same session and role. '
      + 'Use the two request IDs and every question ID from that result. Refer permissions, secrets, sign-in, '
      + 'board pickup and owner consent to the person. Read wait again for the provider receipt and subsequent result.',
    inputSchema: { type: 'object', additionalProperties: false,
      required: ['requestId', 'providerRequestId', 'answers'], properties: { sessionId: { type: 'string' },
        requestId: { type: 'string' }, providerRequestId: { type: 'string' }, answers: { type: 'array', minItems: 1,
          maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['questionId', 'values'],
            properties: { questionId: { type: 'string' }, values: { type: 'array', minItems: 1, maxItems: 12,
              items: { type: 'string', minLength: 1, maxLength: 4000 } } } } } } },
  })
  return offered.map((descriptor) => {
    const schema = descriptor.inputSchema as { properties: Record<string, unknown>; required?: string[] }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.start) {
      const properties = Object.fromEntries(Object.entries(schema.properties)
        .filter(([key]) => key !== 'title' && key !== 'model' && key !== 'effort'))
      return {
        ...descriptor,
        description: startDescription(facts, agents, roots, live),
        inputSchema: {
          ...schema,
          properties: {
            ...properties, agent: { enum: agents, type: 'string' }, ...codingChoiceProperties(facts, agents, live),
            role: { ...ROLE_PROPERTY, description: 'implementer (the default) works the ticket; reviewer is the one '
              + 'independent review of its pull request.' },
            root: { enum: roots, type: 'string' },
          },
        },
      }
    }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.list) {
      return { ...descriptor, description: TICKET_DESCRIPTIONS.coding_session_list ?? descriptor.description }
    }
    if (!SESSION_TOOLS.has(descriptor.toolName)) return descriptor
    const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== 'pullRequest'))
    return {
      ...descriptor,
      description: TICKET_DESCRIPTIONS[descriptor.toolName as CodingSessionToolName] ?? descriptor.description,
      inputSchema: {
        ...schema,
        properties: { ...properties, role: ROLE_PROPERTY },
        required: (schema.required ?? []).filter((key) => key !== 'sessionId' && key !== 'pullRequest'),
      },
    }
  })
}

const refusal = (args: Record<string, unknown>, output: string): AgenticToolResult => ({
  correctable: true, inputSummary: summarizeToolInput(args), output, success: false,
})

type TicketSession = { role: TicketWorkSessionRole; sessionId: string; status: string }

/**
 * The ticket's sessions as the record and the machine's last report hold
 * them, each with its role: a start whose answer was lost is taken back onto
 * the record here, by its forced title under the ticket's own owner key —
 * the ticket's title for the implementer, `ticketWorkReviewTitle` for the
 * reviewer. Live is `liveTicketWorkSessions`'s rule.
 */
const ticketSessions = async (
  prisma: PrismaClient,
  scope: TicketWorkCodingScope,
): Promise<{ live: TicketSession[]; recorded: string[] }> => {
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
  const roles = new Map(Object.entries(origins).map(([sessionId, origin]): [string, TicketWorkSessionRole] => (
    [sessionId, origin.role === 'reviewer' ? 'reviewer' : 'implementer'])))
  const reported = reportedExecutorCodingSessions(executor?.localMcp)
    .filter((session) => session.ownerKey === scope.ownerKey)
  for (const session of reported) {
    const role = session.title === scope.title ? 'implementer'
      : session.title === ticketWorkReviewTitle(scope.title) ? 'reviewer' : null
    // A lost start has no origin. One with an origin was recorded and then let go — closed by the
    // agent, released when the work left, or closed in the heartbeat intake (T5) — and stays out.
    if (!recorded.includes(session.sessionId) && !origins[session.sessionId] && role && session.status !== 'closed') {
      await appendTicketWorkSession(prisma, {
        executorId: scope.executorId, actorUserId: scope.actorUserId, contextId: scope.contextId,
        ...(role === 'reviewer' ? { role } : {}), sessionId: session.sessionId, workId: scope.workId,
      })
      recorded.push(session.sessionId)
      roles.set(session.sessionId, role)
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
    .map((session) => ({ role: roles.get(session.sessionId) ?? 'implementer', sessionId: session.sessionId,
      status: session.status }))
  return { live, recorded }
}

const ticketListAnswer = (
  args: Record<string, unknown>,
  scope: TicketWorkCodingScope,
  live: readonly TicketSession[],
  catalog?: ExecutorCodingModelCatalog,
  observed: readonly unknown[] = [],
): AgenticToolResult => ({
  inputSummary: summarizeToolInput(args),
  output: [
    `On this computer the ticket may use ${scope.codingAgents.map((agent) => CODING_AGENT_LABELS[agent])
      .join(', ')}, in these folders: ${scope.allowedRootNames.join(', ')}.`,
    ticketModelCatalogText(catalog, scope.codingAgents),
    ...(scope.modelCatalog ? [TICKET_MODEL_GUIDANCE] : [
      'Configured choices have unknown availability. '
        + codingChoiceGuidance({ agents: [...scope.codingAgents], ...scope.codingChoices }, scope.codingAgents),
    ]),
    live.length === 0
      ? 'This ticket has no live coding session: start one with coding_session_start.'
      : `This ticket's coding session${live.length === 1 ? '' : 's'}: ${live
        .map((session) => `${session.sessionId} (${session.role}, ${session.status})`).join('; ')}. `
        + 'Use coding_session_send, with role "reviewer" for the review session.',
    ...(observed.length ? [`Measured session facts for this ticket (duration in milliseconds): ${JSON.stringify(observed)}`] : []),
  ].filter(Boolean).join('\n'),
  success: true,
})

/** What the record learns from one answer, in the same step. */
export const ticketWorkCodingObserver = (prisma: PrismaClient, scope: TicketWorkCodingScope) => async (
  toolName: CodingSessionToolName, args: Record<string, unknown>, body: Record<string, unknown>,
): Promise<void> => {
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId
    : typeof args.sessionId === 'string' ? args.sessionId : null
  if (toolName === CODING_SESSION_TOOL_NAMES.start && sessionId && body.replayed !== true) {
    const role = args.role === 'reviewer' ? { role: 'reviewer' as const } : {}
    await appendTicketWorkSession(prisma, {
      executorId: scope.executorId, actorUserId: scope.actorUserId, contextId: scope.contextId,
      ...role, sessionId, workId: scope.workId,
    })
    await writeTicketWorkCodingAudit(prisma, scope, { action: 'executor.coding_session.started', ...role, sessionId })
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

/** The role a call names: the implementer when it names none, `null` for anything else. */
const roleOf = (args: Record<string, unknown>): TicketWorkSessionRole | null => {
  const value = typeof args.role === 'string' ? args.role.trim() : ''
  return value === '' || value === 'implementer' ? 'implementer' : value === 'reviewer' ? 'reviewer' : null
}

const ROLE_REFUSAL = 'role is implementer (the default) or reviewer.'

/** A start's own rules: one live session per role, an offered agent, an allowed root. */
const startRefusal = (
  args: Record<string, unknown>, scope: TicketWorkCodingScope, role: TicketWorkSessionRole,
  live: readonly TicketSession[],
): string | null => {
  const same = live.find((session) => session.role === role)
  if (same) {
    return role === 'implementer' ? 'This ticket already has a coding session; use coding_session_send.'
      : `This ticket already has a review session (${same.sessionId}); use coding_session_send with role "reviewer".`
  }
  if (live.length >= 2) {
    return `This ticket already has ${live.length} open coding sessions (${live.map((session) => session.sessionId)
      .join(', ')}): close one before starting another.`
  }
  const agent = typeof args.agent === 'string' && args.agent.trim() ? args.agent : scope.codingAgents[0]
  if (!agent || !scope.codingAgents.includes(agent as ExecutorCodingAgentName)) {
    return 'Choose one of the coding agents available on this computer.'
  }
  if (typeof args.root !== 'string' || !scope.allowedRootNames.includes(args.root)) {
    return `Ticket work may use only these coding roots: ${scope.allowedRootNames.join(', ')}.`
  }
  return null
}

/** The ticket's own rules in front of every call. */
export const ticketWorkCodingSessions = (
  prisma: PrismaClient,
  base: ExecutorCodingSessions,
  scope: TicketWorkCodingScope,
): ExecutorCodingSessions => {
  let refreshed: ExecutorCodingModelCatalog | undefined
  const refusedChoices = new Map<TicketWorkSessionRole, Set<string>>()
  const execute: ExecutorCodingSessions['execute'] = async (toolName, rawArgs, providerToolCallId, hooks) => {
    const args = { ...rawArgs }
    if (TERMINAL_SESSION_TOOL_NAMES.has(toolName)) {
      return refusal(args, 'This ticket interface offers coding sessions; terminal sessions are unavailable.')
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.list) {
      const { live, recorded } = await ticketSessions(prisma, scope)
      if (!scope.modelCatalog) return ticketListAnswer(args, scope, live)
      let catalog: ExecutorCodingModelCatalog | undefined
      const observed: unknown[] = []
      const digest = scope.modelCatalog.configDigest
      const result = await base.execute(toolName, { managedOnly: true }, providerToolCallId, {
        ...hooks,
        onList: (body) => {
          catalog = freshExecutorCodingModelCatalog(body.modelCatalog, digest)
          if (!Array.isArray(body.sessions)) return
          for (const row of body.sessions) {
            if (!row || typeof row !== 'object' || !recorded.includes(row.sessionId)) continue
            const { sessionId, agent, model, effort, resolvedModel, lastTurnModel,
              lastTurnDurationMs, lastTurnCostUsd } = row
            observed.push({ sessionId, agent, model, effort, resolvedModel, lastTurnModel,
              lastTurnDurationMs, lastTurnCostUsd })
          }
        },
      })
      refreshed = catalog
      const answer = ticketListAnswer(args, scope, live, catalog, observed)
      return { ...answer, success: result.success,
        ...(result.correctable ? { correctable: result.correctable } : {}),
        ...(result.toolCallRecordId ? { toolCallRecordId: result.toolCallRecordId } : {}) }
    }
    const role = roleOf(args)
    if (toolName === CODING_SESSION_TOOL_NAMES.start) {
      if (!role) return refusal(args, ROLE_REFUSAL)
      const refused = startRefusal(args, scope, role, (await ticketSessions(prisma, scope)).live)
      if (refused) return refusal(args, refused)
      const agent = typeof args.agent === 'string' && args.agent.trim() ? args.agent : scope.codingAgents[0]
      const key = JSON.stringify([agent, args.model || '', args.effort || ''])
      const earlier = refusedChoices.get(role)
      if (earlier && (earlier.size >= 2 || earlier.has(key))) {
        return refusal(args, earlier.size >= 2 ? 'Both starts were refused before sending work. Report the model access problem.'
          : 'That choice was refused before sending work. Pick a different advertised choice for this role.')
      }
      const onModelRefused = () => {
        refreshed = undefined
        const choices = refusedChoices.get(role) ?? new Set<string>()
        choices.add(key)
        refusedChoices.set(role, choices)
      }
      if (scope.modelCatalog && (agent === 'claude' || agent === 'codex')) {
        const current = freshExecutorCodingModelCatalog(refreshed, scope.modelCatalog.configDigest)
        if (!current) return refusal(args, 'Read coding_session_list for current model choices before starting this role.')
        const provider = current.providers[agent]
        const choice = provider?.status === 'listed' && provider.models.find(model =>
          typeof args.model === 'string' && args.model.trim() ? model.selectable && model.id === args.model : model.isDefault)
        if (!choice || typeof args.effort === 'string' && args.effort.trim()
          && !choice.efforts?.some(effort => effort.level === args.effort && effort.selectable !== false)) {
          return refusal(args, 'Choose an advertised model and effort for this agent from coding_session_list.')
        }
        if (typeof args.selectionReason !== 'string' || !args.selectionReason.trim()) {
          return refusal(args, 'Record why the model and effort fit this role in selectionReason.')
        }
      }
      if (role === 'implementer') {
        return base.execute(toolName, { ...args, agent, role, title: scope.title }, providerToolCallId,
          { ...hooks, onModelRefused })
      }
      // The reviewer is told which pull request: only the record names it, never the model.
      const work = await prisma.agentTicketWork.findUnique({
        where: { id: scope.workId }, select: { pullRequestUrl: true },
      })
      const task = work?.pullRequestUrl && typeof args.task === 'string'
        ? `${args.task}\n\nPull request to review: ${work.pullRequestUrl}` : args.task
      return base.execute(toolName, { ...args, agent, role, task, title: ticketWorkReviewTitle(scope.title) },
        providerToolCallId, { ...hooks, onModelRefused })
    }
    if (!SESSION_TOOLS.has(toolName)) return base.execute(toolName, args, providerToolCallId, hooks)
    const sessions = await ticketSessions(prisma, scope)
    const named = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId : null
    if (named && !sessions.recorded.includes(named)) {
      return refusal(args, 'That session is not this ticket\'s. Leave sessionId out to use this ticket\'s own session.')
    }
    const questionOperation = toolName === CODING_SESSION_TOOL_NAMES.answer
      || toolName === CODING_SESSION_TOOL_NAMES.wait && scope.ticketQuestions
    if (questionOperation) {
      if (!scope.ticketQuestions || !role) return refusal(args, 'Ticket question access or session role is unavailable.')
      if (named && !sessions.live.some(s => s.sessionId === named && s.role === role)) {
        return refusal(args, 'That session does not match the selected ticket role.')
      }
      args.role = role
    }
    if (!named) {
      if (!role) return refusal(args, ROLE_REFUSAL)
      const candidates = sessions.live.filter((session) => session.role === role)
      if (candidates.length === 0) {
        return refusal(args, role === 'implementer'
          ? 'This ticket has no open coding session yet. Start one with coding_session_start.'
          : 'This ticket has no open review session. Start one with coding_session_start and role "reviewer".')
      }
      if (candidates.length > 1) {
        return refusal(args, `This ticket has more than one open ${role === 'reviewer' ? 'review' : 'coding'} session `
          + `(${candidates.map((session) => session.sessionId).join(', ')}): name the sessionId.`)
      }
      args.sessionId = candidates[0]!.sessionId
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
  }
  return { ...base, execute }
}
