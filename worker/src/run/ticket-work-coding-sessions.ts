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
  codingAgentGuidance,
  codingChoiceGuidance,
  codingChoiceProperties,
  codingSessionDescriptors,
  structuredCodingAgents,
  TERMINAL_SESSION_TOOL_NAMES,
  type CodingSessionToolName,
} from './coding-session-tools.js'
import type { CodingWaitTiming } from './coding-session-wait.js'
import type { CodingSessionHooks, ExecutorCodingSessions } from './executor-coding-sessions.js'
import { deliveryReceipt, invalidateReview, type DeliveryObservation, type DeliveryResult,
  type ReviewerPolicy } from './ticket-work-delivery.js'
import { writeTicketWorkCodingAudit } from './ticket-work-coding-audit.js'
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
  deliveryRequired?: boolean
  reviewer?: ReviewerPolicy
  agentId: string
  allowedRootNames: readonly string[]
  /** Claude Code and Codex as the computer offers them; never the terminal. */
  codingAgents: readonly ExecutorCodingAgentName[]
  /** The models and efforts each agent takes, from the reviewed facts; absent from an older computer's. */
  codingChoices?: Pick<ExecutorCodingSessionsFacts, 'models' | 'efforts'>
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
    select: { executorId: true, candidateHandleDigest: true, capabilityRevision: { select: { descriptor: true } } },
  })
  const work = await prisma.agentTicketWork.findUnique({
    where: { id: input.workId },
    select: { agentId: true, organizationId: true, taskId: true, policyId: true, deliveryReceipt: true,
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
      deliveryRequired: Boolean(deliveryReceipt.parse(work.deliveryReceipt ?? {}).deliveryPolicy),
      agentId: work.agentId, allowedRootNames: facts.rootNames, codingAgents: structuredCodingAgents(facts),
      ...(facts.models || facts.efforts ? { codingChoices: {
        ...(facts.models ? { models: facts.models } : {}), ...(facts.efforts ? { efforts: facts.efforts } : {}),
      } } : {}),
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

const DELIVERY_DESCRIPTIONS: Partial<Record<CodingSessionToolName, string>> = {
  ...TICKET_DESCRIPTIONS,
  coding_session_review: 'Read what one of this ticket\'s sessions changed and its pull request, from git on the '
    + 'machine. Read the connected GitHub PR. Set delivery to hold when a person asks you to wait. ' + LEAVE_ID_OUT,
  coding_session_wait: 'Read what a session said at the end of its last turn. It returns within a minute. Do not use '
    + 'it to watch work in progress. For a native GitHub ticket, move it to Review yourself with ticket_move. '
    + 'Read the ticket instructions, findings and any holds. With role reviewer, use delivery authorize_merge only '
    + 'when you decide the reviewed head may merge. After GitHub confirms the merge, use delivery done when ready. ' + LEAVE_ID_OUT,
}

const ROLE_PROPERTY = {
  description: 'Which of this ticket\'s sessions when sessionId is left out: implementer (the default) or reviewer.',
  enum: ['implementer', 'reviewer'],
  type: 'string',
}

const startDescription = (
  facts: ExecutorCodingSessionsFacts, agents: readonly ExecutorCodingAgentName[],
  roots: readonly string[], delivery: boolean,
): string => [
  'Start a coding agent for this ticket.',
  codingAgentGuidance(agents),
  codingChoiceGuidance(facts, agents),
  'Put the goal, the ticket id and link, the acceptance criteria and the pull-request and merge rule in the task. '
    + 'Then post one short ticket comment and end your turn. Nessie wakes you here when its turn ends. It works in '
    + `one of these folders: ${roots.join(', ')}.`,
  delivery ? 'Include the ticket link in the PR. Leave the PR open with auto-merge off until you authorize the independently reviewed head. Use the reviewer in your published instructions.' : '',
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
  scope: Pick<TicketWorkCodingScope, 'allowedRootNames' | 'codingAgents' | 'reviewer' | 'deliveryRequired'>,
): ToolSchemaDescriptor[] => {
  const delivery = Boolean(scope.reviewer || scope.deliveryRequired)
  const descriptions = delivery ? DELIVERY_DESCRIPTIONS : TICKET_DESCRIPTIONS
  const agents = structuredCodingAgents(facts).filter((agent) => scope.codingAgents.includes(agent))
  const roots = facts.rootNames.filter((root) => scope.allowedRootNames.includes(root))
  const offered = codingSessionDescriptors(facts)
    .filter((descriptor) => !TERMINAL_SESSION_TOOL_NAMES.has(descriptor.toolName))
  return offered.map((descriptor) => {
    const schema = descriptor.inputSchema as { properties: Record<string, unknown>; required?: string[] }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.start) {
      const properties = Object.fromEntries(Object.entries(schema.properties)
        .filter(([key]) => key !== 'title' && key !== 'model' && key !== 'effort'))
      return {
        ...descriptor,
        description: startDescription(facts, agents, roots, delivery),
        inputSchema: {
          ...schema,
          properties: {
            ...properties, agent: { enum: agents, type: 'string' }, ...codingChoiceProperties(facts, agents),
            role: { ...ROLE_PROPERTY, description: 'implementer (the default) works the ticket; reviewer is the one '
              + 'independent review of its pull request.' },
            root: { enum: roots, type: 'string' },
          },
        },
      }
    }
    if (descriptor.toolName === CODING_SESSION_TOOL_NAMES.list) {
      return { ...descriptor, description: descriptions.coding_session_list ?? descriptor.description }
    }
    if (!SESSION_TOOLS.has(descriptor.toolName)) return descriptor
    const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== 'pullRequest'))
    return {
      ...descriptor,
      description: descriptions[descriptor.toolName as CodingSessionToolName] ?? descriptor.description,
      inputSchema: {
        ...schema,
        properties: { ...properties, role: ROLE_PROPERTY,
          ...(delivery && descriptor.toolName === CODING_SESSION_TOOL_NAMES.wait ? { delivery: { type: 'string',
            enum: ['authorize_merge', 'done'] } } : delivery && descriptor.toolName === CODING_SESSION_TOOL_NAMES.review
            ? { delivery: { type: 'string', enum: ['hold'] } } : {}),
        },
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
): AgenticToolResult => ({
  inputSummary: summarizeToolInput(args),
  output: [
    `On this computer the ticket may use ${scope.codingAgents.map((agent) => CODING_AGENT_LABELS[agent])
      .join(', ')}, in these folders: ${scope.allowedRootNames.join(', ')}.`,
    codingChoiceGuidance({ agents: [...scope.codingAgents], ...scope.codingChoices }, scope.codingAgents),
    live.length === 0
      ? 'This ticket has no live coding session: start one with coding_session_start.'
      : `This ticket's coding session${live.length === 1 ? '' : 's'}: ${live
        .map((session) => `${session.sessionId} (${session.role}, ${session.status})`).join('; ')}. `
        + 'Use coding_session_send, with role "reviewer" for the review session.',
  ].filter(Boolean).join(' '),
  success: true,
})

/** What the record learns from one answer, in the same step. */
export const ticketWorkCodingObserver = (prisma: PrismaClient, scope: TicketWorkCodingScope,
  onDelivery?: DeliveryObservation) => async (
  toolName: CodingSessionToolName, args: Record<string, unknown>, body: Record<string, unknown>,
): Promise<DeliveryResult | void> => {
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId
    : typeof args.sessionId === 'string' ? args.sessionId : null
  if (toolName === CODING_SESSION_TOOL_NAMES.start && sessionId && body.replayed !== true) {
    const role = args.role === 'reviewer' ? { role: 'reviewer' as const } : {}
    await appendTicketWorkSession(prisma, {
      executorId: scope.executorId, actorUserId: scope.actorUserId, contextId: scope.contextId,
      ...role, sessionId, workId: scope.workId,
    })
    if (role.role && typeof args.deliveryReviewKey === 'string') {
      const key = args.deliveryReviewKey
      await prisma.$executeRaw`UPDATE agent_ticket_work SET delivery_receipt =
        jsonb_set(delivery_receipt, '{reviewSessionId}', to_jsonb(${sessionId}::text))
        WHERE id = ${scope.workId}::uuid AND status = 'active' AND delivery_receipt->>'reviewKey' = ${key}`
    }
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
    if (sessionId !== args.sessionId || !sessionId) return
    const own = await prisma.agentTicketWork.findUnique({
      where: { id: scope.workId }, select: { sessionOrigins: true },
    })
    const origin = ticketWorkSessionOriginsOf(own?.sessionOrigins)[sessionId]
    if (origin && origin.role !== 'reviewer' && origin.executorId === scope.executorId) {
      await recordTicketWorkPullRequest(prisma, { pullRequests: [...byUrl, ...byBranch], workId: scope.workId })
      if (!onDelivery && args.delivery === 'hold') return { success: false, output: 'Could not record the hold.' }
      return onDelivery?.(sessionId, args.delivery === 'hold' ? 'hold' : 'observe', body)
    }
    if (args.delivery === 'hold') return { success: false, output: 'Use the implementing session to record the hold.' }
  }
  if (toolName === CODING_SESSION_TOOL_NAMES.wait && sessionId && sessionId === args.sessionId) {
    if (args.delivery === 'authorize_merge' || args.delivery === 'done') {
      return await onDelivery?.(sessionId, args.delivery, body) ?? { success: false, output: 'Delivery checks are unavailable.' }
    }
    await onDelivery?.(sessionId, 'review_result', body)
  }
}

/** The role a call names: the implementer when it names none, `null` for anything else. */
const roleOf = (args: Record<string, unknown>): TicketWorkSessionRole | null => {
  const value = typeof args.role === 'string' ? args.role.trim() : ''
  return value === '' || value === 'implementer' ? 'implementer' : value === 'reviewer' ? 'reviewer' : null
}

const ROLE_REFUSAL = 'role is implementer (the default) or reviewer.'

/** Invalidate the previous decision before dispatching a new review, including a replacement session. */
const newReviewPrompt = (
  prisma: PrismaClient, scope: TicketWorkCodingScope, sessionId?: string,
) => prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${scope.workId}::uuid FOR UPDATE`
  const work = await tx.agentTicketWork.findFirst({ where: { id: scope.workId, status: 'active', agentId: scope.agentId,
    taskId: scope.taskId, organizationId: scope.organizationId },
    select: { deliveryReceipt: true, pullRequestUrl: true } })
  const receipt = deliveryReceipt.parse(work?.deliveryReceipt ?? {})
  if (!work?.pullRequestUrl || !receipt.generation) return null
  invalidateReview(receipt)
  if (sessionId) receipt.reviewSessionId = sessionId
  await tx.agentTicketWork.update({ where: { id: scope.workId }, data: { deliveryReceipt: receipt } })
  const prior = Object.keys(receipt.openFindings ?? {})
  const findings = prior.length
    ? ' Recheck the findings from these session:turn references: ' + prior.join(', ')
      + '. Ask the CTO for the findings if their details are missing. Approving confirms you verified each fix. '
    : ' '
  const prompt = `Review ${work.pullRequestUrl} and all outstanding findings from prior reviews.` + findings
    + 'Inspect the current head and the fixes yourself. Report all remaining findings. If all are resolved, reply exactly '
    + `APPROVED ${work.pullRequestUrl} <full reviewed head SHA> ${receipt.reviewKey}`
  return { key: receipt.reviewKey, prompt }
})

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
): ExecutorCodingSessions => ({
  ...base,
  execute: async (toolName, rawArgs, providerToolCallId, hooks?: CodingSessionHooks) => {
    const args = { ...rawArgs }
    delete args.deliveryReviewKey
    if (TERMINAL_SESSION_TOOL_NAMES.has(toolName)) {
      return refusal(args, 'This ticket interface offers coding sessions; terminal sessions are unavailable.')
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.list) {
      return ticketListAnswer(args, scope, (await ticketSessions(prisma, scope)).live)
    }
    const role = roleOf(args)
    if (toolName === CODING_SESSION_TOOL_NAMES.start) {
      if (!role) return refusal(args, ROLE_REFUSAL)
      if (role === 'reviewer' && scope.deliveryRequired && !scope.reviewer) {
        return refusal(args, 'This work requires a published delivery reviewer. Restore the AGENTS.md declaration and resume.')
      }
      if (role === 'reviewer' && scope.reviewer) {
        args.agent = scope.reviewer.provider
        args.model = scope.reviewer.model
      }
      const refused = startRefusal(args, scope, role, (await ticketSessions(prisma, scope)).live)
      if (refused) return refusal(args, refused)
      const agent = typeof args.agent === 'string' && args.agent.trim() ? args.agent : scope.codingAgents[0]
      if (role === 'implementer') {
        return base.execute(toolName, { ...args, agent, role, title: scope.title }, providerToolCallId, hooks)
      }
      if (scope.reviewer) {
        const prompt = await newReviewPrompt(prisma, scope)
        if (!prompt) return refusal(args, 'First read the ticket PR from its connected GitHub repository.')
        return base.execute(toolName, { ...args, agent, role, deliveryReviewKey: prompt.key,
          task: `${args.task}\n\n${prompt.prompt}`,
          title: ticketWorkReviewTitle(scope.title) }, providerToolCallId, hooks)
      }
      // The reviewer is told which pull request: only the record names it, never the model.
      const work = await prisma.agentTicketWork.findUnique({
        where: { id: scope.workId }, select: { pullRequestUrl: true },
      })
      const task = work?.pullRequestUrl && typeof args.task === 'string'
        ? `${args.task}\n\nPull request to review: ${work.pullRequestUrl}` : args.task
      return base.execute(toolName, { ...args, agent, role, task, title: ticketWorkReviewTitle(scope.title) },
        providerToolCallId, hooks)
    }
    if (!SESSION_TOOLS.has(toolName)) return base.execute(toolName, args, providerToolCallId, hooks)
    const sessions = await ticketSessions(prisma, scope)
    const named = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId : null
    if (named && !sessions.recorded.includes(named)) {
      return refusal(args, 'That session is not this ticket\'s. Leave sessionId out to use this ticket\'s own session.')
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
    if (toolName === CODING_SESSION_TOOL_NAMES.send && scope.reviewer) {
      const work = await prisma.agentTicketWork.findUnique({ where: { id: scope.workId },
        select: { sessionOrigins: true } })
      if (ticketWorkSessionOriginsOf(work?.sessionOrigins)[String(args.sessionId)]?.role === 'reviewer') {
        const prompt = await newReviewPrompt(prisma, scope, String(args.sessionId))
        if (!prompt) return refusal(args, 'First read the ticket PR from its connected GitHub repository.')
        args.message = `${args.message}\n\n${prompt.prompt}`
      }
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.review) {
      // Only the record names the ticket's pull request: never the model.
      delete args.pullRequest
      const work = await prisma.agentTicketWork.findUnique({
        where: { id: scope.workId }, select: { pullRequestUrl: true },
      })
      if (work?.pullRequestUrl) args.pullRequest = work.pullRequestUrl
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.wait && args.delivery !== undefined) args.wait = false
    return base.execute(toolName, args, providerToolCallId, hooks)
  },
})
