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

export type LocalInferenceHostSocketStatus = 'active' | 'withdrawn_draining' | 'closed'

/**
 * Classify whether an open host socket may remain connected.
 *
 * Revoked hosts and superseded epochs close immediately. A withdrawn `local_cli`
 * engine increments `connectionEpoch` by 1 while setting `cliWithdrawnAt` so no
 * new socket can connect and no new work can be admitted, while its already-open
 * socket stays open in `withdrawn_draining` state so in-flight attempts can
 * finish and deliver `result` or `termination` receipts (matching
 * `executorLocalInferenceDaemonStillAuthorized`). Once re-offered
 * (`cliWithdrawnAt` cleared) or advanced again, the old socket closes.
 */
export const classifyLocalInferenceHostSocket = (
  row: {
    revokedAt?: Date | null
    connectionEpoch?: number
    role?: string | null
    cliWithdrawnAt?: Date | null
  } | null | undefined,
  sessionEpoch: number | undefined,
): LocalInferenceHostSocketStatus => {
  if (!row || row.revokedAt != null) return 'closed'
  if (sessionEpoch === undefined || row.connectionEpoch === undefined || row.connectionEpoch === sessionEpoch) {
    return row.role === 'local_cli' && row.cliWithdrawnAt != null ? 'withdrawn_draining' : 'active'
  }
  if (
    row.role === 'local_cli'
    && row.cliWithdrawnAt != null
    && row.connectionEpoch === sessionEpoch + 1
  ) {
    return 'withdrawn_draining'
  }
  return 'closed'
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
  if (authorization.executorConnectionEpoch === null) {
    return (await tx.localInferenceHost.findFirst({
      where: {
        id: authorization.host.id,
        revokedAt: null,
        connectionEpoch: authorization.host.connectionEpoch,
      },
      select: { id: true },
    })) !== null
  }
  const executor = await currentExecutor(tx, authorization.host)
  if (executor === null || executor.activeConnectionEpoch.toString() !== authorization.executorConnectionEpoch) {
    return false
  }
  // A withdrawn local_cli engine advanced its epoch so the old socket takes no
  // new work, while receipts of what it already ran still settle — unless the
  // host itself has been revoked.
  if (authorization.host.role === 'local_cli' && (purpose === 'result' || purpose === 'termination')) {
    return (await tx.localInferenceHost.findFirst({
      where: { id: authorization.host.id, revokedAt: null },
      select: { id: true },
    })) !== null
  }
  return (await tx.localInferenceHost.findFirst({
    where: {
      id: authorization.host.id,
      revokedAt: null,
      ...(authorization.host.role === 'local_cli' ? { cliWithdrawnAt: null } : {}),
      connectionEpoch: authorization.host.connectionEpoch,
    },
    select: { id: true },
  })) !== null
}
