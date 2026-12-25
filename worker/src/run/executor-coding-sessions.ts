import type { PrismaClient } from '@prisma/client'
import { conversationDeliveryWhere } from '@nessie/db'
import {
  consumeExecutorPrivateSessionOwner,
  executorCodingSessionsAllowed,
  isLocalTicketAgent,
  localTicketCodingBindingAvailable,
  prepareExecutorPrivateSessionOwner,
} from '@nessie/executor-manage'
import { prepareSavedActorHumanAuthority } from '@nessie/runtime'
import {
  ExecutorCodingSessionsFactsSchema,
  TICKET_WORK_PURPOSE,
  TicketWorkKickoffMetadataSchema,
  type ExecutorCodingAgentName,
  type ExecutorCodingSessionsFacts,
} from '@nessie/schemas'
import type { ToolSchemaDescriptor } from '@nessie/runtime'

import {
  codingProgressLine,
  parseBridgeResult,
  presentCodingCall,
  presentCodingFailure,
  presentCodingWait,
} from './coding-session-presentation.js'
import {
  CODING_BRIDGE_TOOL,
  CODING_SESSION_TOOL_NAMES,
  codingBridgeArguments,
  codingChoiceRefusal,
  codingSessionDescriptors,
  type CodingSessionToolName,
} from './coding-session-tools.js'
import { runCodingSessionWait, type CodingWaitOutcome, type CodingWaitTiming } from './coding-session-wait.js'
import type { ExecutorCommandDispatchOptions, ExecutorCommandOutcome } from './executor-command-dispatch.js'
import { ExecutorUnknownOutcomeError } from './executor-command-timing.js'
import { coerceToolArgumentsToSchema } from './tool-argument-coercion.js'
import type { WatchState } from './tool-loop-detection.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'

/**
 * The first-class coding-session tools on top of the executor toolset's own
 * dispatch (docs/executor-protocol/host-coding-sessions.md → "The agent's
 * tools"). Every call here is an `mcp.call` to the bound revision's bridge,
 * made through the toolset exactly as `executor_mcp_call` would make it, so
 * the owner stamp, the disclosure stamp, the command TTL and the ToolCall row
 * are the toolset's and nothing here repeats them.
 */

/**
 * What the agent loop lends a coding tool: the drain signal, the
 * thought-process line of a wait, and when the run's own time enters its
 * wind-down, which a wait does not run past.
 */
export type CodingSessionHooks = {
  onProgress?: (toolName: string, line: string) => Promise<void>
  onList?: (body: Record<string, unknown>) => void
  onModelRefused?: () => void
  runWindDownAt?: number
  signal?: AbortSignal
}

export type ExecutorCodingSessions = {
  descriptors: ToolSchemaDescriptor[]
  /** The model-facing result of one call, shaped and framed. */
  execute: (
    toolName: CodingSessionToolName,
    args: Record<string, unknown>,
    providerToolCallId: string,
    hooks?: CodingSessionHooks,
  ) => Promise<AgenticToolResult>
  server: string
}

type OfferBinding = {
  executorId?: string
  originalOwnerGeneration?: string | null
  candidateHandleDigest?: string | null
  capabilityRevision?: { descriptor: unknown } | null
  executor?: { pairingOwnerUserId: string; scopeKind: 'private' | 'project' | 'organization' } | null
  id: string
  operationKey: string
}

/**
 * The rule the tools are offered by (§1): the run's `mcp.call` binding is to
 * a revision whose descriptor has the bridge's facts, the agent's policy
 * allows that call, the executor is private, and the binding's candidate was
 * made for its pairing owner. The API refuses the same call at dispatch
 * whatever the worker offers; this only decides what the model is told.
 */
