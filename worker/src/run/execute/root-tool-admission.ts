import type { PrismaClient } from '@prisma/client'
import { reserveRootToolCall, settleRootToolCall } from '@nessie/team-admin'
import { rethrowRootBudgetAdmission } from './root-budget-retry.js'
import { runInterruptionOf } from './run-control.js'
import { invocationExecutionOf, startRootInvocationLease } from './root-invocation-lease.js'
import { RootToolOutcomeUnknownError } from '../tool-execution-errors.js'
import { unknownOutcomeMessage } from './tool-effect-ledger.js'

/** One pre-effect allowance/deadline/settlement path shared by main and inline tools. */
export const runRootBudgetedTool = async <T>(prisma: PrismaClient, input: {
  rootRunId: string; runId: string; toolCallId: string; child?: boolean; toolName?: string;
  activeMs?: number; orchestration?: boolean; signal?: AbortSignal
  /**
   * The tool's usage is fully known even when it throws: a built-in with no
   * effect outside Nessie spends one tool call and the time measured here.
   */
  knownUsageOnFailure?: boolean
  /** The call only reads (`toolCallOnlyReads`), so one whose answer was lost is made again. */
  onlyReads?: boolean
}, work: (signal: AbortSignal, expiresBy?: Date) => Promise<T>): Promise<T> => {
  input.signal?.throwIfAborted()
  const execution = invocationExecutionOf(input.runId)
  const { toolName, knownUsageOnFailure, onlyReads, ...admission } = input
  const owned = { ...admission, execution }
  const reservation = await reserveRootToolCall(prisma, owned).catch(rethrowRootBudgetAdmission)
  if (reservation.replay && reservation.orchestration && input.orchestration && execution) {
    const receipt = await prisma.runInvocation.findUnique({ where: { id: reservation.reservationId } })
    if (receipt?.rootRunId === input.rootRunId && receipt.runId === input.runId
      && receipt.kind === 'tool' && receipt.orchestration && receipt.state === 'confirmed'
      && await prisma.taskEvent.findFirst({ where: { eventType: 'run.local_usage_reconciled',
        task: { runId: input.runId }, payload: { path: ['reservationIds'],
          array_contains: [reservation.reservationId] } }, select: { id: true } })) {
      // Resume the same durable inline worker, rather than dispatching a new effect.
      // Its nested requests/tools retain their own admission and replay protection.
      input.signal?.throwIfAborted()
      return work(input.signal ?? new AbortController().signal)
    }
  }
  // A read has no effect to duplicate. It spends the reservation the stopped
  // execution made, which keeps the state that takeover gave it.
  if (reservation.replay && onlyReads && !reservation.orchestration) {
    input.signal?.throwIfAborted()
    return work(input.signal ?? new AbortController().signal)
  }
  // Cached effect-ledger outcomes return before this boundary. A duplicate reservation
  // alone never proves that repeating the operation is free or safe after a crash.
  if (reservation.replay) throw new RootToolOutcomeUnknownError(unknownOutcomeMessage(toolName ?? 'this tool'))
  const controller = new AbortController()
  const forwardAbort = () => controller.abort(input.signal?.reason)
  input.signal?.addEventListener('abort', forwardAbort, { once: true })
  // Reservation awaits database locks; cancellation may already have happened while waiting.
  if (input.signal?.aborted) forwardAbort()
  const expiresBy = reservation.orchestration || reservation.maxActiveMs === undefined
    ? undefined : new Date(Date.now() + reservation.maxActiveMs)
  const timer = expiresBy ? setTimeout(() => controller.abort(new Error('Shared root tool active-time limit reached')),
    reservation.maxActiveMs) : null
  let rejectAbort: () => void = () => undefined
  const abort = new Promise<never>((_resolve, reject) => {
    rejectAbort = () => reject(controller.signal.reason ?? new Error('Tool execution aborted'))
    controller.signal.addEventListener('abort', rejectAbort, { once: true })
  })
  const stopLease = startRootInvocationLease(prisma, reservation.reservationId, execution)
  let pendingStarted = false
  const startedAt = Date.now()
  try {
    controller.signal.throwIfAborted()
    const pending = work(controller.signal, expiresBy)
    pendingStarted = true
    void pending.finally(stopLease).catch(() => undefined)
    const result = await Promise.race([pending, abort])
    controller.signal.throwIfAborted()
    await settleRootToolCall(prisma, { ...owned, status: 'confirmed',
      activeMs: reservation.orchestration ? 0 : Date.now() - startedAt })
    return result
  } catch (error) {
    // An inline orchestrator spends exactly its one outer tool call. Nested
    // inference and effects have their own reservations, including unknown
    // liabilities. A person's Stop or Pause ended the call on purpose: its time
    // is known to here. A built-in read that failed (a working-context page, a
    // catalogue load) cost its one call and its time, both known here. Any
    // other failure keeps its full reservation as unknown liability, which is
    // metering only and never refuses a later call. Whether its effect
    // happened stays the effect ledger's question (`tool-effect-ledger.ts`).
    const interrupted = runInterruptionOf(controller.signal, error) !== null
    await settleRootToolCall(prisma, { ...owned,
      status: reservation.orchestration || interrupted || knownUsageOnFailure ? 'confirmed' : 'unknown',
      activeMs: reservation.orchestration ? 0 : Date.now() - startedAt })
    throw error
  } finally {
    if (!pendingStarted) stopLease()
    if (timer) clearTimeout(timer)
    input.signal?.removeEventListener('abort', forwardAbort)
    controller.signal.removeEventListener('abort', rejectAbort)
  }
}
