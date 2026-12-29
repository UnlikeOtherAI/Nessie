import { lockExecutorConnection, requireDaemonExecutor, verifyExecutorDaemonSignature,
  verifyExecutorDescriptorSignature, type ExecutorDaemonControlType } from './executor-daemon-proof.js'
export { verifyExecutorDaemonSignature, verifyExecutorDescriptorSignature } from './executor-daemon-proof.js'
export type { ExecutorDaemonControlType } from './executor-daemon-proof.js'
import { exchangeBuilderella } from './builderella-dashboard.js'
import { handleT3LocalBridgeHeartbeat } from './t3-local-bridge.js'
import { exchangeTicketWatch, type TicketGrantReader } from './t3-ticket-watch.js'
import { exchangeDevUsage } from './dev-ticket-usage.js'
import { receiveT3SessionList } from './t3-local-sessions.js'
import { cancelT3OrganizeTurns, clearT3Organize, prepareT3OrganizeDelivery } from './t3-organize-queue.js'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { prepareExecutorMonitorHeartbeat } from './executor-monitor.js'
import { retireT3DevSlots } from './dev-session-slots.js'
import { expireUnstartedT3Commands } from './executor-command-results.js'
import { applyExecutorCapabilityUpdate } from './executor-capability-update.js'
import type { ExecutorLeaseRef } from './executor-conversation-lease.js'
import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  ExecutorPlatformFactsSchema,
  type ExecutorMonitorSnapshot, type BuilderellaReport, type BuilderellaRequest,
  type T3LocalBridgeReport, type T3LocalBridgeRequest,
  type T3SessionsReport, type T3SessionsRequest, type T3ThreadUsageReport, type T3ThreadUsageRequest,
  type T3TicketWatch, type ExecutorSoftwareStatus,
  type ExecutorLocalMcpReport,
  type FolderSyncHeartbeatSummary,
  type ExecutorSignedDescriptor,
} from '@nessie/schemas'
import { canonicalExecutorPayload } from './executor-canonical-json.js'
import { takeExecutorCodingSessionClosesInTransaction } from './executor-coding-session-closes.js'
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
    const executor = await tx.executor.findUnique({ where: { id: input.executorId },
      select: { id: true, machinePublicKey: true, status: true } })
    if (!executor?.machinePublicKey || executor.status === 'pending_pairing' || executor.status === 'revoked') return
    const now = new Date()
    await tx.executorDaemonChallenge.deleteMany({
      where: { executorId: executor.id, OR: [{ expiresAt: { lte: now } }, { consumedAt: null }] },
    })
    await tx.executorDaemonChallenge.create({
      data: { executorId: executor.id, challengeHash: challengeHash(input.challenge), expiresAt: input.expiresAt },
    })
  })
}

