import type { HumanAuthorityAdmission } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { authorizeExecutorPersonalDaemon, executorPersonalDaemonStillAuthorized,
  type ExecutorPersonalDaemonAuthority } from './executor-personal-daemon-auth.js'
import { authorizeExecutorPersonalReceipt, executorPersonalReceiptStillAuthorized,
  type ExecutorPersonalReceiptAuthority, type PersonalReceiptInput } from './executor-personal-receipt-auth.js'

type LocalInferenceHostRecord = {
  connectionEpoch: number
  custodianUserId: string
  executorId: string | null
  id: string
  organizationId: string
  publicKey: string | null
  publicKeyFingerprint: string | null
  role: string
  personalDelegationId: string | null
  personalProfileId: string | null
  personalTeamId: string | null
  revokedAt: Date | null
  transport: 'desktop' | 'executor'
  withdrawnAt: Date | null
}

export type LocalInferenceDaemonAuthorization = {
  executorConnectionEpoch: string | null
  host: LocalInferenceHostRecord
  machinePublicKey: string
  personalAuthority?: ExecutorPersonalDaemonAuthority | ExecutorPersonalReceiptAuthority
}

type ExecutorConnection = {
  activeConnectionEpoch: bigint
  id: string
  machinePublicKey: string
}

type LocalInferenceDatabase = PrismaClient | Prisma.TransactionClient

const currentExecutor = async (
  prisma: LocalInferenceDatabase,
  host: LocalInferenceHostRecord,
): Promise<ExecutorConnection | null> => {
  if (!host.executorId) return null
  return prisma.executor.findFirst({
    where: {
      id: host.executorId,
      machinePublicKey: { not: null },
      organizationId: host.organizationId,
      pairingOwnerUserId: host.custodianUserId,
      status: 'online',
    },
    select: { activeConnectionEpoch: true, id: true, machinePublicKey: true },
  }) as Promise<ExecutorConnection | null>
}

/**
 * Resolve the only key that may authenticate a host. Desktop hosts own their
 * exact native key; executor hosts borrow the current paired executor key and
 * additionally have to name its active daemon epoch. There is no fallback
 * between the two authority shapes.
 */
export const authorizeLocalInferenceDaemon = async (
  prisma: PrismaClient,
  input: {
    executorConnectionEpoch?: string
    hostId: string
    organizationId: string
    connectionEpoch?: string
    purpose?: string
  },
  options?: { config: NessieConfig; humanAuthority?: HumanAuthorityAdmission; receipt?: PersonalReceiptInput },
): Promise<LocalInferenceDaemonAuthorization | null> => {
  const host = await prisma.localInferenceHost.findFirst({
    where: { id: input.hostId, organizationId: input.organizationId,
      ...(options?.receipt ? {} : { revokedAt: null }) },
    select: {
      connectionEpoch: true,
      custodianUserId: true,
      executorId: true,
      id: true,
      organizationId: true,
      publicKey: true,
      publicKeyFingerprint: true,
      role: true,
      personalDelegationId: true,
      personalProfileId: true,
      personalTeamId: true,
      revokedAt: true,
      transport: true,
      withdrawnAt: true,
    },
  })
  if (!host) return null
  if (!options?.receipt && input.connectionEpoch !== undefined
    && input.connectionEpoch !== String(host.connectionEpoch)) return null
  if (host.role === 'chatgpt') {
    if (!options?.config || !host.publicKey) return null
    const personalAuthority = options.receipt
      ? await authorizeExecutorPersonalReceipt(prisma, host, input, options.receipt)
      : await authorizeExecutorPersonalDaemon(prisma, host, input, options.config,
        { humanAuthority: options.humanAuthority })
    return personalAuthority ? { executorConnectionEpoch: personalAuthority.parentConnectionEpoch,
      host, machinePublicKey: host.publicKey, personalAuthority } : null
  }
  if (host.revokedAt) return null
  // Claude Code or Codex on the computer (`local_cli`) authenticates exactly as
  // its local-weights sibling does, with the computer's key and live epoch.
  if (host.role !== undefined && host.role !== 'local_weights' && host.role !== 'local_cli') return null
  // An engine its owner turned off on the computer takes no new connection or
  // work; a receipt for work it already finished is still accepted.
  if (host.withdrawnAt && !options?.receipt) return null
  if (host.transport === 'desktop') {
    if (host.executorId !== null || !host.publicKey || input.executorConnectionEpoch !== undefined) return null
    return { executorConnectionEpoch: null, host, machinePublicKey: host.publicKey }
  }
  // The SQL transport-authority constraint makes this shape mandatory too;
  // keeping the check at the reader protects old/partially migrated rows.
  if (host.transport !== 'executor' || host.publicKey !== null || !host.executorId) return null
  const executor = await currentExecutor(prisma, host)
  if (!executor || input.executorConnectionEpoch !== executor.activeConnectionEpoch.toString()) return null
  return {
    executorConnectionEpoch: executor.activeConnectionEpoch.toString(),
    host,
    machinePublicKey: executor.machinePublicKey,
  }
}

/** Recheck the executor fence inside any local-inference write transaction. */
export const executorLocalInferenceDaemonStillAuthorized = async (
  tx: Prisma.TransactionClient,
  authorization: LocalInferenceDaemonAuthorization,
  purpose?: string,
): Promise<boolean> => {
  if (authorization.personalAuthority) {
    if (authorization.personalAuthority.kind === 'personal_receipt') {
      return executorPersonalReceiptStillAuthorized(tx, authorization.host, authorization.personalAuthority, purpose)
    }
    return executorPersonalDaemonStillAuthorized(tx, authorization.host, authorization.personalAuthority)
  }
  if (authorization.executorConnectionEpoch === null) return true
  const executor = await currentExecutor(tx, authorization.host)
  return executor !== null
    && executor.activeConnectionEpoch.toString() === authorization.executorConnectionEpoch
}
