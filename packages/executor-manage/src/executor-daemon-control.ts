import type { PrismaClient } from '@prisma/client'
import type { ExecutorCommandEnvelope, ExecutorCommandCancellationTarget, ExecutorDaemonCommandPollResponse } from '@nessie/schemas'
import { pollExecutorCommandCancellation } from './executor-command-cancellation.js'

import {
  pollExecutorCommandInTransaction, prepareExecutorCommandAuthorizationRead,
} from './executor-commands.js'
import {
  recordExecutorCommandReceiptInTransaction,
} from './executor-command-results.js'
import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'

type DaemonControlIdentity = {
  connectionEpoch: string
  executorId: string
  signature: string
}

type DaemonPollInput = DaemonControlIdentity & { activeCommand?: ExecutorCommandCancellationTarget; observedAt: string }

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
): Promise<ExecutorCommandEnvelope | null> => {
  const authorization = await prepareExecutorCommandAuthorizationRead(prisma, input.executorId, now)
  return authorizeExecutorDaemonControlCall(prisma, {
    ...input,
    payload: {
      connectionEpoch: input.connectionEpoch,
      executorId: input.executorId,
      observedAt: input.observedAt,
    },
    type: 'poll',
  },
  (tx) => pollExecutorCommandInTransaction(tx, encryptionSecret, input.executorId, authorization, now),
  now)
}

/** Optional active-command polls opt in to cancellation without changing an old daemon's response. */
export const pollAuthorizedExecutorControl = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  input: DaemonPollInput,
  now = new Date(),
): Promise<ExecutorDaemonCommandPollResponse> => {
  if (!input.activeCommand) {
    return { command: await pollAuthorizedExecutorCommand(prisma, encryptionSecret, input, now) }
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
