import { reportedExecutorCodingSessions } from '@nessie/db'
import { reconcileReportedTicketStarts } from './local-ticket-start-report.js'
import { rememberPendingReviewerReport } from './ticket-work-pending-reviewer-report.js'
import { lockExecutorConnection, requireDaemonExecutor, verifyExecutorDaemonSignature,
  verifyExecutorDescriptorSignature, type ExecutorDaemonControlType } from './executor-daemon-proof.js'
export { verifyExecutorDaemonSignature, verifyExecutorDescriptorSignature } from './executor-daemon-proof.js'
export type { ExecutorDaemonControlType } from './executor-daemon-proof.js'
import { prepareExecutorMonitorHeartbeat } from './executor-monitor.js'
import { applyExecutorCapabilityUpdate } from './executor-capability-update.js'
import type { ExecutorLeaseRef } from './executor-conversation-lease.js'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  ExecutorLocalMcpReportSchema,
  ExecutorPlatformFactsSchema,
  type ExecutorMonitorSnapshot,
  type ExecutorSoftwareStatus,
  type ExecutorLocalMcpReport,
  type FolderSyncHeartbeatSummary,
  type ExecutorSignedDescriptor,
} from '@nessie/schemas'

import { canonicalExecutorPayload } from './executor-canonical-json.js'
import { takeExecutorCodingSessionClosesInTransaction } from './executor-coding-session-closes.js'
import { enforceTicketWorkLimitsInTransaction } from './executor-standing-policy-limits.js'
import { recordTicketWorkHeartbeatCostsInTransaction } from './ticket-work-heartbeat-costs.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import {
  EXECUTOR_HEARTBEAT_FRESHNESS_MS,
  expireStaleExecutorHeartbeats,
} from './executor-liveness.js'
import {
  enqueueTicketWorkForMachineInTransaction,
  executorWasOffline,
  intakeTicketWorkHeartbeatInTransaction,
  withLastKnownCodingSessions,
} from './ticket-work-session-intake.js'

const codingBridge = (report: ExecutorLocalMcpReport | undefined) =>
  report?.find(row => row.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)

/** Heartbeats may repeat the last discovery sweep. Only a later sweep can change its result. */
const prepareHeartbeatMcp = (previous: { localMcp: unknown; localMcpObservedAt: Date | null } | null,
  incoming: ExecutorLocalMcpReport | undefined, envelopeAt: Date) => {
  if (!incoming || (previous?.localMcpObservedAt && envelopeAt < previous.localMcpObservedAt)) return {}
  const next = codingBridge(incoming)
  if (next?.codingSessions === undefined) {
    return { stored: withLastKnownCodingSessions(previous?.localMcp, incoming), accepted: incoming }
  }
  const last = codingBridge(ExecutorLocalMcpReportSchema.safeParse(previous?.localMcp).data)
  const scanAt = Date.parse(next.observedAt)
  // If the bridge disappeared, a scan taken before that report cannot reintroduce it.
  const lastScanAt = last?.codingSessions === undefined
    ? previous?.localMcpObservedAt?.getTime() ?? -Infinity : Date.parse(last.observedAt)
  const owners = new Map(next.codingSessions.map(row => [row.sessionId, row.ownerKey]))
  const consistentOwners = next.codingSessions.every(row => owners.get(row.sessionId) === row.ownerKey)
  const repeated = scanAt === lastScanAt && next.codingSessionsVerifiedComplete === last?.codingSessionsVerifiedComplete
    && isDeepStrictEqual(next.codingSessions, last?.codingSessions)
  if (consistentOwners && scanAt <= +envelopeAt && (scanAt > lastScanAt || repeated)) {
    return { stored: incoming, accepted: incoming }
  }
  // Keep the prior scan and let other servers update. No coding consumer receives the rejected rows.
  return { stored: incoming.flatMap(row => row === next ? (last ? [last] : []) : [row]) }
}

const challengeHash = (challenge: string): string =>
  `sha256:${createHash('sha256').update(challenge).digest('hex')}`

