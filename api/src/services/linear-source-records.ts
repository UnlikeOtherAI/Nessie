import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext, type BoardRecord, type BoardSourceRecord } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import { getBoardSourceDetail, isBoardSourceError, HistoricalPeopleReadError, projectManagedSourceRecords,
  type HistoricalPeopleDeps } from '@nessie/team-admin'
import { organizationPersonNames } from './organization-person-names.js'

type Presentation = { presentation?: 'read' | 'committed'; deps?: HistoricalPeopleDeps }

/** Preserve each admitted source's original organization and stable connection owner. */
const sourcePeople = async <T extends BoardSourceRecord>(
  prisma: PrismaClient, actor: AuthorizedActionContext, records: readonly T[], options: Presentation,
): Promise<T[]> => {
  if (records.length === 0) return []
  try {
    const sources = await prisma.boardSource.findMany({
      where: { id: { in: records.map(record => record.id) }, organizationId: actor.tenant.organizationId },
      select: { id: true, projectId: true, connection: { select: { ownerUserId: true } } },
    })
    if (sources.length !== records.length) throw new HistoricalPeopleReadError(403)
    const original = new Map(sources.map(source => [source.id, source]))
    if (records.some(record => {
      const source = original.get(record.id)
      return !source || source.projectId !== record.projectId
        || source.connection.ownerUserId !== record.connectionOwnerUserId
    })) throw new HistoricalPeopleReadError(503)
    const names = await organizationPersonNames(prisma, { organizationId: actor.tenant.organizationId,
      viewerUserId: actor.actor.actorType === 'user' ? actor.actor.actorId : null,
      uoaIdentity: actor.actionContext.uoaIdentity, presentation: options.presentation }, options.deps)(
      records.map(record => record.connectionOwnerUserId))
    return records.map(record => ({ ...record,
      connectionOwnerDisplayName: names.get(record.connectionOwnerUserId) ?? null }))
  } catch (error) {
    if (options.presentation !== 'committed'
      || error instanceof HistoricalPeopleReadError && error.statusCode === 403) throw error
    console.warn('Committed source owner presentation unavailable', {
      errorType: error instanceof Error ? error.constructor.name : 'unknown',
    })
    return records.map(record => ({ ...record, connectionOwnerDisplayName: null }))
  }
}

export const boardSourceRecordsForViewer = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, records: readonly BoardSourceRecord[], board?: BoardRecord,
  options: Presentation = {},
): Promise<BoardSourceRecord[]> => {
  if (options.presentation === 'committed'
    || !board?.managedSourceId && !records.some(record => record.managedBoards)) {
    return sourcePeople(prisma, actor, records, options)
  }
  const visible = await projectManagedSourceRecords(prisma, records, {
    organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId, isOrganizationAdmin: isAdminActor(actor),
  }, async () => new Map<string, string | null>(), board)
  return sourcePeople(prisma, actor, visible, options)
}

/** Optional committed display never performs external person I/O. */
export const boardSourceAckForViewer = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, record: BoardSourceRecord,
): Promise<BoardSourceRecord> => (await sourcePeople(prisma, actor, [record], { presentation: 'committed' }))[0]!

export const getBoardSourceDetailForViewer = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, projectId: string, sourceId: string,
  description: Parameters<typeof getBoardSourceDetail>[3],
) => {
  const detail = await getBoardSourceDetail(prisma, projectId, sourceId, description)
  if (isBoardSourceError(detail)) return detail
  const [presented] = await boardSourceRecordsForViewer(prisma, actor, [detail])
  return presented ? { ...detail, ...presented } : { error: 'SOURCE_NOT_FOUND' as const }
}
