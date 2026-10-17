import type { PrismaClient } from '@prisma/client'
import { parseLinearBoardConfig, type BoardRecord, type BoardSourceRecord } from '@nessie/schemas'
import { mapBoardSource } from './board-source-structure.js'
import { linearReadableProjectIds } from './linear-board-reader.js'
import { readLinearBoardProjection } from './linear-board-projection.js'
import { resolveProjectAccess } from './project-access.js'
import type { ProjectViewer } from './project-structure.js'
import type { TicketPersonNames } from './ticket-actor-display.js'

/** Source strips never report inaccessible canonical ticket counts or destination metadata. */
export const projectManagedSourceRecords = async (
  prisma: PrismaClient, records: readonly BoardSourceRecord[], viewer: ProjectViewer,
  personNames: TicketPersonNames, board?: BoardRecord,
): Promise<BoardSourceRecord[]> => {
  const sourceIds = [...new Set([...records.filter(row => row.managedBoards).map(row => row.id),
    ...(board?.managedSourceId ? [board.managedSourceId] : [])])]
  const sources = await prisma.boardSource.findMany({ where: { organizationId: viewer.organizationId,
    id: { in: sourceIds } },
  include: { connection: { select: { ownerUserId: true, externalTenantId: true } } } })
  const names = await personNames(sources.map(source => source.connection.ownerUserId))
  const visible: BoardSourceRecord[] = records.filter(record =>
    !record.managedBoards && record.id !== board?.managedSourceId)
  for (const source of sources) {
    const config = parseLinearBoardConfig(source.linearBoardConfig)
    if (await resolveProjectAccess(prisma, viewer, source.projectId) !== 'full') continue
    if (!config) continue
    const displayBoardId = board?.id ?? config.aggregateBoardId
    const ids = await linearReadableProjectIds(prisma, displayBoardId, viewer)
    const projection = await readLinearBoardProjection(prisma, displayBoardId, ids ?? [])
    const count = await prisma.taskExternalLink.count({ where: { sourceId: source.id,
      task: { is: projection?.where ?? { id: { in: [] } } } } })
    const record = mapBoardSource({ ...source, _count: { links: count } })
    visible.push({ ...record, connectionOwnerDisplayName: names.get(record.connectionOwnerUserId) ?? null })
  }
  return visible
}
