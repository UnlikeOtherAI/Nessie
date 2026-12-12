import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { TableViewSaveRequestSchema, TableViewSchema, TableViewUpdateRequestSchema } from '@nessie/schemas'
import {
  createViewOfTable, deleteViewOfTable, listViewsOfTable, teamDatabaseRefusal, updateViewOfTable,
} from '@nessie/team-data'

import { createApiResponse } from '../../lib/api.js'
import type { TablesCalls } from './context.js'
import { failTable, parseTableInput } from './respond.js'
import { TABLES_ROOT, tableIdOf } from './tables.js'

// Saved views: a named query on one table and its layout, seen by everyone
// who sees the table. A view served after one of its columns was removed
// says what it dropped. Saving or deleting a view writes no history and
// announces nothing: a view is a way of looking, not data.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Saved views"

const ViewParams = z.object({ tableId: z.string().uuid(), viewId: z.string().uuid() }).strict()

const viewOf = (request: FastifyRequest, reply: FastifyReply): { tableId: string; viewId: string } | null => {
  const parsed = ViewParams.safeParse(request.params)
  if (parsed.success) return { tableId: parsed.data.tableId.toLowerCase(), viewId: parsed.data.viewId.toLowerCase() }
  failTable(reply, teamDatabaseRefusal('not_available'))
  return null
}

export const registerTableViewRoutes = (app: FastifyInstance, calls: TablesCalls): void => {
  app.get(`${TABLES_ROOT}/:tableId/views`, async (request, reply) => {
    const call = await calls.reader(request, reply)
    const tableId = call && tableIdOf(request, reply)
    if (!call || !tableId) return reply
    try {
      return createApiResponse(z.array(TableViewSchema).parse(await listViewsOfTable(call.teamData, call.viewer,
        tableId)))
    } catch (error) { return failTable(reply, error) }
  })

  app.post(`${TABLES_ROOT}/:tableId/views`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const tableId = call && tableIdOf(request, reply)
    const body = tableId && parseTableInput(TableViewSaveRequestSchema, request.body, reply)
    if (!call || !tableId || !body) return reply
    try {
      return createApiResponse(TableViewSchema.parse(await createViewOfTable(call.teamData, call.viewer, tableId,
        body)))
    } catch (error) { return failTable(reply, error) }
  })

  app.patch(`${TABLES_ROOT}/:tableId/views/:viewId`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const ids = call && viewOf(request, reply)
    const body = ids && parseTableInput(TableViewUpdateRequestSchema, request.body, reply)
    if (!call || !ids || !body) return reply
    try {
      return createApiResponse(TableViewSchema.parse(await updateViewOfTable(call.teamData, call.viewer, ids.tableId,
        ids.viewId, body)))
    } catch (error) { return failTable(reply, error) }
  })

  app.delete(`${TABLES_ROOT}/:tableId/views/:viewId`, async (request, reply) => {
    const call = await calls.action(request, reply)
    const ids = call && viewOf(request, reply)
    if (!call || !ids) return reply
    try {
      await deleteViewOfTable(call.teamData, call.viewer, ids.tableId, ids.viewId)
      return createApiResponse({ deleted: true })
    } catch (error) { return failTable(reply, error) }
  })
}
