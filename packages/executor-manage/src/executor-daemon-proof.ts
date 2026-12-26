import { createPublicKey, verify } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { ExecutorSignedDescriptor } from '@nessie/schemas'
import { canonicalExecutorPayload } from './executor-canonical-json.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

const machineKey = (encoded: string) => {
  try {
    const decoded = Buffer.from(encoded, 'base64url')
    return createPublicKey({
      format: 'der',
      // Enrollment stores the compact raw Ed25519 public key. Accepting an
      // SPKI wrapper as well keeps this verifier compatible with the earlier
      // internal test fixture, but the paired database representation is the
      // 32-byte form and is always wrapped before Node parses it.
      key: decoded.length === 32
        ? Buffer.concat([ED25519_SPKI_PREFIX, decoded])
        : decoded,
      type: 'spki',
    })
  } catch {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.DAEMON_PROOF_INVALID,
      'Executor machine key is invalid.',
    )
  }
}

/**
 * The signed domains of an authenticated daemon control call. Each is its own
 * domain so that no call can be replayed as another: an image upload
 * (`attachment`) is not a receipt, and a receipt is not a poll.
 */
export type ExecutorDaemonControlType =
  | 't3_operations'
  | 't3_effect_authority'
  | 't3_native_execution'
  | 't3_receipt'
  | 't3_catalog'
  | 'session_view'
  | 'session_authority'
  | 'attachment'
  | 'browser_cookie_import.poll'
  | 'browser_cookie_import.upload'
  | 'local_inference.host'
  /** A Claude Code or Codex engine offered or withdrawn (executor docs/local-cli-engines.md). */
  | 'local_inference.cli_host'
  | 'chatgpt.challenge'
  | 'chatgpt.delegate'
  | 'chatgpt.disconnect'
  | 'poll'
  | 'cancel'
  | 'receipt'
  /**
   * Every folder-sync request (docs/standards/folder-sync.md → "Wire"); its
   * signed `operation` keeps one from being replayed as another.
   */
  | 'sync'
  | 'retained_import'

export const verifyExecutorDaemonSignature = (
  machinePublicKey: string,
  /** `teams` proves one entry of the connectionless team-names read (`executor-team-entries.ts`). */
  domain: ExecutorDaemonControlType | 'claim' | 'heartbeat' | 'teams',
  payload: Record<string, unknown>,
  signature: string,
): boolean => {
  try {
    return verify(
      null,
      Buffer.from(canonicalExecutorPayload(`nessie.executor.daemon.${domain}.v1`, payload)),
      machineKey(machinePublicKey),
      Buffer.from(signature, 'base64url'),
    )
  } catch {
    return false
  }
}

/** The capability descriptor is signed directly by the paired machine key. */
export const verifyExecutorDescriptorSignature = (
  machinePublicKey: string,
  descriptor: ExecutorSignedDescriptor,
): boolean => {
  try {
    return verify(
      null,
      Buffer.from(canonicalExecutorPayload('nessie.executor.descriptor.v1', descriptor.descriptor)),
      machineKey(machinePublicKey),
      Buffer.from(descriptor.signature, 'base64url'),
    )
  } catch {
    return false
  }
}

export const lockExecutorConnection = async (
  tx: Prisma.TransactionClient,
  executorId: string,
): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`executor:${executorId}`}, 0))
  `)
}

export const requireDaemonExecutor = async (
  tx: Prisma.TransactionClient,
  executorId: string,
  includeSessionFeed = false,
) => {
  const executor = await tx.executor.findUnique({
    where: { id: executorId },
    select: {
      activeConnectionEpoch: true,
      scopeKind: true,
      id: true,
      lastSeenAt: true,
      localMcpObservedAt: true,
      builderellaObservedAt: true,
      t3LocalBridgeObservedAt: true,
      t3LocalBridgeEnvironmentId: true,
      t3ConnectObservedAt: true,
      t3ConnectHost: true,
      t3SessionFeed: includeSessionFeed && {
        select: { executorId: true, key: true, digest: true, ciphertext: true, snapshotRefreshedAt: true,
          teamId: true, ownerId: true, requestedUntil: true,
          organizeId: true, organizeExpiresAt: true, organizeRequest: true, organizeResult: true },
      },
      pairingOwnerUserId: true,
      organizationId: true,
      devPausedAt: true,
      devPausedUntil: true,
      devSettings: true,
      removedAt: true,
      monitorObservedAt: true,
      monitorRequestedUntil: true,
      machinePublicKey: true,
      ownerPausedAt: true,
      status: true,
    },
  })
  if (
    !executor
    || !executor.machinePublicKey
    || executor.status === 'pending_pairing'
    || executor.status === 'revoked'
  ) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Executor is unavailable.')
  }
  return { ...executor, machinePublicKey: executor.machinePublicKey as string }
}
