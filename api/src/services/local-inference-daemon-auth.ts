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
  /** Set while a `local_cli` engine is not offered; such a host takes no socket. */
  cliWithdrawnAt?: Date | null
  personalDelegationId: string | null
  personalProfileId: string | null
  personalTeamId: string | null
  revokedAt: Date | null
  transport: 'desktop' | 'executor'
}

export type LocalInferenceDaemonAuthorization = {
  executorConnectionEpoch: string | null
  host: LocalInferenceHostRecord
  machinePublicKey: string
  personalAuthority?: ExecutorPersonalDaemonAuthority | ExecutorPersonalReceiptAuthority
}

/** Renew a live personal proof for the retained socket identity, never a replacement host's identity. */
export const refreshLocalInferenceDaemonAuthorization = async (
  prisma: PrismaClient, authorization: LocalInferenceDaemonAuthorization,
  options: { config?: NessieConfig; humanAuthority?: HumanAuthorityAdmission },
): Promise<LocalInferenceDaemonAuthorization | null> => {
  if (authorization.personalAuthority?.kind !== 'personal_live') return authorization
  if (!options.config || !authorization.executorConnectionEpoch) return null
  const personalAuthority = await authorizeExecutorPersonalDaemon(prisma, authorization.host,
    { executorConnectionEpoch: authorization.executorConnectionEpoch }, options.config,
    { humanAuthority: options.humanAuthority })
  return personalAuthority ? { ...authorization, personalAuthority } : null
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
      removedAt: null,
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
      cliWithdrawnAt: true,
      personalDelegationId: true,
      personalProfileId: true,
      personalTeamId: true,
      revokedAt: true,
      transport: true,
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
  // A Claude Code or Codex engine authenticates exactly like an executor
  // local-weights host, and only while its computer offers it.
  if (host.role !== undefined && host.role !== 'local_weights' && host.role !== 'local_cli') return null
  if (host.role === 'local_cli' && (host.transport !== 'executor' || host.cliWithdrawnAt)) return null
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

/** Recheck the retained host identity as well as its parent inside every write transaction. */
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
  const host = authorization.host
  const receipt = host.role === 'local_cli' && (purpose === 'result' || purpose === 'termination')
  const current = await tx.localInferenceHost.findFirst({ where: {
    id: host.id, organizationId: host.organizationId, custodianUserId: host.custodianUserId,
    transport: host.transport, role: host.role, executorId: host.executorId,
    publicKey: host.publicKey, publicKeyFingerprint: host.publicKeyFingerprint, revokedAt: null,
    ...(!receipt ? { connectionEpoch: host.connectionEpoch,
      ...(host.role === 'local_cli' ? { cliWithdrawnAt: null } : {}) } : {}),
  }, select: { id: true } })
  if (!current) return false
  if (host.transport === 'desktop') return authorization.executorConnectionEpoch === null
  const executor = await currentExecutor(tx, authorization.host)
  return executor !== null && executor.activeConnectionEpoch.toString() === authorization.executorConnectionEpoch
    && executor.machinePublicKey === authorization.machinePublicKey
}
