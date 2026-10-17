import { Prisma } from '@prisma/client'
import { boardSourcePollingIntervalMs } from '@nessie/board-sources'
import type { BoardSourceProvider, BoardSourceRecord } from '@nessie/schemas'
import { parseProjectId, parseLinearBoardConfig, parseUserId } from '@nessie/schemas'
import { parseStateMapping } from './board-source-apply.js'

export const sourceInclude = {
  connection: {
    select: {
      ownerUserId: true,
      // Carried because it is the identity-mapping tenant for providers whose
      // tenant is the workspace rather than the container (Linear).
      externalTenantId: true,
      owner: { select: { displayName: true } },
    },
  },
  _count: { select: { links: true } },
} as const

type SourceRow = Prisma.BoardSourceGetPayload<{ include: typeof sourceInclude }>

const pollingMinutes = (provider: BoardSourceProvider): number | null => {
  const intervalMs = boardSourcePollingIntervalMs(provider)
  return intervalMs === null ? null : Math.round(intervalMs / 60_000)
}

type SourceRecordRow = Omit<SourceRow, 'connection'> & { connection: {
  ownerUserId: string; externalTenantId: string | null; owner?: { displayName: string | null } | null } }
export const mapBoardSource = (source: SourceRecordRow): BoardSourceRecord => ({
  id: source.id,
  boardId: source.boardId,
  projectId: parseProjectId(source.projectId),
  connectionId: source.connectionId,
  provider: source.provider,
  name: source.name,
  container: source.container as Record<string, unknown>,
  containerKey: source.containerKey,
  writeMode: source.writeMode,
  syncWindowDays: source.syncWindowDays,
  healthState: source.healthState,
  healthReason: source.healthReason,
  healthDetail: source.healthDetail,
  lastSyncCompletedAt: source.lastSyncCompletedAt?.toISOString() ?? null,
  lastSyncStartedAt: source.lastSyncStartedAt?.toISOString() ?? null,
  lastErrorCode: source.lastErrorCode,
  // The registration is the fact: a source holding a vendor webhook id is one
  // the provider is calling. Nothing here infers it from configuration, which
  // is how a deployment could believe it had live updates and be wrong.
  webhookActive: source.webhookExternalId !== null,
  pollingIntervalMinutes: pollingMinutes(source.provider),
  connectionOwnerUserId: parseUserId(source.connection.ownerUserId),
  connectionOwnerDisplayName: source.connection.owner?.displayName ?? null,
  itemCount: source._count.links,
  stateMapping: parseStateMapping(source.stateMapping),
  ...(parseLinearBoardConfig(source.linearBoardConfig) ? { managedBoards: true } : {}),
})