export const codingSessionsOffer = async (
  prisma: PrismaClient,
  bindings: readonly OfferBinding[],
  mcpCallGranted: boolean,
  actorContext?: import('@nessie/schemas').AuthorizedActionContext,
  ticket?: { runId: string; workId: string; executorId: string } | null,
): Promise<{ bindingId: string; facts: ExecutorCodingSessionsFacts } | null> => {
  const binding = bindings.find((entry) => entry.operationKey === 'mcp.call')
  if (!binding || !mcpCallGranted || !binding.executor || !binding.candidateHandleDigest) return null
  const facts = ExecutorCodingSessionsFactsSchema.safeParse(
    (binding.capabilityRevision?.descriptor as { codingSessions?: unknown } | null | undefined)?.codingSessions,
  )
  if (!facts.success) return null
  if (isLocalTicketAgent(actorContext)) {
    if (!ticket || ticket.workId !== actorContext.actionContext.ticketWorkId
      || ticket.executorId !== binding.executorId) return null
    const available = await localTicketCodingBindingAvailable(prisma, actorContext,
      { ...ticket, bindingId: binding.id })
    return available ? { bindingId: binding.id, facts: facts.data } : null
  }
  const candidate = await prisma.executorAvailabilityCandidate.findUnique({
    where: { handleDigest: binding.candidateHandleDigest },
    select: { actorUserId: true },
  })
  if (!candidate || !actorContext || !binding.executorId) return null
  if (actorContext.actionContext.uoaIdentity) {
    const current = await prepareSavedActorHumanAuthority(actorContext, actorContext, { fresh: true })
    if (!current.actorContext) return null
    actorContext = current.actorContext
  }
  const receipt = await prepareExecutorPrivateSessionOwner(prisma, actorContext, binding.executorId)
  const original = await consumeExecutorPrivateSessionOwner(prisma, actorContext, binding.executorId, receipt)
  if (!original || original.generationId !== binding.originalOwnerGeneration
    || !executorCodingSessionsAllowed(binding.executor, candidate.actorUserId,
      { actor: actorContext, receipt, executorId: binding.executorId })) return null
  return { bindingId: binding.id, facts: facts.data }
}

/**
 * Why a wait stopped, as the loop detector reads it: an ended turn or a
 * session that failed or closed needs the model, which a second wait would
 * only report again — unless background tasks the agent left running may
 * start a turn of their own, which is worth waiting for; the person writing a
 * message that waits for the run, stopping it or its time running low ends the
 * turn; anything else — a steer the run reads next among it — was still
 * watching, and waiting again after reading the steer is the tool working.
 */
const watchStateOf = (outcome: CodingWaitOutcome, last: Record<string, unknown>): WatchState => {
  if (outcome === 'attention') {
    return typeof last.backgroundTasks === 'number' && last.backgroundTasks > 0 ? 'watching' : 'needs_model'
  }
  return outcome === 'person_wrote' || outcome === 'cancelled' || outcome === 'run_ending' ? 'end_turn' : 'watching'
}

