import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  TableColumnDefinitionSchema, TableColumnOrderSchema, TableColumnUpdateSchema, TableTypeChangePreviewRequestSchema,
  TableTypeChangePreviewSchema,
} from '@nessie/schemas'
import {
  addColumn, previewColumnTypeChange, removeColumn, reorderColumns, restoreColumn, teamDatabaseRefusal, updateColumn,
} from '@nessie/team-data'

import { createApiResponse } from '../../lib/api.js'
import { tableDetailResponse } from '../../services/tables/detail.js'
import type { RouteDeps } from '../types.js'
import type { TablesCall, TablesCalls } from './context.js'
import { failTable, parseTableInput } from './respond.js'
import { TABLES_ROOT, tableIdOf } from './tables.js'

// A table's columns: add, change (rename, describe, choices, type — a type
// change that would empty values is refused with the preview until it is
// repeated with `emptyUnconvertible`), remove, restore and reorder. Each
// answers the table's detail; the type preview answers what a change would
// empty. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Column changes"

const ColumnParams = z.object({ tableId: z.string().uuid(), columnId: z.string().uuid() }).strict()

const columnOf = (request: FastifyRequest, reply: FastifyReply): { tableId: string; columnId: string } | null => {
  const parsed = ColumnParams.safeParse(request.params)
  if (parsed.success) {
    return { tableId: parsed.data.tableId.toLowerCase(), columnId: parsed.data.columnId.toLowerCase() }
  }
  failTable(reply, teamDatabaseRefusal('not_available'))
  return null
}

export const registerTableColumnRoutes = (app: FastifyInstance, deps: RouteDeps, calls: TablesCalls): void => {
  const presenting = { prisma: deps.prisma, personDisplays: deps.personDisplays, teamData: deps.teamData }
  const settle = async (reply: FastifyReply, call: TablesCall, tableId: string, write: () => Promise<{
    seq: number | null }>) => {
    try {
      const { seq } = await write()
      await call.changed({ tableId, seq })
      return createApiResponse(await tableDetailResponse(presenting, call, tableId))
    } catch (error) { return failTable(reply, error) }
  }

  app.post(`${TABLES_ROOT}/:tableId/columns`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const tableId = call && tableIdOf(request, reply)
    const body = tableId && parseTableInput(TableColumnDefinitionSchema, request.body, reply)
    if (!call || !tableId || !body) return reply
    return settle(reply, call, tableId, () => addColumn(call.teamData, call.viewer, tableId, body))
  })

  app.post(`${TABLES_ROOT}/:tableId/columns/order`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const tableId = call && tableIdOf(request, reply)
    const body = tableId && parseTableInput(TableColumnOrderSchema, request.body, reply)
    if (!call || !tableId || !body) return reply
    return settle(reply, call, tableId, () => reorderColumns(call.teamData, call.viewer, tableId,
      body.columnIds.map((id) => id.toLowerCase())))
  })

  app.patch(`${TABLES_ROOT}/:tableId/columns/:columnId`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const ids = call && columnOf(request, reply)
    const body = ids && parseTableInput(TableColumnUpdateSchema, request.body, reply)
    if (!call || !ids || !body) return reply
    return settle(reply, call, ids.tableId,
      () => updateColumn(call.teamData, call.viewer, ids.tableId, ids.columnId, body))
  })

  /** What a type change would empty, asked before the person saves it; nothing changes. A read. */
  app.post(`${TABLES_ROOT}/:tableId/columns/:columnId/type-preview`, async (request, reply) => {
    const call = await calls.reader(request, reply)
    const ids = call && columnOf(request, reply)
    const body = ids && parseTableInput(TableTypeChangePreviewRequestSchema, request.body, reply)
    if (!call || !ids || !body) return reply
    try {
      const preview = await previewColumnTypeChange(call.teamData, call.viewer, ids.tableId, ids.columnId, body)
      return createApiResponse(TableTypeChangePreviewSchema.parse(preview))
    } catch (error) { return failTable(reply, error) }
  })

  app.delete(`${TABLES_ROOT}/:tableId/columns/:columnId`, async (request, reply) => {
    const call = await calls.action(request, reply)
    const ids = call && columnOf(request, reply)
    if (!call || !ids) return reply
    return settle(reply, call, ids.tableId, () => removeColumn(call.teamData, call.viewer, ids.tableId, ids.columnId))
  })

  app.post(`${TABLES_ROOT}/:tableId/columns/:columnId/restore`, async (request, reply) => {
    const call = await calls.action(request, reply)
    const ids = call && columnOf(request, reply)
    if (!call || !ids) return reply
    return settle(reply, call, ids.tableId,
      () => restoreColumn(call.teamData, call.viewer, ids.tableId, ids.columnId))
  })
}
