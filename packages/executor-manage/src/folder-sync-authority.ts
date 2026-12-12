import type { ExecutorFolderSync, Prisma, PrismaClient } from '@prisma/client'
import { countRateLimitHit, rateLimitKeyHash } from '@nessie/db'
import { loadSpaceViewer, type SpaceViewer } from '@nessie/knowledge'
import {
  prepareActorHumanAuthority,
  resolveDisclosureViewer,
  type HumanAuthorityAdmission,
  type LedgerAttribution,
  type LiveEntitlements,
} from '@nessie/runtime'
import {
  AuthorizedActionContextSchema,
  type AuthorizedActionContext,
  type FolderSyncOperation,
} from '@nessie/schemas'

import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { FOLDER_SYNC_RATE, folderSyncError } from './folder-sync-errors.js'
import { transitionFolderSyncHealthInTransaction } from './folder-sync-health.js'

/**
 * Admission of a daemon's sync request, in the order of plan §4.1:
 *
 * 1. the signature under the `sync` domain, the connection lock, the epoch and
 *    `observedAt` freshness (`authorizeExecutorDaemonControlCall`);
 * 2. a private computer only (`EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY`);
 * 3. the sync row's status (`live` only; the handshake and the report admit
 *    any status);
 * 4. the owner's captured authority, prepared live — `denied` moves the row to
 *    `needs_reauthorization` and rings the owner once; `unavailable` is a 503
 *    the daemon retries;
 * 5. the owner's viewer, built from that live proof with the sync's local
 *    team as the selected team. Nothing is decided from persisted membership.
 *
 * Steps 1–3 run under the executor's connection lock; the authority and the
 * viewer are prepared after it, outside every effect lock.
 */

export type FolderSyncDeps = {
  humanAuthority?: HumanAuthorityAdmission
}

/** The signed fields every sync body and byte envelope carries. */
export type FolderSyncSignedFields = {
  connectionEpoch: string
  executorId: string
  observedAt: string
  operation: FolderSyncOperation
}

export type FolderSyncExecutor = {
  id: string
  organizationId: string
  scopeKind: string
  pairingOwnerUserId: string
  pairingTeamId: string | null
  label: string
}

export type FolderSyncAuthority = {
  actorContext: AuthorizedActionContext
  entitlements: Exclude<LiveEntitlements, { kind: 'denied' }>
  viewer: SpaceViewer
}

export type FolderSyncAdmission = {
  executor: FolderSyncExecutor
  sync: ExecutorFolderSync
} & FolderSyncAuthority

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The local `Team.id` the executor's `pairingTeamId` (a local or a UOA team id)
 * names in its organisation, or null when none does.
 */
export const resolveExecutorLocalTeam = async (
  client: PrismaClient | Prisma.TransactionClient,
  executor: Pick<FolderSyncExecutor, 'organizationId' | 'pairingTeamId'>,
): Promise<{ id: string; name: string | null } | null> => {
  const reference = executor.pairingTeamId
  if (!reference) return null
  return client.team.findFirst({
    where: {
      systemManaged: false,
      project: { organizationId: executor.organizationId },
      OR: [...(UUID.test(reference) ? [{ id: reference }] : []), { externalTeamId: reference }],
    },
    select: { id: true, name: true },
  })
}

/** Steps 1–2 and the row read, under the connection lock. */
export const admitFolderSyncSignature = async (
  prisma: PrismaClient,
  signed: FolderSyncSignedFields & { signature: string; payload: Record<string, unknown> },
  now = new Date(),
): Promise<{ executor: FolderSyncExecutor; sync: ExecutorFolderSync | null }> => {
  const admitted = await authorizeExecutorDaemonControlCall(prisma, {
    connectionEpoch: signed.connectionEpoch,
    executorId: signed.executorId,
    observedAt: signed.observedAt,
    payload: signed.payload,
    signature: signed.signature,
    type: 'sync',
  }, async (tx) => {
    const executor = await tx.executor.findUniqueOrThrow({
      where: { id: signed.executorId },
      select: {
        id: true, organizationId: true, scopeKind: true, pairingOwnerUserId: true, pairingTeamId: true, label: true,
      },
    })
    const sync = await tx.executorFolderSync.findUnique({ where: { executorId: executor.id } })
    return { executor, sync }
  }, now)
  if (admitted.executor.scopeKind !== 'private') {
    throw folderSyncError('PRIVATE_ONLY', 'Folder sync runs only on a private computer.')
  }
  // The signed operation picks the window, so only a real download spends the downloads one.
  const window = signed.operation === 'download' ? FOLDER_SYNC_RATE.downloads : FOLDER_SYNC_RATE.calls
  const hit = await countRateLimitHit(prisma, {
    bucket: window.bucket,
    keyHash: rateLimitKeyHash(window.bucket, signed.executorId),
    nowMs: now.getTime(),
    rule: { max: window.max, windowMs: FOLDER_SYNC_RATE.windowMs },
  })
  if (hit.limited) throw folderSyncError('RATE_LIMITED', 'This computer is syncing faster than Nessie accepts.')
  return admitted
}

const capturedUserId = (actor: AuthorizedActionContext): string | null =>
  actor.actionContext.effectiveUserId ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)

