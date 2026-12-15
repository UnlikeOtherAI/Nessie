import { Prisma, type PrismaClient } from '@prisma/client'
import { boardSourcePollingIntervalMs, type ContainerDescription } from '@nessie/board-sources'
import { type BoardSourceDetailRecord, type BoardSourceProvider, type BoardSourceRecord, parseProjectId, parseLinearBoardConfig, parseUserId } from '@nessie/schemas'
import { parseFieldMappings, parseStateMapping } from './board-source-apply.js'
import { externalTenantKeyFor } from './board-source-identity.js'
import type { BoardSourceError } from './board-source-structure.js'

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

export const listBoardSources = async (
  prisma: PrismaClient,
  projectId: string,
  sourceIds?: readonly string[],
): Promise<BoardSourceRecord[]> => {
  const sources = await prisma.boardSource.findMany({
    where: {
      projectId,
      OR: [{ boardId: null }, { board: { archivedAt: null } }],
      ...(sourceIds ? { id: { in: [...sourceIds] } } : {}),
    },
    include: sourceInclude,
    orderBy: { createdAt: 'asc' },
  })
  return sources.map(mapBoardSource)
}

/**
 * One source with everything its mapping page needs: the stored mapping plus
 * the container as last described, so the tables have rows even before a sync.
 */
export const getBoardSourceDetail = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
  description: ContainerDescription | null,
): Promise<BoardSourceDetailRecord | BoardSourceError> => {
  const source = await prisma.boardSource.findFirst({
    where: { id: sourceId, projectId },
    include: sourceInclude,
  })
  if (!source) return { error: 'SOURCE_NOT_FOUND' }

  const identityLinks = await prisma.boardSourceIdentityLink.findMany({
    where: {
      organizationId: source.organizationId,
      provider: source.provider,
      externalTenantKey: externalTenantKeyFor(source),
    },
    orderBy: { externalDisplayName: 'asc' },
  })

  return {
    ...mapBoardSource(source),
    fieldMappings: parseFieldMappings(source.fieldMappings),
    identityLinks: identityLinks.map((link) => ({
      id: link.id,
      externalUserId: link.externalUserId,
      externalDisplayName: link.externalDisplayName,
      userId: link.userId ? parseUserId(link.userId) : null,
      agentId: link.agentId ? (link.agentId as BoardSourceDetailRecord['identityLinks'][number]['agentId']) : null,
      matchedBy: link.matchedBy === 'email' ? 'email' : 'manual',
    })),
    states: (description?.states ?? []).map((state) => ({ id: state.id, name: state.name })),
    fields: (description?.fields ?? []).map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
    })),
    members: (description?.members ?? []).map((member) => ({
      externalUserId: member.externalUserId,
      displayName: member.displayName,
      ...(member.email ? { email: member.email } : {}),
    })),
  }
}

