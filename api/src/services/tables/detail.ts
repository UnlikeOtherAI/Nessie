import { TableDetailResponseSchema, type AuthorizedActionContext, type TableDetailResponse } from '@nessie/schemas'
import { getTableDetail, isTeamDataRefusal, type TableViewer, type TeamDataDeps } from '@nessie/team-data'

import type { RouteDeps } from '../../routes/types.js'
import { presentAccess, presentTables } from './present.js'

// `GET /api/v1/tables/:tableId`, and what every change to a table or its columns
// answers with, so the interface settles one shape: the table, its live
// columns, its views, what the viewer may do, and the limits.

export const tableDetailResponse = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'> & TeamDataDeps,
  call: { actor: AuthorizedActionContext; teamId: string; viewer: TableViewer },
  tableId: string,
  options: { deleted?: boolean } = {},
): Promise<TableDetailResponse> => {
  const detail = await getTableDetail(deps, call.viewer, tableId, options)
  const [table] = await presentTables(deps, call.actor, call.teamId, [detail.table])
  if (!table) throw new Error('[tables] presenting one table answered none')
  return TableDetailResponseSchema.parse({
    table,
    columns: detail.columns,
    views: detail.views,
    access: presentAccess(detail.access),
    limits: deps.teamData.settings.limits,
  })
}

/**
 * `GET /api/v1/tables/:tableId`: a live table, or one in the viewer's Recently
 * deleted, answered with `deletedAt` set, so a link to it lands on "This
 * table was deleted" with Restore table rather than on not found. A table the
 * viewer may not read, live or deleted, stays `not_available`.
 */
export const readTableDetailResponse = async (
  deps: Pick<RouteDeps, 'prisma' | 'personDisplays'> & TeamDataDeps,
  call: { actor: AuthorizedActionContext; teamId: string; viewer: TableViewer },
  tableId: string,
): Promise<TableDetailResponse> => {
  try {
    return await tableDetailResponse(deps, call, tableId)
  } catch (live) {
    if (!isTeamDataRefusal(live, 'not_available')) throw live
    try {
      return await tableDetailResponse(deps, call, tableId, { deleted: true })
    } catch (deleted) {
      if (isTeamDataRefusal(deleted, 'not_available')) throw live
      throw deleted
    }
  }
}