/**
 * Persist the opaque, signed challenge only for an already paired executor.
 * Treating every other id identically prevents this public endpoint from
 * becoming an executor-enumeration oracle.
 */
export const recordExecutorDaemonChallenge = async (
  prisma: PrismaClient,
  input: { challenge: string; executorId: string; expiresAt: Date },
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await lockExecutorConnection(tx, input.executorId)
    const executor = await tx.executor.findUnique({
      where: { id: input.executorId },
      select: { id: true, machinePublicKey: true, status: true },
    })
    if (
      !executor
      || !executor.machinePublicKey
      || executor.status === 'pending_pairing'
      || executor.status === 'revoked'
    ) return
    const now = new Date()
    await tx.executorDaemonChallenge.deleteMany({
      where: {
        executorId: executor.id,
        OR: [{ expiresAt: { lte: now } }, { consumedAt: null }],
      },
    })
    await tx.executorDaemonChallenge.create({
      data: {
        executorId: executor.id,
        challengeHash: challengeHash(input.challenge),
        expiresAt: input.expiresAt,
      },
    })
  })
}

export const claimExecutorConnection = async (
  prisma: PrismaClient,
  input: { challenge: string; executorId: string; signature: string },
): Promise<{ connectionEpoch: string; status: string;
  sessionPairingSource?: import('@nessie/schemas').ExecutorSessionPairingSource }> => prisma.$transaction(async (tx) => {
  await lockExecutorConnection(tx, input.executorId)
  const executor = await requireDaemonExecutor(tx, input.executorId)
  if (!verifyExecutorDaemonSignature(
    executor.machinePublicKey,
    'claim',
    { challenge: input.challenge, executorId: executor.id },
    input.signature,
  )) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.DAEMON_PROOF_INVALID, 'Executor proof is invalid.')
  }
  const consumedChallenge = await tx.executorDaemonChallenge.updateMany({
    where: {
      executorId: executor.id,
      challengeHash: challengeHash(input.challenge),
      consumedAt: null,
      expiresAt: { gt: new Date() },
    },
    data: { consumedAt: new Date() },
  })
  if (consumedChallenge.count !== 1) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.DAEMON_CHALLENGE_INVALID,
      'Executor challenge is invalid or has already been used.',
    )
  }
  const claimedAt = new Date()
  const updated = await tx.executor.update({
    where: { id: executor.id },
    data: {
      activeConnectionEpoch: { increment: 1 },
      lastSeenAt: claimedAt,
      status: executor.status === 'offline' ? 'online' : executor.status,
      statusDetail: executor.status === 'offline'
        ? 'Authenticated executor daemon connected.'
        : executor.status === 'paused'
          ? 'Executor is paused while the daemon is connected.'
          : undefined,
    },
    select: { activeConnectionEpoch: true, status: true },
  })
  // A machine back online resumes the ticket work waiting for it and takes queued work.
  if (updated.status === 'online') {
    await enqueueTicketWorkForMachineInTransaction(tx, {
      cameOnline: executorWasOffline(executor, claimedAt), executorId: executor.id, now: claimedAt,
    })
  }
  const sessionPairingSource = await executorSessionPairingSource(tx, executor.id)
  return { connectionEpoch: updated.activeConnectionEpoch.toString(), status: updated.status,
    ...(sessionPairingSource ? { sessionPairingSource } : {}) }
})

/**
 * A heartbeat stores the daemon's local-MCP report and answers with the
 * coding sessions it must close (`codingSessionClose`, absent when there are
 * none): the report it carried settles the requests it shows done first.
 */
