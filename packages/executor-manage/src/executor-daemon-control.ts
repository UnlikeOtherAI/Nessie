import type { PrismaClient } from '@prisma/client'
import type { ExecutorCommandEnvelope, ExecutorCommandCancellationTarget, ExecutorDaemonCommandPollResponse } from '@nessie/schemas'
import { pollExecutorCommandCancellation } from './executor-command-cancellation.js'

import {
  pollExecutorCommandInTransaction,
} from './executor-commands.js'
import {
  recordExecutorCommandReceiptInTransaction,
} from './executor-command-results.js'
import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { pollAuthorizedExecutorConcurrent, type ExecutorConcurrentPollInput } from './executor-concurrent-poll.js'
import { readExecutorCommandAuthority, prepareExecutorCommandAuthority,
  type ExecutorCommandAuthorityDeps } from './executor-command-authority.js'

type DaemonControlIdentity = {
  connectionEpoch: string
  executorId: string
  signature: string
}

type DaemonPollInput = DaemonControlIdentity & { activeCommand?: ExecutorCommandCancellationTarget; observedAt: string }
  & Partial<Omit<ExecutorConcurrentPollInput, keyof DaemonControlIdentity | 'observedAt'>>

type DaemonReceiptInput = DaemonControlIdentity & {
  receipt: {
    commandId: string
    occurredAt: string
    resultDigest?: string
    state: 'accepted' | 'started' | 'result_acknowledged'
  }
  result?: Record<string, unknown>
}

export const pollAuthorizedExecutorCommand = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  input: DaemonPollInput,
  now = new Date(),
  deps: ExecutorCommandAuthorityDeps = {},
): Promise<ExecutorCommandEnvelope | null> => {
  const startedAt = Date.now()
  const control = {
    ...input,
    payload: {
      connectionEpoch: input.connectionEpoch,
      executorId: input.executorId,
      observedAt: input.observedAt,
    },
    type: 'poll' as const,
  }
  const command = await authorizeExecutorDaemonControlCall(prisma, control,
    tx => readExecutorCommandAuthority(tx, input.executorId, now), now)
  if (!command) return null
  const prepared = await prepareExecutorCommandAuthority(command, deps.humanAuthority)
  if (!prepared) return null
  const preparedAt = new Date(now.getTime() + Date.now() - startedAt)
  return authorizeExecutorDaemonControlCall(prisma, control,
    tx => pollExecutorCommandInTransaction(tx, encryptionSecret, input.executorId, preparedAt, prepared), preparedAt)
}

/**
 * The command poll in all three shapes: a concurrent daemon's
 * (`concurrency: 1`, `docs/sessions-and-concurrency.md`), and the
 * one-command poll every daemon has sent, with or without the active command
 * whose cancellation it asks about. An old daemon's answer never changes.
 */
export const pollAuthorizedExecutorControl = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  input: DaemonPollInput,
  now = new Date(),
  deps: ExecutorCommandAuthorityDeps = {},
): Promise<ExecutorDaemonCommandPollResponse> => {
  if (input.concurrency !== undefined) {
    if (!input.capacity || !input.activeCommands) throw new Error('A concurrent poll sends capacity and activeCommands.')
    return pollAuthorizedExecutorConcurrent(prisma, encryptionSecret, {
      ...input, activeCommands: input.activeCommands, capacity: input.capacity, concurrency: input.concurrency,
    }, now, deps)
  }
  if (!input.activeCommand) {
    return { command: await pollAuthorizedExecutorCommand(prisma, encryptionSecret, input, now, deps) }
  }
  return authorizeExecutorDaemonControlCall(prisma, {
    ...input,
    payload: {
      activeCommand: input.activeCommand,
      connectionEpoch: input.connectionEpoch,
      executorId: input.executorId,
      observedAt: input.observedAt,
    },
    type: 'cancel',
  }, async (tx) => ({
    cancellation: await pollExecutorCommandCancellation(tx, input.executorId, input.activeCommand!),
    command: null,
  }), now)
}

export const recordAuthorizedExecutorCommandReceipt = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  input: DaemonReceiptInput,
  now = new Date(),
): Promise<void> => authorizeExecutorDaemonControlCall(
  prisma,
  {
    connectionEpoch: input.connectionEpoch,
    executorId: input.executorId,
    observedAt: input.receipt.occurredAt,
    payload: {
      connectionEpoch: input.connectionEpoch,
      executorId: input.executorId,
      receipt: input.receipt,
    },
    signature: input.signature,
    type: 'receipt',
  },
  (tx) => recordExecutorCommandReceiptInTransaction(
    tx,
    encryptionSecret,
    input.executorId,
    input.receipt,
    input.result,
  ),
  now,
)
