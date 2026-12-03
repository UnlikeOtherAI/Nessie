import { setTimeout as delay } from 'node:timers/promises'

import { Prisma, type ExecutorSessionStatus, type PrismaClient } from '@prisma/client'
import {
  ExecutorCommandReceiptSchema,
  AuthorizedActionContextSchema, matchesActorAuthorityReference, type AuthorizedActionContext,
  type ExecutorCommandReceipt,
} from '@nessie/schemas'

import { ambiguousStartDigests } from './local-ticket-start-outcome.js'
import { reportedExecutorCodingSessions } from '@nessie/db'
import { reconcileReportedTicketStarts } from './local-ticket-start-report.js'
import { assertExecutorResultImagesKept } from './executor-command-attachments.js'
import {
  decryptExecutorCommandJson,
  encryptExecutorCommandJson,
  executorCommandDigest,
} from './executor-command-codec.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { admitExecutorSessionStart, type PreparedExecutorSessionStartAdmission } from './executor-private-session-admission.js'
import { validateExecutorSessionResult } from './executor-session-result-authority.js'
import { WITHHELD_EXECUTOR_SESSION_RESULT } from './executor-session-result-authority.js'
import { prepareSavedActorHumanAuthority } from '@nessie/runtime'
import { verifyExecutorSessionCommandAuthority } from './executor-session-command-authority.js'
import { lockExecutorMutation } from './executor-access-mutations.js'
import { clearPendingReviewerReport, readPendingReviewerReport } from './ticket-work-pending-reviewer-report.js'

const MAX_RESULT_BYTES = 65_536

const checkResult = (
  receipt: ExecutorCommandReceipt,
  result: Record<string, unknown> | undefined,
): string | null => {
  if (receipt.state !== 'result_acknowledged') return null
  const encoded = JSON.stringify(result)
  if (
    !result
    || Object.keys(result).length === 0
    || !encoded
    || Buffer.byteLength(encoded, 'utf8') > MAX_RESULT_BYTES
  ) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.COMMAND_RESULT_INVALID,
      'Executor result is invalid or exceeds its configured limit.',
    )
  }
  const resultDigest = executorCommandDigest(result)
  if (receipt.resultDigest !== resultDigest) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.COMMAND_RESULT_INVALID,
      'Executor result digest does not match the receipt.',
    )
  }
  return resultDigest
}

const validTransition = (
  current: 'leased' | 'accepted' | 'started' | 'result_acknowledged' | 'unknown_outcome',
  next: ExecutorCommandReceipt['state'],
): boolean => (
  (current === 'leased' && next === 'accepted')
  || (current === 'accepted' && next === 'started')
  || (current === 'started' && next === 'result_acknowledged')
  || (current === 'unknown_outcome' && next === 'result_acknowledged')
)

