import type { PrismaClient } from '@prisma/client'
import type {
  ExecutorCommandEnvelope, ExecutorCommandCancellationTarget, ExecutorDaemonLegacyCommandPollResponse,
} from '@nessie/schemas'
import { pollExecutorCommandCancellation } from './executor-command-cancellation.js'

import {
  pollExecutorCommandInTransaction,
} from './executor-commands.js'
import {
  recordExecutorCommandReceiptInTransaction,
} from './executor-command-results.js'
import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { readExecutorCommandAuthority, prepareExecutorCommandAuthority,
  type ExecutorCommandAuthorityDeps } from './executor-command-authority.js'

import { prepareExecutorSessionStartAdmission } from './executor-private-session-admission.js'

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

/** Optional active-command polls opt in to cancellation without changing an old daemon's response. */
export const pollAuthorizedExecutorControl = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  input: DaemonPollInput,
  now = new Date(),
  deps: ExecutorCommandAuthorityDeps = {},
): Promise<ExecutorDaemonLegacyCommandPollResponse> => {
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
  deps: ExecutorCommandAuthorityDeps = {},
): Promise<void> => {
  const control = {
    connectionEpoch: input.connectionEpoch, executorId: input.executorId,
    observedAt: input.receipt.occurredAt,
    payload: { connectionEpoch: input.connectionEpoch, executorId: input.executorId, receipt: input.receipt },
    signature: input.signature, type: 'receipt' as const,
  }
  await authorizeExecutorDaemonControlCall(prisma, control, async () => undefined, now)
  const prepared = input.receipt.state === 'result_acknowledged'
    ? await prepareExecutorSessionStartAdmission(
      prisma, input.executorId, input.receipt.commandId, deps.humanAuthority) : null
  await authorizeExecutorDaemonControlCall(prisma, control,
    tx => recordExecutorCommandReceiptInTransaction(tx, encryptionSecret, input.executorId,
      input.receipt, input.result, prepared), now)
}