export const reportExecutorHeartbeat = async (
  prisma: PrismaClient,
  input: {
    connectionEpoch: string
    executorId: string
    /** The folder-sync summary (`ExecutorDaemonHeartbeatWithFolderSyncRequestSchema`); signed when present. */
    folderSync?: FolderSyncHeartbeatSummary
    monitor?: ExecutorMonitorSnapshot
    monitorVersion?: 1
    software?: ExecutorSoftwareStatus
    localMcp?: ExecutorLocalMcpReport
    /** Present, and true, exactly while the owner has paused this team on the computer. */
    ownerPaused?: true
    observedAt: string
    signature: string
  },
  now = new Date(),
  monitorEncryption?: import('@nessie/runtime').EncryptionKeyRingInput,
): Promise<{
  existingSessionsAllowed: boolean
  monitorRequest?: { expiresAt: string } | null
  codingSessionClose?: Array<{ ownerKey: string; reason: string; sessionId?: string }>
  connectionEpoch: string
  status: string
}> => {
  const observedAt = new Date(input.observedAt)
  if (
    Number.isNaN(observedAt.getTime())
    || Math.abs(now.getTime() - observedAt.getTime()) > EXECUTOR_HEARTBEAT_FRESHNESS_MS
  ) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.HEARTBEAT_STALE, 'Executor heartbeat is stale.')
  }
  return prisma.$transaction(async (tx) => {
    await lockExecutorConnection(tx, input.executorId)
    const executor = await requireDaemonExecutor(tx, input.executorId)
    if (executor.activeConnectionEpoch.toString() !== input.connectionEpoch) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.CONNECTION_FENCED, 'Executor connection is fenced.')
    }
    if (!verifyExecutorDaemonSignature(
      executor.machinePublicKey,
      'heartbeat',
      {
        connectionEpoch: input.connectionEpoch,
        executorId: executor.id,
        ...(input.folderSync === undefined ? {} : { folderSync: input.folderSync }),
        // The field joins the signed payload exactly when the daemon sent it.
        // Canonical JSON distinguishes an absent key from a present one, so a
        // daemon too old to report still verifies the payload it always sent.
        ...(input.localMcp === undefined ? {} : { localMcp: input.localMcp }),
        observedAt: input.observedAt,
        ...(input.monitor === undefined ? {} : { monitor: input.monitor }),
        ...(input.monitorVersion === undefined ? {} : { monitorVersion: input.monitorVersion }),
        // Absent while not paused, so an unpaused daemon signs what an older one did.
        ...(input.ownerPaused === undefined ? {} : { ownerPaused: input.ownerPaused }),
        ...(input.software === undefined ? {} : { software: input.software }),
      },
      input.signature,
    )) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.DAEMON_PROOF_INVALID, 'Executor proof is invalid.')
    }
    const monitor = prepareExecutorMonitorHeartbeat(executor, input, now, monitorEncryption)
    // The report this one replaces, for the session intake to compare against.
    const previous = input.localMcp === undefined ? null : await tx.executor.findUnique({
      where: { id: executor.id }, select: { localMcp: true, localMcpObservedAt: true },
    })
    const mcp = prepareHeartbeatMcp(previous, input.localMcp, observedAt)
    const updated = await tx.executor.update({
      where: { id: executor.id },
      data: {
        lastSeenAt: !executor.lastSeenAt || observedAt > executor.lastSeenAt
          ? observedAt
          : executor.lastSeenAt,
        ...monitor.data,
        // Absent leaves the stored report alone: a daemon that stops reporting
        // has not told us its servers vanished, and overwriting the last
        // observation with nothing would destroy the only thing we know.
        // The same holds for the coding bridge's sessions within a report that
        // was taken without them: the last list stays until one replaces it.
        ...(mcp.stored === undefined
          ? {}
          : {
              localMcp: mcp.stored,
              localMcpObservedAt: observedAt,
            }),
        // Every heartbeat states the owner's pause: present means paused (since
        // the first report that said so), absent means not. Nessie routes
        // nothing to a paused computer (`owner_paused`) and shows it as
        // "Paused on the computer"; the status stays the computer's presence.
        ownerPausedAt: input.ownerPaused === true ? executor.ownerPausedAt ?? observedAt : null,
        status: executor.status === 'offline' ? 'online' : executor.status,
        statusDetail: executor.status === 'offline'
          ? 'Authenticated executor daemon connected.'
          : undefined,
      },
      select: { activeConnectionEpoch: true, status: true },
    })
    // The sync summary keeps Nessie's Sync tab live between reports. Only an
    // existing row takes it: the handshake is the one path that creates one.
    if (input.folderSync !== undefined) {
      await tx.executorFolderSync.updateMany({
        where: { executorId: executor.id },
        data: { heartbeatSummary: input.folderSync, heartbeatSummaryAt: observedAt },
      })
    }
    // The heartbeat intake: what the ticket's sessions here cost since they
    // were last counted, then a ticket working on this machine — or charged
    // by it — past one of its limits stops here, and its sessions' closes
    // ride this very answer; then its sessions' turns, interruptions and
    // closes wake their tickets, and a machine back online resumes the work
    // waiting for it (T5).
    if (monitorEncryption && mcp.accepted) {
      await rememberPendingReviewerReport(tx, executor.id, mcp.accepted, input.observedAt, previous?.localMcpObservedAt)
      const scanStartedAt = codingBridge(mcp.accepted)?.observedAt
      await reconcileReportedTicketStarts(
        tx, monitorEncryption, executor.id, reportedExecutorCodingSessions(mcp.accepted),
        { observedAt: scanStartedAt, scanStartedAt, previousHeartbeat: previous?.localMcpObservedAt ?? null },
      )
    }
    const charged = await recordTicketWorkHeartbeatCostsInTransaction(tx, {
      executorId: executor.id, localMcp: mcp.accepted, now,
    })
    await enforceTicketWorkLimitsInTransaction(tx, {
      now,
      where: {
        OR: [{ executorId: executor.id, status: 'active' }, ...(charged.length > 0 ? [{ id: { in: charged } }] : [])],
      },
    })
    if (updated.status === 'online') {
      await intakeTicketWorkHeartbeatInTransaction(tx, {
        cameOnline: executorWasOffline(executor, now),
        executorId: executor.id,
        ...(mcp.accepted === undefined ? {} : { localMcp: mcp.accepted }),
        now,
        previousLocalMcp: previous?.localMcp,
      })
    }
    const codingSessionClose = await takeExecutorCodingSessionClosesInTransaction(tx, {
      executorId: executor.id, connectionEpoch: input.connectionEpoch, observedAt,
      ...(mcp.accepted === undefined ? {} : { localMcp: mcp.accepted }), now,
    })
    return {
      existingSessionsAllowed: executor.scopeKind === 'private',
      ...monitor.response,
      ...(codingSessionClose.length > 0 ? { codingSessionClose } : {}),
      connectionEpoch: updated.activeConnectionEpoch.toString(),
      status: updated.status,
    }
  })
}

