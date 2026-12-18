import { deliveryReceipt } from './ticket-work-delivery.js'
import { isFableModel } from './dev-ticket-model-role.js'
import { isTicketReviewer, nativeTicketReceipt } from './ticket-native-writer.js'
import { safeDevT3Field } from '@nessie/mcp-manage'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  appendTicketWorkSession,
  liveTicketWorkSessions,
  recordTicketWorkPullRequest,
  recordTicketWorkSessionObservation,
  reportedExecutorCodingSessions,
  ticketWorkSessionOriginsOf,
  type ObservedPullRequest,
} from '@nessie/executor-manage'
import { SESSION_TOOLS } from './ticket-work-coding-descriptors.js'
export { ticketWorkCodingDescriptors } from './ticket-work-coding-descriptors.js'
import {
  freshExecutorCodingModelCatalog,
  type ExecutorCodingAgentName,
  type ExecutorCodingModelCatalog,
} from '@nessie/schemas'

import {
  CODING_AGENT_LABELS,
  CODING_SESSION_TOOL_NAMES,
  codingChoiceGuidance,
  TERMINAL_SESSION_TOOL_NAMES,
  type CodingSessionToolName,
} from './coding-session-tools.js'
import { questionsInTicketStatus, type CodingWaitTiming } from './coding-session-wait.js'
import type { ExecutorCodingSessions } from './executor-coding-sessions.js'
import { localTicketSessions, unconfirmedSession, type TicketSession } from './local-ticket-coding-sessions.js'
import { prepareTicketDeliveryReview, type DeliveryObservation, type DeliveryResult } from './ticket-work-delivery.js'
import { ticketWorkReviewTitle, type TicketWorkCodingScope } from './ticket-work-coding-scope.js'
export { loadTicketWorkCodingScopes, ticketWorkReviewTitle, type TicketWorkCodingScope } from './ticket-work-coding-scope.js'
import { writeTicketWorkCodingAudit } from './ticket-work-coding-audit.js'
import { TICKET_MODEL_GUIDANCE, TICKET_ROLE_GUIDANCE, ticketModelCatalogText } from './ticket-coding-model-guidance.js'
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

/** Which of a ticket's sessions: the one working the ticket, or the one reviewing its pull request. */
export type TicketWorkSessionRole = 'implementer' | 'reviewer'

/** A ticket-mode wait reads for about a minute, then hands back what it saw. */
export const TICKET_WORK_CODING_WAIT_TIMING: CodingWaitTiming = { timeoutMs: 90_000, windowMs: 60_000 }
export const TICKET_WORK_CODING_WAIT_TOOL_TIMEOUT_MS = 100_000

const refusal = (args: Record<string, unknown>, output: string): AgenticToolResult => ({
  correctable: true, inputSummary: summarizeToolInput(args), output, success: false,
})

/**
 * The ticket's sessions as the record and the machine's last report hold
 * them, each with its role. An implementation with a writer receipt must match
 * its acknowledged daemon command. Only legacy starts rely on the forced title.
 */
