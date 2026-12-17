import { reconcileDevStart } from './dev-session-slots.js'
import { setTimeout as delay } from 'node:timers/promises'

import { Prisma, type ExecutorSessionStatus, type PrismaClient } from '@prisma/client'
import {
  ExecutorCommandReceiptSchema,
  AuthorizedActionContextSchema, matchesActorAuthorityReference, type AuthorizedActionContext,
  type ExecutorCommandReceipt,
} from '@nessie/schemas'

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
  if (!validTransition(command.state, receipt.state)) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.COMMAND_REPLAY,
      'Executor command receipt is stale or out of order.',
    )
  }
  // The images a result references were uploaded before it, as attachments of
  // this command; a reference to anything else names bytes Nessie never kept.
  const safeResult = receipt.state === 'result_acknowledged' && result
    ? await validateExecutorSessionResult(tx, encryptionSecret, executorId, command.id, result,
      preparedAdmission) : result
  if (receipt.state === 'result_acknowledged') await assertExecutorResultImagesKept(tx, command.id, safeResult)
  const occurredAt = new Date(receipt.occurredAt)
  await tx.executorCommand.update({
    where: { id: command.id },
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
  })
  if (receipt.state === 'result_acknowledged' && safeResult) {
    await reconcileDevStart(tx, executorId, command.id, safeResult)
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
  beforeStartOnly = false,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor-command:${commandId}`}, 0))
    `)
    await tx.executorCommand.updateMany({
      where: {
        id: commandId,
        state: { in: ['leased', 'accepted', 'started'] },
        ...(beforeStartOnly ? { startedAt: null } : {}),
      },
      data: { state: 'unknown_outcome' },
    })
    // The daemon must receive the server's started receipt before performing an
    // action. The outcome fence above prevents a delayed start after release.
    await tx.$executeRaw`WITH released AS (
      DELETE FROM dev_session_slots slot USING executor_commands command
      WHERE slot.command_id = ${commandId}::uuid AND slot.session_id = 't3-pending'
        AND command.id = slot.command_id AND command.state = 'unknown_outcome' AND command.started_at IS NULL
      RETURNING slot.command_id
    ) DELETE FROM dev_t3_launch_routes route USING released WHERE route.command_id = released.command_id`
  })
}

/** A signed heartbeat can retire commands whose waiting worker stopped before their deadline. */
export const expireUnstartedT3Commands = async (prisma: PrismaClient, executorId: string, now: Date) => {
  const commands = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT c.id FROM dev_session_slots slot JOIN executor_commands c ON c.id = slot.command_id
    WHERE slot.executor_id = ${executorId}::uuid AND slot.session_id = 't3-pending'
      AND c.payload_expires_at <= ${now} AND c.started_at IS NULL
      AND c.state IN ('leased', 'accepted', 'unknown_outcome')
    ORDER BY c.payload_expires_at LIMIT 32`
  for (const { id } of commands) await markExecutorCommandUnknownOutcome(prisma, id, true)
}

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
  await markExecutorCommandUnknownOutcome(prisma, commandId)
  return readExecutorCommandResult(prisma, encryptionSecret, commandId, reader)
}