/**
 * Descriptor revisions only ever advance and become active with
 * runtime fencing. Human access is managed separately through direct sharing.
 */
export const submitExecutorDescriptor = async (
  prisma: PrismaClient,
  input: {
    connectionEpoch: string
    descriptor: ExecutorSignedDescriptor
    executorId: string
  },
): Promise<{
  reviewStatus: string; revision: number; endedLeases?: ExecutorLeaseRef[]
}> => prisma.$transaction(async (tx) => {
  await lockExecutorConnection(tx, input.executorId)
  const executor = await requireDaemonExecutor(tx, input.executorId)
  if (executor.activeConnectionEpoch.toString() !== input.connectionEpoch) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.CONNECTION_FENCED, 'Executor connection is fenced.')
  }
  if (!verifyExecutorDescriptorSignature(executor.machinePublicKey, input.descriptor)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.DAEMON_PROOF_INVALID, 'Executor descriptor proof is invalid.')
  }
  const latest = await tx.executorCapabilityRevision.findFirst({
    where: { executorId: executor.id },
    orderBy: { revision: 'desc' },
    select: { descriptor: true, revision: true, reviewStatus: true },
  })
  const revision = input.descriptor.descriptor.revision
  if (latest && revision < latest.revision) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.DESCRIPTOR_ROLLBACK,
      'Executor descriptor revisions cannot move backwards.',
    )
  }
  if (latest && revision === latest.revision) {
    const current = canonicalExecutorPayload('nessie.executor.descriptor.v1', latest.descriptor)
    const proposed = canonicalExecutorPayload(
      'nessie.executor.descriptor.v1',
      input.descriptor.descriptor,
    )
    if (current !== proposed) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.DESCRIPTOR_REVISION_CONFLICT,
        'A descriptor revision cannot describe two different policies.',
      )
    }
    return { reviewStatus: latest.reviewStatus, revision: latest.revision }
  }
  const created = await tx.executorCapabilityRevision.create({
    data: {
      executorId: executor.id,
      revision,
      descriptor: input.descriptor.descriptor as Prisma.InputJsonValue,
      localPolicyDigest: input.descriptor.descriptor.localPolicyDigest,
      signature: input.descriptor.signature,
      reviewStatus: 'active',
    },
    select: { reviewStatus: true, revision: true },
  })
  await tx.executor.update({
    where: { id: executor.id },
    data: {
      // The host facts the machine signed, denormalized so the Executors page
      // can name the computer and its supervisor without re-reading a
      // capability revision. Server-written only; no API caller can set them.
      platformFacts: ExecutorPlatformFactsSchema.parse({
        platform: input.descriptor.descriptor.platform,
        sandboxBackend: input.descriptor.descriptor.sandboxBackend,
        supervisor: input.descriptor.descriptor.supervisor,
      }),
      profiles: input.descriptor.descriptor.profiles,
    },
  })
  if (latest) return {
    ...created, endedLeases: await applyExecutorCapabilityUpdate(tx, executor.id, input.descriptor.descriptor),
  }
  return created
})

