import type { AuthorizedActionContext } from '@nessie/schemas'
import { randomUUID } from 'node:crypto'

import {
  assertExecutorCommandBindingCurrent,
  createExecutorCommand,
  executorCodingSessionOwnerKey,
  EXECUTOR_ERROR_CODES,
  ExecutorError,
  requestExecutorCommandCancellation,
  waitForExecutorCommandResult,
  type ExecutorCommandBindingFacts,
} from '@nessie/executor-manage'
import { EXECUTOR_COMMAND_CANCELLED_RESULT, type ExecutorProfile } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { prepareDerivedActorHumanAuthority } from '@nessie/runtime'

import { executorCommandTtlMs } from './executor-command-timing.js'
import { isCorrectableExecutorFailure } from './executor-correctable-failures.js'
import { HOST_OUTPUT_OPERATION_KEYS } from './executor-host-output.js'
import { deliveryReceipt, invalidateReview } from './ticket-work-delivery.js'
import { queueTicketReviewStatusRetry } from './ticket-review-status-retry.js'
import { summarizeToolInput } from './tool-util.js'
import type { AgenticToolResult } from './tools.js'
import { RunInterruption, runInterruptionOf } from './execute/run-control.js'
import { INTERRUPTED_CALL_OUTPUT } from './tool-call-guard.js'

/**
 * One executor command, from the binding check to its result: the ToolCall
 * row, the queue job, the encrypted command with its expiry, and the wait for
 * the daemon's answer. Every executor tool the model holds — the operations,
 * the local-apps pair, the coding-session tools on top of `mcp.call` — goes
 * through here.
 */

export const EXECUTOR_COMMAND_TOPIC = 'executor.command'

/** A long machine call must not leave the next call holding an expired UOA receipt. */
export const refreshExecutorCommandActor = async (
  actor?: AuthorizedActionContext,
): Promise<AuthorizedActionContext | undefined> => {
  if (!actor?.actionContext.uoaIdentity) return actor
  const prepared = await prepareDerivedActorHumanAuthority(actor, actor)
  if (!prepared.actorContext) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED,
      prepared.decision.status === 'unavailable'
        ? 'The original computer authorization could not be checked. No machine command was sent.'
        : 'The original computer authorization is no longer available. No machine command was sent.')
  }
  return prepared.actorContext
}

/** What a command is sent through: one of the run's bindings. */
export type ExecutorCommandTarget = {
  bindingId: string
  /** The reviewed coding-sessions bridge's server name, when the bound revision offers it. */
  codingSessionsServer: string | null
  operationKey: string
  sessionId: string | null
  sessionProfile: ExecutorProfile | null
}

/** What one executor command came to: its result, or its expiry with nobody seeing it finish. */
export type ExecutorCommandOutcome =
  | { kind: 'result'; result: AgenticToolResult }
  /** `capped`: the expiry was the caller's own deadline, shorter than the command's TTL. */
  | { capped: boolean; kind: 'expired'; toolCallRecordId: string }

/**
 * What dispatch answers for a terminal result: the raw document, verbatim.
 * Task Set search parses exactly this; the model sees it only after the agent
 * loop's presentation (`executor-result-presentation.ts`).
 */
export const executorDispatchResult = (document: Record<string, unknown>) => ({
  output: JSON.stringify(document),
  success: document.success === true,
  ...(isCorrectableExecutorFailure(document) ? { correctable: true as const } : {}),
})

/**
 * The command payload. A call to the bound revision's coding-sessions bridge
 * carries `owner` — the agent and the person the binding's candidate was made
 * for, and the work context when the binding pins one, never anything the
 * model sent — beside `runId`, under the argument digest, and no other call
 * ever does. The model reaches only `args`: an
 * `owner` it puts there is refused by the daemon's strict envelope, and
 * `_meta` inside `arguments` goes to the program as the program's own.
 */
const executorCommandPayload = (
  target: ExecutorCommandTarget,
  args: Record<string, unknown>,
  runId: string,
  binding: ExecutorCommandBindingFacts,
): Record<string, unknown> => {
  const bridgeCall = target.operationKey === 'mcp.call'
    && target.codingSessionsServer !== null
    && args.server === target.codingSessionsServer
  return { args, ...(bridgeCall ? { owner: binding.owner } : {}), runId }
}

export type ExecutorCommandDispatchOptions = {
  ticketStartRole?: 'implementer' | 'reviewer'
  ticketReview?: { key: string; previousKey?: string; generation: string }
  signal?: AbortSignal
  /** A deadline the command must expire by, when the caller's is shorter than its TTL. */
  expiresBy?: Date
  /**
   * The ToolCall this command is one step of — a wait's later reads name the
   * wait's own row — so the run's tool-call views show that call once.
   */
  parentToolCallId?: string
}

export type ExecutorCommandDispatch = (
  target: ExecutorCommandTarget,
  toolName: string,
  args: Record<string, unknown>,
  providerToolCallId: string,
  options?: ExecutorCommandDispatchOptions,
) => Promise<ExecutorCommandOutcome>