export const createExecutorCodingSessions = (input: {
  /**
   * One `mcp.call` through the toolset's dispatch: its command expiring no
   * later than `expiresBy`, its ToolCall one step of `parentToolCallId`.
   */
  call: (
    toolName: CodingSessionToolName,
    args: Record<string, unknown>,
    providerToolCallId: string,
    options?: ExecutorCommandDispatchOptions,
  ) => Promise<ExecutorCommandOutcome>
  /** Ends a ToolCall row the call's own answer will not end. */
  endRecord: (toolCallRecordId: string, result: AgenticToolResult, durationMs: number) => Promise<void>
  /** Descriptors in place of the ordinary seven: a `ticket.work` run's (`ticket-work-coding-sessions.ts`). */
  descriptors?: ToolSchemaDescriptor[]
  facts: ExecutorCodingSessionsFacts
  liveModelCatalog?: boolean
  /** Appends team/project development.md and remembered corrections to coding_session_start tasks. */
  enrichStartTask?: (task: string) => Promise<string>
  /**
   * The machine the coding sessions run on: each answer names its session's
   * viewer path. Absent for a `ticket.work` run, whose thread is a project room.
   */
  executorId?: string
  /**
   * Every answer the bridge gives, before it is presented: a `ticket.work`
   * run writes what it learns onto its work record in the same step.
   */
  observe?: (
    toolName: CodingSessionToolName, args: Record<string, unknown>, body: Record<string, unknown>,
  ) => Promise<Pick<AgenticToolResult, 'success' | 'output'> | void>
  personWrote: (questionSessionId?: string) => Promise<boolean>
  /** Whether a steer this run takes is waiting; absent for a run that takes none (`CodingWaitInput`). */
  steeringWaiting?: () => Promise<boolean>
  stopRequested: () => Promise<boolean>
  /** A `ticket.work` run's answers: after a start or a send it ends its turn, and is woken. */
  ticket?: boolean
  timing?: CodingWaitTiming
}): ExecutorCodingSessions => {
  const server = input.facts.serverName
  // What this run has seen of each session: its turn, the last status a wait
  // ended on (to tell progress), and the turn a start or send still owes.
  const turns = new Map<string, number>()
  const lastSeen = new Map<string, string>()
  const owed = new Map<string, number>()

  const envelope = (toolName: CodingSessionToolName, args: Record<string, unknown>) => ({
    arguments: { ...codingBridgeArguments(toolName, args, input.facts),
      ...(input.ticket && input.facts.ticketQuestions && toolName === CODING_SESSION_TOOL_NAMES.wait
        ? { role: args.role ?? 'implementer' } : {}) },
    server,
    tool: input.ticket && input.facts.ticketQuestions && toolName === CODING_SESSION_TOOL_NAMES.wait
      ? 'session_question_status' : CODING_BRIDGE_TOOL[toolName],
  })

  const remember = (toolName: CodingSessionToolName, body: Record<string, unknown>): void => {
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : null
    if (toolName === CODING_SESSION_TOOL_NAMES.list && Array.isArray(body.sessions)) {
      for (const session of body.sessions as Array<Record<string, unknown>>) {
        if (typeof session.sessionId === 'string' && typeof session.turn === 'number') turns.set(session.sessionId, session.turn)
      }
    }
    if (!sessionId || body.replayed === true) return
    if (toolName === CODING_SESSION_TOOL_NAMES.start) owed.set(sessionId, 0)
    // A message to a working session folds into its running turn; to any
    // other it starts the next one, which is the answer a wait must see. The
    // send says the turn it was made at, so this holds in a run that never
    // read the session before — the usual one, a person's reply.
    if (toolName === CODING_SESSION_TOOL_NAMES.send) {
      if (typeof body.turn === 'number') turns.set(sessionId, body.turn)
      if (body.status !== 'working' && turns.has(sessionId)) owed.set(sessionId, turns.get(sessionId)!)
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.close) owed.delete(sessionId)
  }

  const once = async (
    toolName: CodingSessionToolName, args: Record<string, unknown>, providerToolCallId: string,
    hooks: CodingSessionHooks,
  ): Promise<AgenticToolResult> => {
    const effectiveArgs = toolName === CODING_SESSION_TOOL_NAMES.start
      && typeof args.task === 'string' && input.enrichStartTask
      ? { ...args, task: await input.enrichStartTask(args.task).catch(() => args.task as string) }
      : args
    const options = hooks.signal ? { signal: hooks.signal } : undefined
    const role = input.ticket && toolName === CODING_SESSION_TOOL_NAMES.start ? effectiveArgs.role : undefined
    const outcome = await input.call(toolName, envelope(toolName, effectiveArgs), providerToolCallId,
      role === 'reviewer' || role === 'implementer' ? { ...options, ticketStartRole: role } : options)
    if (outcome.kind === 'expired') throw new ExecutorUnknownOutcomeError(outcome.toolCallRecordId)
    const parsed = parseBridgeResult(outcome.result)
    if (toolName === CODING_SESSION_TOOL_NAMES.start && parsed.kind === 'bridge_error'
      && parsed.code === 'coding_session_model_unavailable') hooks.onModelRefused?.()
    let observation: Pick<AgenticToolResult, 'success' | 'output'> | void = undefined
    if (parsed.kind === 'answer') {
      if (toolName === CODING_SESSION_TOOL_NAMES.list) hooks.onList?.(parsed.body)
      remember(toolName, parsed.body)
      const addLink = (body: Record<string, unknown>): void => {
        if (input.executorId && typeof body.sessionId === 'string'
          && /^[0-9a-f-]{36}$/u.test(body.sessionId)) {
          body.viewPath = `/admin/computers/${input.executorId}/sessions/${body.sessionId}`
        }
      }
      addLink(parsed.body)
      if (Array.isArray(parsed.body.sessions)) {
        for (const session of parsed.body.sessions) {
          if (session && typeof session === 'object') addLink(session as Record<string, unknown>)
        }
      }
      observation = await input.observe?.(toolName, args, parsed.body)
    }
    if (toolName === CODING_SESSION_TOOL_NAMES.start && observation?.success === false) {
      return { ...observation, inputSummary: summarizeToolInput(args) }
    }
    const presented = presentCodingCall(toolName, parsed, outcome.result, { ticket: input.ticket === true })
    return {
      ...presented,
      ...(observation ? { success: observation.success, output: `${observation.output}\n\n${presented.output}` } : {}),
      inputSummary: summarizeToolInput(args),
    }
  }

  const wait = async (
    args: Record<string, unknown>, providerToolCallId: string, hooks: CodingSessionHooks,
  ): Promise<AgenticToolResult> => {
    const toolName = CODING_SESSION_TOOL_NAMES.wait
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
    const inputSummary = summarizeToolInput(args)
    const call = envelope(toolName, args)
    // The first read's row is the call's own, which the agent loop ends with
    // the digest; every later read's row names it as its parent, so the run's
    // tool-call views show the wait once, and is ended here as it answers.
    let firstRecordId: string | undefined
    const startedAt = Date.now()
    let waited: Awaited<ReturnType<typeof runCodingSessionWait>>
    try {
      waited = await runCodingSessionWait({
        ...(owed.has(sessionId) ? { awaitTurnAbove: owed.get(sessionId)! } : {}),
        ...(hooks.onProgress
          ? { onProgress: (body, activity) => hooks.onProgress!(toolName, codingProgressLine(body, activity)) }
          : {}),
        personWrote: () => input.personWrote(call.tool === 'session_question_status' ? sessionId : undefined),
        ...(input.steeringWaiting ? { steeringWaiting: input.steeringWaiting } : {}),
        poll: async (index, expiresBy) => {
          const pollStartedAt = Date.now()
          const outcome = index === 0
            ? await input.call(toolName, call, providerToolCallId, {
              expiresBy, ...(hooks.signal ? { signal: hooks.signal } : {}),
            })
            : await input.call(toolName, call, `${providerToolCallId}:poll-${index}`, {
              expiresBy, ...(hooks.signal ? { signal: hooks.signal } : {}),
              ...(firstRecordId ? { parentToolCallId: firstRecordId } : {}),
            })
          if (outcome.kind === 'expired') {
            const expiredId = outcome.toolCallRecordId
            if (index === 0) firstRecordId = expiredId
            // Its own TTL ran out: an unknown outcome like any command's.
            if (!outcome.capped) throw new ExecutorUnknownOutcomeError(expiredId)
            if (index > 0) {
              await input.endRecord(expiredId, { inputSummary, output: 'No answer before the wait ended.', success: false }, Date.now() - pollStartedAt)
            }
            return { kind: 'expired' }
          }
          const recordId = outcome.result.toolCallRecordId
          if (index === 0) firstRecordId = recordId
          else if (recordId) await input.endRecord(recordId, outcome.result, Date.now() - pollStartedAt)
          const parsed = parseBridgeResult(outcome.result)
          if (parsed.kind !== 'answer') return { kind: 'failed', result: presentCodingFailure(parsed, outcome.result) }
          if (typeof parsed.body.turn === 'number') turns.set(sessionId, parsed.body.turn)
          await input.observe?.(toolName, args, parsed.body)
          return { body: parsed.body, kind: 'answer' }
        },
        ...(hooks.runWindDownAt === undefined ? {} : { runWindDownAt: hooks.runWindDownAt }),
        ...(hooks.signal ? { signal: hooks.signal } : {}),
        stopRequested: input.stopRequested,
        ...(input.timing ? { timing: input.timing } : {}),
      })
    } catch (error) {
      // The row an unknown outcome names is the batch's to end; the call's own
      // row, when that is another, is nobody's but ours now.
      const thrown = error instanceof Error
        ? (error as Error & { toolCallRecordId?: unknown }).toolCallRecordId
        : undefined
      if (firstRecordId && firstRecordId !== thrown) {
        await input.endRecord(firstRecordId, { inputSummary, output: 'The wait stopped.', success: false }, Date.now() - startedAt)
          .catch(() => undefined)
      }
      throw error
    }
    const recordIdField = firstRecordId ? { toolCallRecordId: firstRecordId } : {}
    if (waited.kind === 'failed') return { ...waited.result, inputSummary, ...recordIdField }
    const { activity, last, outcome } = waited
    const signature = `${String(last.status)}|${String(last.turn)}`
    const progressed = activity.newEvents > 0 || lastSeen.get(sessionId) !== signature
    lastSeen.set(sessionId, signature)
    const expected = owed.get(sessionId)
    if (expected !== undefined && (outcome === 'attention' || outcome === 'window'
      || (typeof last.turn === 'number' && last.turn > expected))) owed.delete(sessionId)
    await hooks.onProgress?.(toolName, codingProgressLine(last, activity)).catch(() => undefined)
    return {
      inputSummary,
      output: presentCodingWait(waited, { ticket: input.ticket === true }),
      success: true,
      ...recordIdField,
      watch: { progressed, state: watchStateOf(outcome, last) },
    }
  }

  const descriptors = input.descriptors ?? codingSessionDescriptors(input.facts, input.liveModelCatalog)
  const schemaOf = new Map(descriptors.map((descriptor) => [descriptor.toolName, descriptor.inputSchema]))
  return {
    descriptors,
    execute: async (toolName, modelArgs, providerToolCallId, hooks = {}) => {
      // The builtins' rule, against the tool's own schema: `"4096"` for an
      // integer, an object sent as a JSON string.
      if (toolName === CODING_SESSION_TOOL_NAMES.answer && (!input.ticket || !schemaOf.has(toolName))) {
        return { success: false, inputSummary: '', output: 'Ticket question access is unavailable.' }
      }
      const args = coerceToolArgumentsToSchema(schemaOf.get(toolName), modelArgs)
      if (toolName === CODING_SESSION_TOOL_NAMES.start) {
        // A model or effort the chosen agent does not take is the model's to correct, before the machine is asked.
        const { agent } = codingBridgeArguments(toolName, args, input.facts) as { agent: ExecutorCodingAgentName }
        const refused = input.liveModelCatalog ? undefined : codingChoiceRefusal(input.facts, agent, args)
        if (refused) {
          return { correctable: true, inputSummary: summarizeToolInput(args), output: refused, success: false }
        }
      }
      return toolName === CODING_SESSION_TOOL_NAMES.wait && args.wait !== false
        ? wait(args, providerToolCallId, hooks)
        : once(toolName, args, providerToolCallId, hooks)
    },
    server,
  }
}

