import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  TableHistoryResponseSchema,
  TableQueryDraftRequestSchema,
  TableQueryDraftResponseSchema,
  TableQueryResultSchema,
  TableWriteRowsRequestSchema,
  TableWriteRowsResultSchema,
} from '@nessie/schemas'
import { loadTableQueryScope, queryTable, readTableHistory, writeRows } from '@nessie/team-data'

import { createApiResponse } from '../../lib/api.js'
import { presentHistory, presentWriteResult } from '../../services/tables/present.js'
import { draftTableQuery } from '../../services/tables/query-draft.js'
import type { RouteDeps } from '../types.js'
import { TABLES_TIME_ZONE, type TablesCalls } from './context.js'
import { failTable, parseTableInput } from './respond.js'
import { TABLES_ROOT, tableIdOf } from './tables.js'

// A table's rows: a query, a plain-language draft of one, a write in any
// mode, and the history. docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const HistoryQuerySchema = z.object({
  cursor: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict()

export const registerTableRowRoutes = (app: FastifyInstance, deps: RouteDeps, calls: TablesCalls): void => {
  /**
   * The body is the query document itself, refused by the validator with a
   * pointer into it. A person's page is at most 1,000 rows or groups, the
   * document's own `take` limit; its `from` must be this table's key.
   */
  app.post(`${TABLES_ROOT}/:tableId/query`, async (request, reply) => {
    const call = await calls.reader(request, reply)
    const tableId = call && tableIdOf(request, reply)
    if (!call || !tableId) return reply
    try {
      const result = await queryTable(call.teamData, call.viewer, tableId, request.body,
        { timeZone: TABLES_TIME_ZONE })
      return createApiResponse(TableQueryResultSchema.parse(result))
    } catch (error) { return failTable(reply, error) }
  })

  /** Spends the team's model on the person's behalf, so it is a person's act from a permitted origin. */
  app.post(`${TABLES_ROOT}/:tableId/query-draft`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const tableId = call && tableIdOf(request, reply)
    const body = tableId && parseTableInput(TableQueryDraftRequestSchema, request.body, reply)
    if (!call || !tableId || !body) return reply
    try {
      const scope = await loadTableQueryScope(call.teamData, call.viewer, tableId)
      const draft = await draftTableQuery({ modelClient: deps.sharedModelClient, actor: call.actor,
        teamId: call.teamId, text: body.text, ...scope })
      return createApiResponse(TableQueryDraftResponseSchema.parse(draft))
    } catch (error) { return failTable(reply, error) }
  })

  /** `writeRows` in any mode. The path names the table; the body's `table` key is not used to find it. */
  app.post(`${TABLES_ROOT}/:tableId/rows`, async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const tableId = call && tableIdOf(request, reply)
    const body = tableId && parseTableInput(TableWriteRowsRequestSchema, request.body, reply)
    if (!call || !tableId || !body) return reply
    try {
      const result = await writeRows(call.teamData, call.viewer, { ...body, table: tableId },
        { timeZone: TABLES_TIME_ZONE })
      await call.changed({ tableId, seq: result.seq })
      const presented = await presentWriteResult(deps, call.actor, call.teamId, result)
      return createApiResponse(TableWriteRowsResultSchema.parse(presented))
    } catch (error) { return failTable(reply, error) }
  })

  app.get(`${TABLES_ROOT}/:tableId/history`, async (request, reply) => {
    const call = await calls.reader(request, reply)
    const tableId = call && tableIdOf(request, reply)
    const query = tableId && parseTableInput(HistoryQuerySchema, request.query ?? {}, reply)
    if (!call || !tableId || !query) return reply
    try {
      const history = await readTableHistory(call.teamData, call.viewer, tableId, query)
      const entries = await presentHistory(deps, call.actor, call.teamId, history.entries)
      return createApiResponse(TableHistoryResponseSchema.parse({ entries,
        ...(history.cursor ? { cursor: history.cursor } : {}) }))
    } catch (error) { return failTable(reply, error) }
  })
}