export const createExecutorCommandDispatch = (input: {
  actorContext?: AuthorizedActionContext
  agentId: string
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  prisma: PrismaClient
  /** Stamps the run's disclosure basis with the launch conversation. */
  recordHostOutput: () => void
  /**
   * The ToolCall each provider call's command is recorded under, set before
   * the command exists, so a backstop that gives up on a dispatch still names
   * the row it opened.
   */
  recordIdByProviderCall: Map<string, string>
  runId: string
}): ExecutorCommandDispatch => async (target, toolName, args, providerToolCallId, options = {}) => {
  const { encryptionSecret, prisma } = input
  options.signal?.throwIfAborted()
  // Before the command exists: whatever the program answers, a failure
  // included, is its output, and a catalog page is as much a read as a call.
  if (HOST_OUTPUT_OPERATION_KEYS.has(target.operationKey)) input.recordHostOutput()
  const startedAt = new Date()
  const commandId = randomUUID()
  const toolCallRecordId = randomUUID()
  input.recordIdByProviderCall.set(providerToolCallId, toolCallRecordId)
  // Re-admit the same captured person outside effect locks. A newer login or
  // another person's authority can never replace the binding's original source.
  const created = await refreshExecutorCommandActor(input.actorContext).then(actorContext =>
    prisma.$transaction(async (tx) => {
      const binding = await assertExecutorCommandBindingCurrent(tx, target.bindingId, {
        actorContext,
        // browser.open is the one transition that consumes its freshly
        // created pending session. Delivery still requires active, so a
        // queued command cannot reopen a stopped browser.
        allowPendingBrowserOpen: target.operationKey === 'browser.open',
        allowPendingCodingLaunch: target.operationKey === 'coding.launch',
        allowPendingCommandRun: target.operationKey === 'command.run',
      })
      if (binding.runId !== input.runId) throw new Error('Executor binding run mismatch.')
      if (binding.sessionId !== target.sessionId) throw new Error('Executor binding session mismatch.')
      if (
        target.operationKey === 'browser.open'
        || target.operationKey === 'coding.launch'
        || target.operationKey === 'command.run'
      ) {
        if (!binding.sessionId || !target.sessionProfile) {
          return { sessionUnavailable: target.sessionProfile ?? 'workspace_sandbox' as const }
        }
        const activated = await tx.executorSession.updateMany({
          where: {
            executorId: binding.executorId,
            id: binding.sessionId,
            profile: target.sessionProfile,
            runId: input.runId,
            status: 'pending',
          },
          data: { status: 'active' },
        })
        if (activated.count !== 1) return { sessionUnavailable: target.sessionProfile }
      }
      if (
        target.operationKey === 'browser.observe'
        || target.operationKey === 'browser.act'
        || (target.sessionProfile === 'workspace_sandbox' && target.operationKey === 'workspace.review')
        || (target.sessionProfile === 'coding_session' && (
          target.operationKey === 'coding.observe' || target.operationKey === 'workspace.review'
        ))
      ) {
        if (!binding.sessionId || !target.sessionProfile) {
          return { sessionUnavailable: target.sessionProfile ?? 'workspace_sandbox' as const }
        }
        const active = await tx.executorSession.findFirst({
          where: {
            executorId: binding.executorId,
            id: binding.sessionId,
            profile: target.sessionProfile,
            runId: input.runId,
            status: target.sessionProfile === 'coding_session'
              ? { in: ['active', 'attention'] }
              : 'active',
          },
          select: { id: true },
        })
        if (!active) return { sessionUnavailable: target.sessionProfile }
      }
      if (target.operationKey === 'sandbox.stop' && binding.sessionId) {
        await tx.executorSession.updateMany({
          where: {
            executorId: binding.executorId,
            id: binding.sessionId,
            ...(target.sessionProfile ? { profile: target.sessionProfile } : {}),
            runId: input.runId,
            status: { in: ['pending', 'active', 'attention', 'detached'] },
          },
          data: { status: 'stopped' },
        })
      }
      const toolCall = await tx.toolCall.create({
        data: {
          id: toolCallRecordId,
          agentId: input.agentId,
          inputSummary: summarizeToolInput(args),
          runId: input.runId,
          startedAt,
          toolName,
          executorBindingId: target.bindingId,
          ...(options.parentToolCallId ? { parentToolCallId: options.parentToolCallId } : {}),
        },
        select: { id: true },
      })
      const queueJob = await tx.queueJob.create({
        data: {
          idempotencyKey: `executor-command:${input.runId}:${providerToolCallId}`,
          payload: { commandId },
          status: 'pending',
          topic: EXECUTOR_COMMAND_TOPIC,
        },
        select: { id: true },
      })
      const ttlExpiry = new Date(startedAt.getTime() + executorCommandTtlMs(target.operationKey))
      const capped = options.expiresBy !== undefined && options.expiresBy < ttlExpiry
      const expiresAt = capped ? options.expiresBy! : ttlExpiry
      await createExecutorCommand(tx, {
        actorContext,
        bindingId: target.bindingId,
        commandId,
        encryptionSecret,
        expiresAt,
        payload: executorCommandPayload(target, args, input.runId, binding),
        ticketStartRole: options.ticketStartRole, ticketReview: options.ticketReview,
        queueJobId: queueJob.id,
        toolCallId: toolCall.id,
      })
      if (toolName === 'coding_session_wait' && target.operationKey === 'mcp.call') {
        await queueTicketReviewStatusRetry(tx, { actor: actorContext, executorId: binding.executorId,
          ownerKey: executorCodingSessionOwnerKey(binding.executorId, binding.owner),
          runId: input.runId, commandId, args })
      }
      // Only the winning reviewer may replace the challenge in the prompt handed to the Computer.
      if (options.ticketReview && actorContext?.actionContext.ticketWorkId) {
        const workId = actorContext.actionContext.ticketWorkId
        const work = await tx.agentTicketWork.findUniqueOrThrow({
          where: { id: workId }, select: { deliveryReceipt: true },
        })
        const receipt = deliveryReceipt.parse(work.deliveryReceipt ?? {})
        if (receipt.generation !== options.ticketReview.generation
          || receipt.reviewKey !== options.ticketReview.previousKey) {
          throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'The pull request or review request changed before dispatch.')
        }
        invalidateReview(receipt, options.ticketReview.key)
        await tx.agentTicketWork.update({ where: { id: workId }, data: { deliveryReceipt: receipt } })
      }
      return { capped, expiresAt, toolCallId: toolCall.id }
    })).catch((error: unknown) => {
    // An authorization refusal before dispatch rolled back the command transaction.
    // Its measured execution is known; it must not become unknown usage that
    // blocks every later tool. Ambiguous database/transport failures still throw.
    if (error instanceof ExecutorError) {
      return { refused: { code: error.code, message: error.message, success: false } }
    }
    throw error
  })
  if ('refused' in created) {
    return { kind: 'result', result: { inputSummary: summarizeToolInput(args), ...executorDispatchResult(created.refused) } }
  }
  if ('sessionUnavailable' in created) {
    return {
      kind: 'result',
      result: {
        inputSummary: summarizeToolInput(args),
        output: created.sessionUnavailable === 'coding_session'
          ? 'The coding session is no longer available for this run.'
          : 'The browser session is no longer available for this run.',
        success: false,
      },
    }
  }
  // The tool guard already freed the run when it aborts this signal. Persist
  // the request independently; neither Stop nor Pause waits for a receipt.
  let cancellation: Promise<void> | undefined
  const cancel = (): void => {
    cancellation ??= requestExecutorCommandCancellation(prisma, commandId).catch((error: unknown) => {
      console.error('Executor command cancellation could not be recorded:', commandId, error)
    })
  }
  options.signal?.addEventListener('abort', cancel, { once: true })
  let result: Record<string, unknown> | null
  let interruption: RunInterruption | null = null
  try {
    // Abort may have happened while the creation transaction was committing.
    if (options.signal?.aborted) cancel()
    result = await waitForExecutorCommandResult(prisma, encryptionSecret, commandId, created.expiresAt,
      options.signal, input.actorContext)
    if (result?.code === EXECUTOR_COMMAND_CANCELLED_RESULT.code) {
      // The API can recover Stop/Pause before the worker's one-second watch
      // fires. That receipt is still an interruption, not a completed failed
      // tool, retained evidence, or an unknown spending liability.
      const flags = await prisma.run.findUnique({ where: { id: input.runId },
        select: { cancelRequestedAt: true, pauseRequestedAt: true } })
      if (flags?.cancelRequestedAt) throw new RunInterruption('stop')
      if (flags?.pauseRequestedAt) throw new RunInterruption('pause')
    }
  } catch (error) {
    interruption = runInterruptionOf(options.signal, error)
    throw error
  } finally {
    options.signal?.removeEventListener('abort', cancel)
    await cancellation
    interruption ??= runInterruptionOf(options.signal)
    if (interruption) {
      // A nested catalog page or wait read has its own ToolCall, which the
      // enclosing tool's guard cannot see. End every dispatched row once.
      await prisma.toolCall.updateMany({
        where: { id: created.toolCallId, runId: input.runId, endedAt: null },
        data: { durationMs: Date.now() - startedAt.getTime(), endedAt: new Date(),
          outputPreview: INTERRUPTED_CALL_OUTPUT[interruption.kind], success: false },
      })
    }
  }
  if (!result) return { capped: created.capped, kind: 'expired', toolCallRecordId: created.toolCallId }
  return {
    kind: 'result',
    result: {
      inputSummary: summarizeToolInput(args), ...executorDispatchResult(result), toolCallRecordId: created.toolCallId,
    },
  }
}