/**
 * The two questions a wait asks between reads, from the run's own rows: was
 * the run stopped, and has a person written to this agent in this
 * conversation since it began — a live chat message waiting for the run to
 * end (`RunThreadPendingMessage`), not a trigger's fire. A row older than the
 * run is not news: a drain that sends one message to a run of its own leaves
 * the rest pending, and they were there before this run was made.
 */
export const codingWaitRunChecks = (
  prisma: Pick<PrismaClient, 'run' | 'runThreadPendingMessage'>,
  input: {
    agentId: string
    runId: string
    /**
     * A `ticket.work` run's record: a wake for the same work pending behind
     * this run — a comment, a thread message, a moved ticket — is news the
     * way a person's message is, so the wait gives way to it too.
     */
    ticketWorkId?: string
  },
) => {
  let thread: Promise<{ createdAt: Date; principalUserId: string | null; threadId: string } | null> | undefined
  return {
    personWrote: async (questionSessionId?: string): Promise<boolean> => {
      thread ??= prisma.run.findUnique({
        where: { id: input.runId }, select: { createdAt: true, principalUserId: true, threadId: true },
      })
      const run = await thread
      if (!run) return false
      const where = {
        agentId: input.agentId,
        createdAt: { gt: run.createdAt },
        threadId: run.threadId,
        OR: [
          // A typed message names its own chat receipt; an older pending row names no trigger.
          { interactive: true, principalUserId: run.principalUserId, triggerId: null },
          { interactive: true, principalUserId: run.principalUserId,
            triggerDelivery: { is: conversationDeliveryWhere } },
          ...(input.ticketWorkId
            ? [{ actorContext: { path: ['actionContext', 'ticketWorkId'], equals: input.ticketWorkId } }]
            : []),
        ],
      }
      if (input.ticketWorkId && questionSessionId) {
        const pending = await prisma.runThreadPendingMessage.findMany({
          where,
          select: { interactive: true, actorContext: true, message: { select: { role: true, metadata: true } } },
        })
        return pending.some((row) => {
          if (row.interactive || row.message.role !== 'system') return true
          const actor = row.actorContext as { actionContext?: { purpose?: unknown; ticketWorkId?: unknown } } | null
          const metadata = row.message.metadata as { ticketWorkKickoff?: unknown } | null
          const kickoff = TicketWorkKickoffMetadataSchema.safeParse(metadata?.ticketWorkKickoff)
          if (actor?.actionContext?.purpose !== TICKET_WORK_PURPOSE
            || actor.actionContext.ticketWorkId !== input.ticketWorkId
            || !kickoff.success || kickoff.data.workId !== input.ticketWorkId) return true
          // The next read delivers this question. Any other event still interrupts the wait.
          return kickoff.data.events.some((event) => event.reason !== 'reminder'
            || !event.session?.questionId || event.session.sessionId !== questionSessionId)
        })
      }
      const pending = await prisma.runThreadPendingMessage.findFirst({ where, select: { seq: true } })
      return pending !== null
    },
    stopRequested: async (): Promise<boolean> => {
      const run = await prisma.run.findUnique({ where: { id: input.runId }, select: { cancelRequestedAt: true } })
      return run?.cancelRequestedAt != null
    },
  }
}