/** Denied: the row moves to `needs_reauthorization` once, with one alert. */
const requireReauthorization = async (prisma: PrismaClient, sync: ExecutorFolderSync): Promise<never> => {
  await prisma.$transaction((tx) => transitionFolderSyncHealthInTransaction(tx, {
    executorId: sync.executorId,
    fromRevision: sync.healthRevision,
    reason: 'needs_reauthorization',
    status: 'needs_reauthorization',
    onlyFrom: ['live', 'paused'],
  }))
  throw folderSyncError('REAUTHORIZE', 'Allow sync again in Nessie to continue.')
}

/** Steps 4–5: the owner's captured authority, live, and the viewer it yields. */
export const prepareFolderSyncAuthority = async (
  prisma: PrismaClient,
  deps: FolderSyncDeps,
  executor: FolderSyncExecutor,
  sync: ExecutorFolderSync,
): Promise<FolderSyncAuthority> => {
  const parsed = AuthorizedActionContextSchema.safeParse(sync.humanAuthority)
  const captured = parsed.success ? parsed.data : null
  const consistent = captured !== null
    && capturedUserId(captured) === sync.ownerUserId
    && sync.ownerUserId === executor.pairingOwnerUserId
    && captured.tenant.organizationId === executor.organizationId
    && (captured.tenant.teamId ?? captured.actionContext.teamId) === sync.teamId
  if (!consistent) return requireReauthorization(prisma, sync)
  const team = await resolveExecutorLocalTeam(prisma, executor)
  if (team?.id !== sync.teamId) return requireReauthorization(prisma, sync)
  if (!deps.humanAuthority) throw folderSyncError('UNAVAILABLE', 'The owner\'s authority cannot be checked now.')
  const prepared = await prepareActorHumanAuthority(deps.humanAuthority, captured)
  if (prepared.decision.status === 'unavailable') {
    throw folderSyncError('UNAVAILABLE', 'The owner\'s authority cannot be checked now.')
  }
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) return requireReauthorization(prisma, sync)
  const entitlements = prepared.decision.entitlements
  const owner = { actorType: 'user' as const, actorId: sync.ownerUserId }
  const [viewer, disclosureViewer] = await Promise.all([
    loadSpaceViewer(prisma, executor.organizationId, owner, {
      liveEntitlements: entitlements, effectiveUserId: sync.ownerUserId, teamId: sync.teamId,
    }),
    resolveDisclosureViewer(prisma, executor.organizationId, sync.ownerUserId, {
      sourceActor: prepared.actorContext, liveEntitlements: entitlements, teamId: sync.teamId,
    }),
  ])
  if (!viewer.baseEntitled || disclosureViewer.kind === 'denied') return requireReauthorization(prisma, sync)
  return { actorContext: prepared.actorContext, entitlements, viewer: { ...viewer, disclosureViewer } }
}

/**
 * The status gate of step 3. Only `live` reads or writes documents: a pause
 * stops downloads as well as uploads, so the daemon's next pull — at most one
 * long-poll fallback away — tells it to stop. The handshake and the report
 * still answer, which is how it learns of the resume.
 */
export const assertFolderSyncStatusAdmits = (sync: Pick<ExecutorFolderSync, 'status'>): void => {
  switch (sync.status) {
    case 'live': return
    case 'paused': throw folderSyncError('PAUSED', 'Sync is paused in Nessie.')
    case 'requested': throw folderSyncError('NOT_CONFIRMED', 'Allow sync on this computer in Nessie first.')
    case 'disabled': throw folderSyncError('DISABLED', 'Sync was turned off in Nessie.')
    case 'needs_reauthorization': throw folderSyncError('REAUTHORIZE', 'Allow sync again in Nessie to continue.')
    default: throw folderSyncError('UNAVAILABLE', 'Sync cannot run now.')
  }
}

/**
 * A read or write request, admitted end to end. The handshake and the report
 * use `admitFolderSyncSignature` directly: neither reads documents.
 */
export const admitFolderSyncRequest = async (
  prisma: PrismaClient,
  deps: FolderSyncDeps,
  signed: FolderSyncSignedFields & { signature: string; payload: Record<string, unknown> },
  now = new Date(),
): Promise<FolderSyncAdmission> => {
  const { executor, sync } = await admitFolderSyncSignature(prisma, signed, now)
  if (!sync) throw folderSyncError('NOT_REQUESTED', 'Turn sync on for this computer first.')
  assertFolderSyncStatusAdmits(sync)
  const authority = await prepareFolderSyncAuthority(prisma, deps, executor, sync)
  return { executor, sync, ...authority }
}

/** The signed payload of a JSON body: everything but its signature. */
export const signedPayloadOf = <T extends { signature: string }>(body: T): Omit<T, 'signature'> => {
  const payload: Partial<T> = { ...body }
  delete payload.signature
  return payload as Omit<T, 'signature'>
}

/** Every byte sync stores or serves is the owner's, for quota and accounting. */
export const folderSyncAttribution = (admission: Pick<FolderSyncAdmission, 'executor' | 'sync'>): LedgerAttribution => ({
  organizationId: admission.executor.organizationId,
  userId: admission.sync.ownerUserId,
  teamId: admission.sync.teamId,
  actorId: admission.sync.ownerUserId,
  actorType: 'user',
  systemComponent: 'executor.folder_sync',
})
