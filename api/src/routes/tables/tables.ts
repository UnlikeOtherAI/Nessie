import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  isAdminActor,
  TableBinResponseSchema,
  TableCreateRequestSchema,
  TableListResponseSchema,
  TableUpdateRequestSchema,
} from '@nessie/schemas'
import {
  createTable, deleteTable, emptyTableBin, listTables, readTableBin, restoreTable, teamDatabaseRefusal, updateTable,
} from '@nessie/team-data'

import { createApiResponse } from '../../lib/api.js'
import { readTableDetailResponse, tableDetailResponse } from '../../services/tables/detail.js'
import { presentTables } from '../../services/tables/present.js'
import type { RouteDeps } from '../types.js'
import type { TablesCalls } from './context.js'
import { failTable, parseTableInput } from './respond.js'

// Tables themselves: the list (which never creates a database), create
// (which creates it when there is none), read, change, the bin and back, and
// emptying the bin, which only an organisation owner or admin does.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

export const TABLES_ROOT = '/api/v1/tables'

const TableParams = z.object({ tableId: z.string().uuid() }).passthrough()

/** The table id from the path; one that is not an id names no table, and is not available. */
export const tableIdOf = (request: FastifyRequest, reply: FastifyReply): string | null => {
  const parsed = TableParams.safeParse(request.params)
  if (parsed.success) return parsed.data.tableId.toLowerCase()
  failTable(reply, teamDatabaseRefusal('not_available'))
  return null
}

export const registerTableRoutes = (app: FastifyInstance, deps: RouteDeps, calls: TablesCalls): void => {
  const presenting = { prisma: deps.prisma, personDisplays: deps.personDisplays, teamData: deps.teamData }

  app.get(TABLES_ROOT, async (request, reply) => {
    const call = await calls.reader(request, reply)
    if (!call) return reply
    try {
      const listed = await listTables(call.teamData, call.viewer)
      const tables = await presentTables(deps, call.actor, call.teamId, listed.tables)
      // Why creation failed is for the people who can act on it.
      const failureCode = isAdminActor(call.actor) ? listed.failureCode : undefined
      return createApiResponse(TableListResponseSchema.parse({ database: listed.database,
        ...(failureCode ? { failureCode } : {}), tables, limits: listed.limits }))
    } catch (error) { return failTable(reply, error) }
  })

  app.post(TABLES_ROOT, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const body = call && parseTableInput(TableCreateRequestSchema, request.body, reply)
    if (!call || !body) return reply
    try {
      const created = await createTable(call.teamData, call.viewer, body)
      await call.changed({ tableId: created.table.id, seq: created.seq })
      return createApiResponse(await tableDetailResponse(presenting, call, created.table.id))
    } catch (error) { return failTable(reply, error) }
  })

  app.get(`${TABLES_ROOT}/bin`, async (request, reply) => {
    const call = await calls.reader(request, reply)
    if (!call) return reply
    try {
      const bin = await readTableBin(call.teamData, call.viewer)
      const deletedTables = await presentTables(deps, call.actor, call.teamId, bin.deletedTables)
      const live = await presentTables(deps, call.actor, call.teamId, bin.tables.map((entry) => entry.table))
      return createApiResponse(TableBinResponseSchema.parse({ deletedTables,
        tables: bin.tables.map((entry, index) => ({ ...entry, table: live[index] })) }))
    } catch (error) { return failTable(reply, error) }
  })

  app.post(`${TABLES_ROOT}/bin/empty`, async (request, reply) => {
    const call = await calls.action(request, reply)
    if (!call || !deps.requireOrgAdmin(call.actor, reply)) return reply
    try {
      return createApiResponse(await emptyTableBin(call.teamData, call.viewer))
    } catch (error) { return failTable(reply, error) }
  })

  app.get(`${TABLES_ROOT}/:tableId`, async (request, reply) => {
    const call = await calls.reader(request, reply)
    const tableId = call && tableIdOf(request, reply)
    if (!call || !tableId) return reply
    try {
      return createApiResponse(await readTableDetailResponse(presenting, call, tableId))
    } catch (error) { return failTable(reply, error) }
  })

  app.patch(`${TABLES_ROOT}/:tableId`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const tableId = call && tableIdOf(request, reply)
    const body = tableId && parseTableInput(TableUpdateRequestSchema, request.body, reply)
    if (!call || !tableId || !body) return reply
    try {
      const updated = await updateTable(call.teamData, call.viewer, tableId, body)
      await call.changed({ tableId, seq: updated.seq })
      return createApiResponse(await tableDetailResponse(presenting, call, tableId))
    } catch (error) { return failTable(reply, error) }
  })

  app.delete(`${TABLES_ROOT}/:tableId`, async (request, reply) => {
    const call = await calls.action(request, reply)
    const tableId = call && tableIdOf(request, reply)
    if (!call || !tableId) return reply
    try {
      const deleted = await deleteTable(call.teamData, call.viewer, tableId)
      await call.changed({ tableId, seq: deleted.seq })
      return createApiResponse(await tableDetailResponse(presenting, call, tableId, { deleted: true }))
    } catch (error) { return failTable(reply, error) }
  })

  app.post(`${TABLES_ROOT}/:tableId/restore`, async (request, reply) => {
    const call = await calls.action(request, reply)
    const tableId = call && tableIdOf(request, reply)
    if (!call || !tableId) return reply
    try {
      const restored = await restoreTable(call.teamData, call.viewer, tableId)
      await call.changed({ tableId, seq: restored.seq })
      return createApiResponse(await tableDetailResponse(presenting, call, tableId))
    } catch (error) { return failTable(reply, error) }
  })
}