const ticketSessions = async (
  prisma: PrismaClient,
  scope: TicketWorkCodingScope,
  receipt: Awaited<ReturnType<typeof nativeTicketReceipt>>,
): Promise<{ live: TicketSession[]; recorded: string[]; uncertain: Set<TicketWorkSessionRole> }> => {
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
    const role = receipt?.kind === 'native' && session.sessionId === receipt.sessionId ? receipt.role
      : session.title === ticketWorkReviewTitle(scope.title) ? 'reviewer'
        : !receipt && session.title === scope.title ? 'implementer' : null
    // A lost start has no origin. One with an origin was recorded and then let go — closed by the
    // agent, released when the work left, or closed in the heartbeat intake (T5) — and stays out.
    if (!recorded.includes(session.sessionId) && !origins[session.sessionId] && role && session.status !== 'closed') {
      const live = await appendTicketWorkSession(prisma, {
        executorId: scope.executorId, agentId: scope.agentId,
        actorUserId: scope.actorUserId, contextId: scope.contextId,
        ...(role === 'reviewer' ? { role } : {}), sessionId: session.sessionId, workId: scope.workId,
      }, 'report')
      if (!live) continue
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
  return { live, recorded, uncertain: new Set() }
}

const ticketListAnswer = (
  args: Record<string, unknown>,
  scope: TicketWorkCodingScope,
  live: readonly TicketSession[],
  uncertain: ReadonlySet<TicketWorkSessionRole>,
  catalog?: ExecutorCodingModelCatalog,
  observed: readonly unknown[] = [],
): AgenticToolResult => ({
  inputSummary: summarizeToolInput(args),
  output: [
    `On this computer the ticket may use ${scope.codingAgents.map((agent) => CODING_AGENT_LABELS[agent])
      .join(', ')}, in these folders: ${scope.allowedRootNames.join(', ')}.`,
    ticketModelCatalogText(catalog, scope.codingAgents),
    ...(scope.isolated ? ['Only the isolated implementer is available. Review and merge happen outside this session.']
      : [TICKET_ROLE_GUIDANCE,
      'Remaining account allowance is unknown to this ticket. At start the computer chooses among the owner’s '
      + 'approved connections for the requested model and effort. Only connectionSelection "highest_comparable" '
      + 'confirms a comparison. "only_eligible" means one eligible route. "unknown" or an absent result means '
      + 'no ranking was established. Cost, duration and model listings cannot establish account allowance.']),
    ...(scope.modelCatalog ? [TICKET_MODEL_GUIDANCE] : [
      'Configured choices have unknown availability. '
        + codingChoiceGuidance({ agents: [...scope.codingAgents], ...scope.codingChoices }, scope.codingAgents),
    ]),
    ...[...uncertain].map(unconfirmedSession),
    live.length === 0
      ? uncertain.size ? '' : 'This ticket has no live coding session: start one with coding_session_start.'
      : `This ticket's coding session${live.length === 1 ? '' : 's'}: ${live
        .map((session) => `${session.sessionId} (${session.role}, ${session.status})`).join('; ')}. `
        + 'Use coding_session_send, with role "reviewer" for the review session.',
    ...(observed.length ? [`Measured session facts for this ticket (duration in milliseconds): ${JSON.stringify(observed)}`] : []),
  ].filter(Boolean).join('\n'),
  success: true,
})

/** What the record learns from one answer, in the same step. */
export const ticketWorkCodingObserver = (prisma: PrismaClient, scope: TicketWorkCodingScope,
  onDelivery?: DeliveryObservation) => async (
  toolName: CodingSessionToolName, args: Record<string, unknown>, body: Record<string, unknown>,
): Promise<DeliveryResult | void> => {
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId
    : toolName !== CODING_SESSION_TOOL_NAMES.start && typeof args.sessionId === 'string' ? args.sessionId : null
  if (toolName === CODING_SESSION_TOOL_NAMES.start && sessionId) {
    const role = args.role === 'reviewer' ? { role: 'reviewer' as const } : {}
    const live = await appendTicketWorkSession(prisma, {
      executorId: scope.executorId, agentId: scope.agentId, actorUserId: scope.actorUserId, contextId: scope.contextId,
      ...role, sessionId, workId: scope.workId,
      ...(typeof body.totalCostUsd === 'number' ? { totalCostUsd: body.totalCostUsd } : {}),
    })
    if (live && role.role && typeof args.deliveryReviewKey === 'string') {
      const key = args.deliveryReviewKey
      await prisma.$executeRaw`UPDATE agent_ticket_work SET delivery_receipt =
        jsonb_set(delivery_receipt, '{reviewSessionId}', to_jsonb(${sessionId}::text))
        WHERE id = ${scope.workId}::uuid AND status = 'active' AND delivery_receipt->>'reviewKey' = ${key}`
    }
    if (body.replayed !== true) {
      await writeTicketWorkCodingAudit(prisma, scope, { action: 'executor.coding_session.started', ...role, sessionId })
    }
    if (!live) return { success: false, output: 'This session is no longer active for the ticket.' }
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
      ...(scope.ticketQuestions && toolName === CODING_SESSION_TOOL_NAMES.wait && args.sessionId === sessionId
        && body.sessionId === sessionId ? { questions: questionsInTicketStatus(body) } : {}),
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
  localBindingAvailable?: (tx: Prisma.TransactionClient) => Promise<boolean>,
  delivery?: import('./ticket-work-delivery.js').DeliveryObservation,
): ExecutorCodingSessions => {
  let refreshed: ExecutorCodingModelCatalog | undefined
  const refusedChoices = new Map<TicketWorkSessionRole, Set<string>>()
  const execute: ExecutorCodingSessions['execute'] = async (toolName, rawArgs, providerToolCallId, hooks) => {
    const args = { ...rawArgs }
    const local = localBindingAvailable ? await localTicketSessions(prisma, scope, localBindingAvailable) : null
    if (localBindingAvailable && !local) return refusal(args, 'Ticket coding access is no longer available.')
    if (toolName === CODING_SESSION_TOOL_NAMES.wait && delivery && typeof args.sessionId === 'string'
      && (args.delivery === 'authorize_merge' || args.delivery === 'done')) {
      const work = await prisma.agentTicketWork.findUnique({ where: { id: scope.workId },
        select: { deliveryReceipt: true } })
      const { t3Review } = deliveryReceipt.parse(work?.deliveryReceipt ?? {})
      if (t3Review?.sessionId === args.sessionId) {
        const result = await delivery(args.sessionId, args.delivery, {})
        return result ? { ...result, inputSummary: summarizeToolInput(args) } : refusal(args, 'Delivery checks unavailable.')
      }
    }
    const review = toolName === CODING_SESSION_TOOL_NAMES.start ? args.role === 'reviewer'
      : typeof args.sessionId === 'string' ? await isTicketReviewer(prisma, scope, args.sessionId)
      : args.role === 'reviewer'
    const original = review ? null : await nativeTicketReceipt(prisma, scope)
    const receipt = toolName === CODING_SESSION_TOOL_NAMES.list && original?.kind === 'blocked' ? null : original
    if (receipt?.kind === 'blocked') {
      return refusal(args, 'Reconcile the original ticket writer before using another coding session.')
    }
    const sessionsForTicket = () => local ?? ticketSessions(prisma, scope, receipt)
    delete args.deliveryReviewKey
    if (TERMINAL_SESSION_TOOL_NAMES.has(toolName)) {
      return refusal(args, 'This ticket interface offers coding sessions; terminal sessions are unavailable.')
    }
    if (receipt && toolName === CODING_SESSION_TOOL_NAMES.start) {
      const key = receipt.requestKey
      return refusal(args, receipt.sessionId
        ? 'The original start ' + key + ' returned ' + receipt.sessionId + '. Use coding_session_list.'
        : 'The original start ' + key + ' is unresolved. Use coding_session_list to check the same command.')
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.list) {
      const { live, recorded, uncertain } = await sessionsForTicket()
      if (receipt && !live.some(item => item.sessionId === receipt.sessionId)) uncertain.add(receipt.role)
      if (!scope.modelCatalog) return ticketListAnswer(args, scope, live, uncertain)
      let catalog: ExecutorCodingModelCatalog | undefined
      const observed: unknown[] = []
      const turns = new Map<string, string>()
      const digest = scope.modelCatalog.configDigest
      const result = await base.execute(toolName, { managedOnly: true }, providerToolCallId, {
        ...hooks,
        onList: (body) => {
          catalog = freshExecutorCodingModelCatalog(body.modelCatalog, digest)
          if (!Array.isArray(body.sessions)) return
          for (const row of body.sessions) {
            if (!row || typeof row !== 'object' || !recorded.includes(row.sessionId)) continue
            const { sessionId, agent, model, effort, resolvedModel, lastTurnModel, connectionSelection,
              lastTurnDurationMs, lastTurnCostUsd } = row
            if (typeof lastTurnModel === 'string' && lastTurnModel.length > 0 && lastTurnModel.length <= 200
              && safeDevT3Field(lastTurnModel)) turns.set(sessionId, lastTurnModel)
            observed.push({ sessionId, agent, model, effort, resolvedModel, lastTurnModel,
              lastTurnDurationMs, lastTurnCostUsd,
              ...(['only_eligible', 'highest_comparable', 'unknown'].includes(connectionSelection)
                ? { connectionSelection } : {}) })
          }
        },
      })
      // Only evidence reported for a completed turn counts. The daemon does not report actual effort.
      if (result.success) for (const [session, model] of turns) {
        await prisma.$executeRaw`UPDATE dev_ticket_writers w SET observed = ${JSON.stringify({ model })}::jsonb
          FROM tasks t JOIN agent_ticket_work a ON a.task_id = t.id
          WHERE w.task_id = t.id AND w.work_id = a.id AND a.status = 'active' AND a.ended_at IS NULL
            AND w.agent_id = a.agent_id AND w.assignment_revision = t.assignment_revision
            AND w.generation = t.start_generation AND w.organization_id = ${scope.organizationId}::uuid
            AND w.work_id = ${scope.workId}::uuid AND w.machine_id = ${scope.executorId}::uuid
            AND w.session_id = ${session} AND w.source = 'native' AND w.released_at IS NULL AND w.withdrawn_at IS NULL`
      }
      refreshed = catalog
      const answer = ticketListAnswer(args, scope, live, uncertain, catalog, observed)
      return { ...answer, success: result.success,
        ...(result.correctable ? { correctable: result.correctable } : {}),
        ...(result.toolCallRecordId ? { toolCallRecordId: result.toolCallRecordId } : {}) }
    }
    const role = roleOf(args)
    if (toolName === CODING_SESSION_TOOL_NAMES.start) {
      if (!role || scope.isolated && role !== 'implementer') return refusal(args, ROLE_REFUSAL)
      if (role === 'reviewer' && scope.deliveryRequired && !scope.reviewer) {
        return refusal(args, 'This work requires a published delivery reviewer. Restore the AGENTS.md declaration and resume.')
      }
      if (role === 'reviewer' && scope.reviewer) {
        args.agent = scope.reviewer.provider
        args.model = scope.reviewer.model
      }
      const { live, uncertain } = await sessionsForTicket()
      if (uncertain.has(role)) return refusal(args, unconfirmedSession(role))
      const refused = startRefusal(args, scope, role, live)
      if (refused) return refusal(args, refused)
      const agent = typeof args.agent === 'string' && args.agent.trim() ? args.agent : scope.codingAgents[0]
      const key = JSON.stringify([agent, args.model || '', args.effort || ''])
      const earlier = refusedChoices.get(role)
      if (earlier && (earlier.size >= 2 || earlier.has(key))) {
        return refusal(args, earlier.size >= 2 ? 'Both starts were refused before sending work. Report the model access problem.'
          : 'That choice was refused before sending work. Retry only if another advertised choice satisfies the role instructions.')
      }
      const onModelRefused = () => {
        refreshed = undefined
        const choices = refusedChoices.get(role) ?? new Set<string>()
        choices.add(key)
        refusedChoices.set(role, choices)
      }
      const requestedModel = typeof args.model === 'string' ? args.model.trim() : undefined
      const designModel = 'Fable is reserved for the design specialist.'
      if (role === 'implementer' && isFableModel(requestedModel)) return refusal(args, designModel)
      if (role === 'implementer' && agent === 'claude' && !scope.modelCatalog
        && (!requestedModel || requestedModel === 'default')) {
        return refusal(args, 'Choose a specific approved Claude model for the ticket writer.')
      }
      if (scope.modelCatalog && (agent === 'claude' || agent === 'codex')) {
        const current = freshExecutorCodingModelCatalog(refreshed, scope.modelCatalog.configDigest)
        if (!current) return refusal(args, 'Read coding_session_list for current model choices before starting this role.')
        const provider = current.providers[agent]
        const choice = provider?.status === 'listed' ? provider.models.find(model =>
          requestedModel ? model.selectable && model.id === requestedModel : model.isDefault) : undefined
        if (role === 'implementer' && (isFableModel(choice?.id) || isFableModel(choice?.resolvedModel))) {
          return refusal(args, designModel)
        }
        if (role === 'implementer' && agent === 'claude' && choice?.id === 'default' && !choice.resolvedModel) {
          return refusal(args, 'Choose a specific approved Claude model for the ticket writer.')
        }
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
      if (scope.reviewer) {
        const prompt = await prepareTicketDeliveryReview(prisma, scope)
        if (!prompt) return refusal(args, 'First read the ticket PR from its connected GitHub repository.')
        return base.execute(toolName, { ...args, agent, role, deliveryReviewKey: prompt.key,
          task: `${args.task}\n\n${prompt.prompt}`,
          title: ticketWorkReviewTitle(scope.title) }, providerToolCallId, { ...hooks, onModelRefused })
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
    const sessions = await sessionsForTicket()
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
      if (!role || scope.isolated && role !== 'implementer') return refusal(args, ROLE_REFUSAL)
      const candidates = sessions.live.filter((session) => session.role === role)
      if (candidates.length === 0) {
        if (sessions.uncertain.has(role)) return refusal(args, unconfirmedSession(role))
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
        const prompt = await prepareTicketDeliveryReview(prisma, scope, String(args.sessionId))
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
  }
  return { ...base, execute }
}