export const claimExecutorConnection = async (
  prisma: PrismaClient,
  input: { challenge: string; executorId: string; signature: string },
): Promise<{ connectionEpoch: string; status: string;
  sessionPairingSource?: import('@nessie/schemas').ExecutorSessionPairingSource }> => prisma.$transaction(async (tx) => {
  await lockExecutorConnection(tx, input.executorId)
  const executor = await requireDaemonExecutor(tx, input.executorId, true)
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
  if (executor.t3SessionFeed) {
    await cancelT3OrganizeTurns(tx, executor.id)
    await tx.executorT3SessionFeed.update({
      where: { executorId: executor.id }, data: { digest: null, ciphertext: null, ...clearT3Organize },
    })
  }
  const claimedAt = new Date()
  const updated = await tx.executor.update({
    where: { id: executor.id },
    data: {
      activeConnectionEpoch: { increment: 1 },
      lastSeenAt: claimedAt,
      builderellaHost: Prisma.DbNull, builderellaObservedAt: null,
      t3LocalBridgeObservedAt: null, t3LocalBridgeEnvironmentId: null,
      t3ConnectHost: null, t3ConnectObservedAt: null,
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
    builderella?: BuilderellaReport
    t3LocalBridge?: T3LocalBridgeReport
    t3ConnectHost?: string
    t3Sessions?: T3SessionsReport
    t3SessionsServiceOnly?: true
    t3TicketAttention?: T3TicketWatch; t3ThreadUsage?: T3ThreadUsageReport
    software?: ExecutorSoftwareStatus
    localMcp?: ExecutorLocalMcpReport
    /** Present, and true, exactly while the owner has paused this team on the computer. */
    ownerPaused?: true
    observedAt: string
    signature: string
  },
  now = new Date(),
  monitorEncryption?: import('@nessie/runtime').EncryptionKeyRingInput,
  humanAuthority?: HumanAuthorityAdmission,
  grants?: TicketGrantReader,
): Promise<{
  existingSessionsAllowed: boolean
  builderellaSupported?: true; builderellaRequests?: BuilderellaRequest[]
  t3LocalBridgeSupported?: true; t3LocalBridgeRequests?: T3LocalBridgeRequest[]
  t3Discovery?: true
  t3SessionsRequest?: T3SessionsRequest; t3SessionsSupported?: true
  t3TicketWatch?: T3TicketWatch; t3ThreadUsageRequest?: T3ThreadUsageRequest
  t3ThreadOrganizeSupported?: true
  monitorRequest?: { expiresAt: string } | null
  devMonitorSupported?: true
  t3AllowancesSupported?: true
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
  const verified = (executor: { id: string; machinePublicKey: string }) => verifyExecutorDaemonSignature(
    executor.machinePublicKey,
    'heartbeat',
    {
      connectionEpoch: input.connectionEpoch,
      executorId: executor.id,
      ...(input.folderSync === undefined ? {} : { folderSync: input.folderSync }),
      // Omit absent fields from the signed payload for older Computers.
      ...(input.localMcp === undefined ? {} : { localMcp: input.localMcp }),
      observedAt: input.observedAt,
      ...(input.monitor === undefined ? {} : { monitor: input.monitor }),
      ...(input.t3Sessions === undefined ? {} : { t3Sessions: input.t3Sessions }),
      ...(input.t3SessionsServiceOnly ? { t3SessionsServiceOnly: true } : {}),
      ...(input.builderella ? { builderella: input.builderella } : {}),
      ...(input.t3LocalBridge ? { t3LocalBridge: input.t3LocalBridge } : {}),
      ...(input.t3TicketAttention ? { t3TicketAttention: input.t3TicketAttention } : {}),
      ...(input.t3ThreadUsage ? { t3ThreadUsage: input.t3ThreadUsage } : {}),
      ...(input.t3ConnectHost === undefined ? {} : { t3ConnectHost: input.t3ConnectHost }),
      ...(input.monitorVersion === undefined ? {} : { monitorVersion: input.monitorVersion }),
      // Absent while not paused, so an unpaused daemon signs what an older one did.
      ...(input.ownerPaused === undefined ? {} : { ownerPaused: input.ownerPaused }),
      ...(input.software === undefined ? {} : { software: input.software }),
    },
    input.signature,
  )

  const received = performance.now()
  const pending = monitorEncryption && await prisma.executorT3SessionFeed.count({ where: {
    executorId: input.executorId, organizeRequest: { not: null }, organizeExpiresAt: { gt: now },
  } })
  const source = pending ? await requireDaemonExecutor(prisma, input.executorId, true) : undefined
  const delivery = source && source.activeConnectionEpoch.toString() === input.connectionEpoch && verified(source)
    ? await prepareT3OrganizeDelivery(prisma, source, now, monitorEncryption, humanAuthority) : undefined
  const heartbeat = await prisma.$transaction(async (tx) => {
    await lockExecutorConnection(tx, input.executorId)
    const executor = await requireDaemonExecutor(tx, input.executorId, true)
    if (executor.activeConnectionEpoch.toString() !== input.connectionEpoch) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.CONNECTION_FENCED, 'Executor connection is fenced.')
    }
    if (!verified(executor)) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.DAEMON_PROOF_INVALID, 'Executor proof is invalid.')
    }
    const privatePairing = executor.scopeKind === 'private'
    const discovery = privatePairing && !input.ownerPaused && (executor.status === 'online' || executor.status === 'offline')
    if (input.ownerPaused && executor.t3SessionFeed) {
      await cancelT3OrganizeTurns(tx, executor.id)
      await tx.executorT3SessionFeed.update({
        where: { executorId: executor.id }, data: { ...clearT3Organize, digest: null, ciphertext: null },
      })
    }
    const dashboardAllowed = discovery && !executor.removedAt &&
      !(executor.devPausedAt && (!executor.devPausedUntil || executor.devPausedUntil > now))
    const newer = !executor.builderellaObservedAt || observedAt > executor.builderellaObservedAt
    const dashboard = dashboardAllowed && newer ? input.builderella : undefined
    const builderellaRequests = dashboard
      ? await exchangeBuilderella(tx, executor.id, executor.activeConnectionEpoch, dashboard, now) : []
    const t3SessionsRequest = executor.t3SessionFeed && !input.ownerPaused
      ? await receiveT3SessionList(tx, executor, discovery && !input.t3SessionsServiceOnly,
        input.t3Sessions, observedAt, new Date(+now + performance.now() - received), monitorEncryption, delivery)
      : undefined
    const t3BridgeAllowed =
      Boolean(t3SessionsRequest && !executor.removedAt && monitorEncryption)
    const t3Bridge = await handleT3LocalBridgeHeartbeat(
      tx, executor, input.t3LocalBridge, t3BridgeAllowed, observedAt, monitorEncryption, now,
    )
    const t3TicketWatch = grants && dashboardAllowed && !input.t3SessionsServiceOnly && input.t3ConnectHost
      && executor.t3ConnectHost === input.t3ConnectHost && !executor.ownerPausedAt
      && (!executor.t3ConnectObservedAt || observedAt > executor.t3ConnectObservedAt)
      ? await exchangeTicketWatch(tx, executor.id, input.t3TicketAttention, now, grants) : undefined
    const t3ThreadUsageRequest = dashboardAllowed
      ? await exchangeDevUsage(tx, executor.id, input.t3ThreadUsage, observedAt, now) : undefined
    const monitor = prepareExecutorMonitorHeartbeat(executor, input, now, monitorEncryption,
      dashboardAllowed && !input.t3SessionsServiceOnly && !executor.ownerPausedAt)
    const dev = input.monitor?.dev
    const sampled = dev && new Date(dev.capturedAt)
    const complete = dev?.activeT3ThreadIds && dev.activeT3ThreadIds.length === dev.activeT3Sessions
      && sampled && +now - +sampled <= 30_000 && +sampled - +now <= 5_000
    const retired = await retireT3DevSlots(tx, executor.id,
      complete ? sampled : null, complete ? dev.activeT3ThreadIds! : null, now)
    // The report this one replaces, for the session intake to compare against.
    const previousLocalMcp = input.localMcp === undefined
      ? null
      : (await tx.executor.findUnique({ where: { id: executor.id }, select: { localMcp: true } }))?.localMcp ?? null
    const updated = await tx.executor.update({
      where: { id: executor.id },
      data: {
        lastSeenAt: !executor.lastSeenAt || observedAt > executor.lastSeenAt
          ? observedAt
          : executor.lastSeenAt,
        ...monitor.data,
        ...(newer && (dashboard || executor.builderellaObservedAt) ? {
          builderellaObservedAt: observedAt,
          builderellaHost: dashboard ? { publicKey: dashboard.publicKey, fleetId: dashboard.fleetId } : Prisma.DbNull,
        } : {}),
        ...t3Bridge.update,
        // Never admit using a sample older than the identity evidence that freed its slots.
        ...(complete && retired && !('devMonitorCiphertext' in monitor.data) ? { devMonitorCiphertext: null } : {}),
        // A newer signed omission withdraws the suggestion. Other proof-bearing
        // traffic can advance lastSeenAt, so discovery has its own freshness clock.
        ...(!executor.t3ConnectObservedAt || observedAt > executor.t3ConnectObservedAt ? {
          t3ConnectObservedAt: observedAt,
          t3ConnectHost: discovery ? input.t3ConnectHost ?? null : null,
          t3SessionsServiceOnly: privatePairing && input.t3SessionsServiceOnly === true,
        } : {}),
        // Absent leaves the stored report alone: a daemon that stops reporting
        // has not told us its servers vanished, and overwriting the last
        // observation with nothing would destroy the only thing we know.
        // The same holds for the coding bridge's sessions within a report that
        // was taken without them: the last list stays until one replaces it.
        ...(input.localMcp === undefined
          ? {}
          : {
              localMcp: withLastKnownCodingSessions(previousLocalMcp, input.localMcp),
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
    // were last counted (metering only: no total stops the work); then its
    // sessions' turns, interruptions and closes wake their tickets, and a
    // machine back online resumes the work waiting for it (T5).
    await recordTicketWorkHeartbeatCostsInTransaction(tx, {
      executorId: executor.id, localMcp: input.localMcp, now,
    })
    if (updated.status === 'online') {
      await intakeTicketWorkHeartbeatInTransaction(tx, {
        cameOnline: executorWasOffline(executor, now),
        executorId: executor.id,
        ...(input.localMcp === undefined ? {} : { localMcp: input.localMcp }),
        now,
        previousLocalMcp,
      })
    }
    const codingSessionClose = await takeExecutorCodingSessionClosesInTransaction(tx, {
      executorId: executor.id, connectionEpoch: input.connectionEpoch, observedAt,
      ...(input.localMcp === undefined ? {} : { localMcp: input.localMcp }), now,
    })
    return {
      existingSessionsAllowed: privatePairing,
      ...(dashboardAllowed ? { builderellaSupported: true as const } : {}),
      ...(builderellaRequests.length ? { builderellaRequests } : {}),
      ...(t3BridgeAllowed ? { t3LocalBridgeSupported: true as const } : {}),
      ...(t3Bridge.requests.length ? { t3LocalBridgeRequests: t3Bridge.requests } : {}),
      ...(t3SessionsRequest ? { t3SessionsRequest } : {}),
      ...(t3TicketWatch ? { t3TicketWatch } : {}),
      ...(t3ThreadUsageRequest ? { t3ThreadUsageRequest } : {}),
      ...(discovery ? { t3Discovery: true as const, t3SessionsSupported: true as const,
        t3ThreadOrganizeSupported: true as const } : {}),
      ...monitor.response,
      ...(codingSessionClose.length > 0 ? { codingSessionClose } : {}),
      connectionEpoch: updated.activeConnectionEpoch.toString(),
      status: updated.status,
    }
  })
  await expireUnstartedT3Commands(prisma, input.executorId, now)
  return heartbeat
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