/** Receipts are monotonic and idempotent only when their terminal digest agrees. */
export const recordExecutorCommandReceiptInTransaction = async (
  tx: Prisma.TransactionClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  executorId: string,
  receiptInput: unknown,
  result: Record<string, unknown> | undefined,
  preparedAdmission?: PreparedExecutorSessionStartAdmission | null,
): Promise<void> => {
  const receipt = ExecutorCommandReceiptSchema.parse(receiptInput)
  const resultDigest = checkResult(receipt, result)
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`executor-command:${receipt.commandId}`}, 0))
  `)
  const command = await tx.executorCommand.findUnique({
    where: { id: receipt.commandId },
    include: {
      binding: {
        select: {
          executorId: true,
          operationKey: true,
          ticketWorkId: true,
          codingSessionOwnerKey: true,
          sessionId: true,
          session: { select: { profile: true } },
        },
      },
    },
  })
  if (!command || command.binding.executorId !== executorId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Executor command is unavailable.')
  }
  if (command.state === receipt.state) {
    if (
      receipt.state === 'result_acknowledged'
      && (!resultDigest || command.resultDigest !== resultDigest)
    ) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.COMMAND_REPLAY,
        'A completed executor command cannot receive a different result.',
      )
    }
    if (receipt.state === 'result_acknowledged' && result) {
      const safe = await validateExecutorSessionResult(tx, encryptionSecret, executorId, command.id,
        result, preparedAdmission)
      await admitExecutorSessionStart(tx, encryptionSecret, executorId, command.id, safe, preparedAdmission)
    }
    return
  }
  const unstarted = command.ticketStartRole && command.state === 'unknown_outcome' && !command.startedAt
  if (!validTransition(command.state, receipt.state) || (unstarted && result?.success === true)) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.COMMAND_REPLAY,
      'Executor command receipt is stale or out of order.',
    )
  }
  const reviewerAck = receipt.state === 'result_acknowledged' && command.ticketStartRole === 'reviewer'
    && command.ticketReviewKey && command.binding.ticketWorkId
  const ambiguousStart = command.ticketStartRole && command.startedAt && receipt.state === 'result_acknowledged'
    && resultDigest && ambiguousStartDigests.includes(resultDigest)
  if (reviewerAck || ambiguousStart) await lockExecutorMutation(tx, executorId)
  const pendingReview = reviewerAck ? await readPendingReviewerReport(tx, reviewerAck, executorId,
    command.id, command.binding.codingSessionOwnerKey) : undefined
  // The images a result references were uploaded before it, as attachments of
  // this command; a reference to anything else names bytes Nessie never kept.
  const safeResult = receipt.state === 'result_acknowledged' && result
    ? await validateExecutorSessionResult(tx, encryptionSecret, executorId, command.id, result,
      preparedAdmission, pendingReview) : result
  if (receipt.state === 'result_acknowledged') await assertExecutorResultImagesKept(tx, command.id, safeResult)
  const occurredAt = new Date(receipt.occurredAt)
  if (reviewerAck && pendingReview && !ambiguousStart) await clearPendingReviewerReport(tx, reviewerAck, command.id)
  // The expiry fence may have committed after this receipt was read. A stale started
  // transition must never authorize the daemon to launch after the role became available.
  await tx.executorCommand.update({
    where: { id: command.id, state: command.state },
    data: {
      ...(receipt.state === 'accepted' ? { acceptedAt: occurredAt } : {}),
      ...(receipt.state === 'started' ? { startedAt: occurredAt } : {}),
      ...(receipt.state === 'result_acknowledged'
        ? {
            acknowledgedAt: occurredAt,
            resultCiphertext: encryptExecutorCommandJson(encryptionSecret, safeResult),
            resultDigest,
          }
        : {}),
      state: receipt.state,
    },
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.COMMAND_REPLAY, 'Executor command receipt was fenced before it committed.')
    }
    throw error
  })
  if (ambiguousStart && !pendingReview?.conflicted) {
    // A signed report can reach the server before the interrupted journal acknowledges its unknown result.
    const machine = await tx.executor.findUnique({ where: { id: executorId }, select: { localMcp: true } })
    const rows = reportedExecutorCodingSessions(machine?.localMcp)
    const retainsCurrent = pendingReview && rows.some(row => row.localStartCommandId === command.id
      && row.sessionId === pendingReview.sessionId && row.ownerKey === pendingReview.ownerKey
      && row.status === pendingReview.status && row.turn === pendingReview.turn)
    await reconcileReportedTicketStarts(tx, encryptionSecret, executorId,
      pendingReview && !retainsCurrent ? [pendingReview] : rows, { commandId: command.id, pendingReview })
  }
  if (receipt.state === 'result_acknowledged' && safeResult) {
    await admitExecutorSessionStart(tx, encryptionSecret, executorId, command.id, safeResult, preparedAdmission)
  }
  let terminalSessionState: 'attention' | 'failed' | 'stopped' | null = null
  const sessionId = command.binding.sessionId
  if (receipt.state === 'result_acknowledged' && sessionId) {
    if (command.binding.operationKey === 'sandbox.stop') {
      terminalSessionState = 'stopped'
    } else if (
      (
        command.binding.operationKey === 'browser.open'
        || command.binding.operationKey === 'browser.observe'
        || command.binding.operationKey === 'browser.act'
      )
      && result?.success !== true
    ) {
      terminalSessionState = 'failed'
    } else if (
      command.binding.session?.profile === 'coding_session'
      && command.binding.operationKey === 'coding.launch'
      && result?.success !== true
    ) {
      terminalSessionState = 'failed'
    } else if (
      command.binding.session?.profile === 'coding_session'
      && command.binding.operationKey === 'coding.observe'
      && result?.success === true
      && result.lifecycle === 'exited'
    ) {
      terminalSessionState = 'attention'
    }
  }
  if (terminalSessionState && sessionId) {
    const eligibleStatuses: ExecutorSessionStatus[] = terminalSessionState === 'stopped'
      ? ['pending', 'active', 'attention', 'detached']
      : terminalSessionState === 'attention'
        ? ['active']
        : ['pending', 'active']
    await tx.executorSession.updateMany({
      where: {
        executorId,
        id: sessionId,
        status: { in: eligibleStatuses },
      },
      data: { status: terminalSessionState },
    })
  }
}

export const recordExecutorCommandReceipt = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  executorId: string,
  receiptInput: unknown,
  result: Record<string, unknown> | undefined,
): Promise<void> => prisma.$transaction(
  (tx) => recordExecutorCommandReceiptInTransaction(
    tx,
    encryptionSecret,
    executorId,
    receiptInput,
    result,
  ),
)

export const readExecutorCommandResult = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  commandId: string,
  reader?: AuthorizedActionContext,
): Promise<Record<string, unknown> | null> => {
  const command = await prisma.executorCommand.findUnique({
    where: { id: commandId },
    select: { resultCiphertext: true, state: true, deliveryPayloadCiphertext: true,
      humanAuthority: true, bindingId: true,
      binding: { select: { executorId: true, originalOwnerGeneration: true, operationKey: true } } },
  })
  if (command?.state !== 'result_acknowledged' || !command.resultCiphertext) return null
  if (!command.deliveryPayloadCiphertext && command.binding.originalOwnerGeneration && command.binding.operationKey === 'mcp.call') {
    return WITHHELD_EXECUTOR_SESSION_RESULT
  }
  if (command.deliveryPayloadCiphertext) {
    const payload = decryptExecutorCommandJson(encryptionSecret, command.deliveryPayloadCiphertext)
    if (payload.codingSessionAuthority !== undefined) {
      const origin = AuthorizedActionContextSchema.safeParse(command.humanAuthority)
      if (!reader || !origin.success || !matchesActorAuthorityReference(origin.data, reader)) {
        return WITHHELD_EXECUTOR_SESSION_RESULT
      }
      const fresh = await prepareSavedActorHumanAuthority(reader, origin.data, { fresh: true })
      if (!fresh.actorContext) return WITHHELD_EXECUTOR_SESSION_RESULT
      return prisma.$transaction(async tx => {
        try {
          await lockExecutorMutation(tx, command.binding.executorId)
          await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_commands WHERE id = ${commandId}::uuid FOR SHARE`)
          const current = await tx.executorCommand.findUnique({ where: { id: commandId } })
          if (!current || current.cancelRequestedAt || current.resultCiphertext !== command.resultCiphertext) {
            return WITHHELD_EXECUTOR_SESSION_RESULT
          }
          const scope = await verifyExecutorSessionCommandAuthority(tx, command.bindingId, commandId,
            payload, fresh.actorContext)
          if (!scope) return WITHHELD_EXECUTOR_SESSION_RESULT
          return decryptExecutorCommandJson(encryptionSecret, command.resultCiphertext!)
        } catch { return WITHHELD_EXECUTOR_SESSION_RESULT }
      })
    }
  }
  return decryptExecutorCommandJson(encryptionSecret, command.resultCiphertext)
}

