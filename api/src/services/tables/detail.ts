import { TableDetailResponseSchema, type AuthorizedActionContext, type TableDetailResponse } from '@nessie/schemas'
import { getTableDetail, type TableViewer, type TeamDataDeps } from '@nessie/team-data'

import type { RouteDeps } from '../../routes/types.js'
import { presentAccess, presentTables } from './present.js'

// `GET /api/tables/:tableId`, and what every change to a table or its columns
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