/**
 * Validate an authenticated daemon control call. This deliberately uses its
 * own signed domain so a heartbeat cannot be replayed as a poll or receipt.
 */
export type ExecutorDaemonControlCall = {
  connectionEpoch: string
  executorId: string
  observedAt: string
  payload: Record<string, unknown>
  signature: string
  type: ExecutorDaemonControlType
}

export const authorizeExecutorDaemonControlCall = async <Result>(
  prisma: PrismaClient,
  input: ExecutorDaemonControlCall,
  action: (tx: Prisma.TransactionClient) => Promise<Result>,
  now = new Date(),
): Promise<Result> => prisma.$transaction(tx =>
  authorizeExecutorDaemonControlCallInTransaction(tx, input, action, now))

/** Same authenticated control boundary in a caller-owned transaction. An actor
 * operation may acquire its canonical policy locks before the executor lock;
 * this function still checks the current machine signature, epoch and liveness.
 */
export const authorizeExecutorDaemonControlCallInTransaction = async <Result>(
  tx: Prisma.TransactionClient,
  input: ExecutorDaemonControlCall,
  action: (tx: Prisma.TransactionClient) => Promise<Result>,
  now = new Date(),
): Promise<Result> => {
  const observedAt = new Date(input.observedAt)
  if (
    Number.isNaN(observedAt.getTime())
    || Math.abs(now.getTime() - observedAt.getTime()) > EXECUTOR_HEARTBEAT_FRESHNESS_MS
  ) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.HEARTBEAT_STALE, 'Executor control call is stale.')
  }
  await lockExecutorConnection(tx, input.executorId)
  await expireStaleExecutorHeartbeats(tx, { executorId: input.executorId }, now)
  const executor = await requireDaemonExecutor(tx, input.executorId)
  if (executor.status !== 'online' || executor.activeConnectionEpoch.toString() !== input.connectionEpoch) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.CONNECTION_FENCED, 'Executor connection is fenced.')
  }
  if (!verifyExecutorDaemonSignature(
    executor.machinePublicKey,
    input.type,
    input.payload,
    input.signature,
  )) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.DAEMON_PROOF_INVALID, 'Executor proof is invalid.')
  }
  await tx.executor.update({
    where: { id: executor.id },
    data: { lastSeenAt: !executor.lastSeenAt || observedAt > executor.lastSeenAt ? observedAt : executor.lastSeenAt },
  })
  return action(tx)
}
import { executorSessionPairingSource } from './executor-session-pairing-source.js'
