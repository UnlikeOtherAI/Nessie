import { Prisma, type ExecutorFolderSync, type PrismaClient } from '@prisma/client'
import { readKnowledgeChangeFloor } from '@nessie/knowledge'
import {
  FOLDER_SYNC_MARKDOWN_MAX_BYTES,
  FOLDER_SYNC_MAX_FILE_BYTES,
  FOLDER_SYNC_PART_BYTES,
  type FolderSyncHandshakeRequest,
  type FolderSyncHandshakeResponse,
} from '@nessie/schemas'

import {
  admitFolderSyncSignature,
  resolveExecutorLocalTeam,
  signedPayloadOf,
  type FolderSyncExecutor,
} from './folder-sync-authority.js'
import { folderSyncError } from './folder-sync-errors.js'

/**
 * The machine's half of enabling sync: the daemon's handshake is the only path
 * that creates the `ExecutorFolderSync` row, as `requested`. The person's half
 * (`confirmFolderSync`) captures their authority and makes it `live`.
 *
 * A handshake on a row that was turned off asks again (`disabled` →
 * `requested`). A row whose owner or team no longer matches the pairing —
 * the computer was paired again — starts over as `requested`, without the old
 * owner's authority.
 */

export type FolderSyncHandshakeDeps = {
  /** The admin's public origin; the answer's `manageUrl` opens its Sync tab. */
  adminOrigin: string
  /** `FileService`'s upload ceiling; the handshake announces the lower of it and 5 GiB. */
  maxUploadBytes: number
  /**
   * The organisation's display name, read live (UOA for a bound organisation)
   * and never stored. Asked only when the daemon sends `wantsOrganizationName`;
   * null when it cannot be read now, so the answer leaves it out and the
   * daemon reads it from its pairing claim.
   */
  organizationName?: (executor: FolderSyncExecutor) => Promise<string | null>
}

/** The admin's Sync tab for one computer. */
export const folderSyncManageUrl = (adminOrigin: string, executorId: string): string =>
  `${adminOrigin.replace(/\/+$/, '')}/admin/computers/${encodeURIComponent(executorId)}?tab=sync`

const startOver = (
  executor: FolderSyncExecutor, teamId: string, requested: FolderSyncHandshakeRequest['requested'],
) => ({
  teamId,
  ownerUserId: executor.pairingOwnerUserId,
  status: 'requested',
  humanAuthority: Prisma.DbNull,
  confirmedAt: null,
  confirmedByUserId: null,
  rootLabel: requested.rootLabel,
  healthReason: null,
  healthDetail: null,
  heldDeletesBatchId: null,
  heldDeletesDecision: null,
  heldDeletesDecidedAt: null,
  heldDeletesDecidedByUserId: null,
})

export type FolderSyncHandshakeOutcome = {
  response: FolderSyncHandshakeResponse
  /** The row became `requested` now (created, or asked again): the route audits it. */
  requested: boolean
  sync: ExecutorFolderSync
  executor: FolderSyncExecutor
}

export const handshakeFolderSync = async (
  prisma: PrismaClient,
  deps: FolderSyncHandshakeDeps,
  body: FolderSyncHandshakeRequest,
  now = new Date(),
): Promise<FolderSyncHandshakeOutcome> => {
  const { executor, sync: existing } = await admitFolderSyncSignature(prisma, {
    ...body, payload: signedPayloadOf(body),
  }, now)
  const team = await resolveExecutorLocalTeam(prisma, executor)
  if (!team) throw folderSyncError('NOT_FOUND', 'This computer\'s team is not in Nessie.')
  const { requested } = body
  let becameRequested = false
  let sync: ExecutorFolderSync
  if (!existing) {
    const created = await prisma.executorFolderSync.createMany({
      data: [{
        executorId: executor.id, organizationId: executor.organizationId, teamId: team.id,
        ownerUserId: executor.pairingOwnerUserId, status: 'requested',
        rootLabel: requested.rootLabel,
      }],
      skipDuplicates: true,
    })
    becameRequested = created.count === 1
    sync = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: executor.id } })
  } else if (existing.ownerUserId !== executor.pairingOwnerUserId || existing.teamId !== team.id
    || existing.status === 'disabled') {
    // Conditional on what was read, so two racing handshakes ask once.
    const moved = await prisma.executorFolderSync.updateMany({
      where: { executorId: executor.id, updatedAt: existing.updatedAt },
      data: { ...startOver(executor, team.id, requested), healthRevision: { increment: 1 } },
    })
    becameRequested = moved.count === 1
    sync = await prisma.executorFolderSync.findUniqueOrThrow({ where: { executorId: executor.id } })
  } else if (existing.rootLabel !== requested.rootLabel) {
    sync = await prisma.executorFolderSync.update({
      where: { executorId: executor.id }, data: { rootLabel: requested.rootLabel },
    })
  } else {
    sync = existing
  }
  const floor = await readKnowledgeChangeFloor(prisma)
  // Earlier daemons parse the answer strictly: the name goes only to one that asked.
  const organizationName = body.wantsOrganizationName && deps.organizationName
    ? (await deps.organizationName(executor))?.trim().slice(0, 255) || null
    : null
  return {
    executor,
    requested: becameRequested,
    sync,
    response: {
      status: sync.status as FolderSyncHandshakeResponse['status'],
      teamLabel: team.name?.slice(0, 255) || 'Team',
      ...(organizationName ? { organizationName } : {}),
      computerLabel: executor.label.trim().slice(0, 255) || 'Computer',
      // Every document the owner can read is mirrored. A daemon still sends its
      // own `requested.includeSensitive`, which nothing reads, and reads this.
      includeSensitive: true,
      manageUrl: folderSyncManageUrl(deps.adminOrigin, executor.id),
      limits: {
        maxUploadBytes: Math.max(1, Math.min(FOLDER_SYNC_MAX_FILE_BYTES, deps.maxUploadBytes)),
        partBytes: FOLDER_SYNC_PART_BYTES,
        markdownMaxBytes: FOLDER_SYNC_MARKDOWN_MAX_BYTES,
      },
      retentionFloorSeq: floor.toString(),
    },
  }
}