/**
 * A waiting worker never converts silence into success. The state is durable so
 * a later operator can distinguish "not known" from a rejected command.
 */
export const markExecutorCommandUnknownOutcome = async (
  prisma: PrismaClient,
  commandId: string,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor-command:${commandId}`}, 0))
    `)
    await tx.executorCommand.updateMany({
      where: {
        id: commandId,
        state: { in: ['leased', 'accepted', 'started'] },
      },
      data: { state: 'unknown_outcome' },
    })
  })
}

const readResultOrMarkUnknownOutcome = async (
  prisma: PrismaClient,
  commandId: string,
): Promise<void> => prisma.$transaction(async (tx) => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`executor-command:${commandId}`}, 0))
  `)
  await tx.executorCommand.updateMany({
    where: {
      id: commandId,
      state: { in: ['leased', 'accepted', 'started'] },
    },
    data: { state: 'unknown_outcome' },
  })
})

export const waitForExecutorCommandResult = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  commandId: string,
  expiresAt: Date,
  signal?: AbortSignal,
  reader?: AuthorizedActionContext,
): Promise<Record<string, unknown> | null> => {
  while (new Date() < expiresAt) {
    signal?.throwIfAborted()
    const result = await readExecutorCommandResult(prisma, encryptionSecret, commandId, reader)
    if (result) return result
    await delay(250, undefined, { signal })
  }
  signal?.throwIfAborted()
  await readResultOrMarkUnknownOutcome(prisma, commandId)
  return readExecutorCommandResult(prisma, encryptionSecret, commandId, reader)
}
