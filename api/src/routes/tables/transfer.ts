import {
  TableExportRequestSchema, TableImportSourceRequestSchema, TableImportStartRequestSchema,
} from '@nessie/schemas'
import { exportTable, getImport, previewImport, startImport } from '@nessie/team-data'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse } from '../../lib/api.js'
import { checkPolicy } from '../../services/policy.js'
import {
  resolveTableImportSource, tableImportSourceDeps, type TableImportSourceDeps,
} from '../../services/tables/import-source.js'
import { createKnowledgeAccess } from '../knowledge-base-access.js'
import type { RouteDeps } from '../types.js'
import { createTablesCalls, type TablesCalls } from './context.js'
import { failTable, parseTableInput } from './respond.js'

/**
 * Tables › import and export (docs/plans/2026-11-17-team-databases/access-and-agents.md → "API").
 * Every route starts as the other `/api/v1/tables` routes do (`context.ts`):
 * Tables are on, a signed-in member, their selected team and their viewer.
 * A preview stores nothing and creates no database; starting an import is a
 * person's, from a permitted browser origin. Refusals take the one table
 * refusal reply (`respond.ts`).
 */

const ImportParams = z.object({ importId: z.string().uuid() }).strict()
const TableParams = z.object({ tableId: z.string().min(1).max(64) }).strict()

export const registerTableTransferRoutes = (
  app: FastifyInstance, deps: RouteDeps,
  overrides: { source?: TableImportSourceDeps; calls?: TablesCalls } = {},
): void => {
  const calls = overrides.calls ?? createTablesCalls(deps)
  const source: TableImportSourceDeps = overrides.source ?? tableImportSourceDeps({
    prisma: deps.prisma, fileService: deps.fileService, knowledge: createKnowledgeAccess(deps),
    mayReadDocuments: async (actor) => (await checkPolicy(deps.prisma, actor, 'knowledge_page', 'read')).allowed,
  })

  app.post('/api/v1/tables/imports/preview', async (request, reply) => {
    const call = await calls.reader(request, reply)
    const body = call && parseTableInput(TableImportSourceRequestSchema, request.body, reply)
    if (!call || !body) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const file = await resolveTableImportSource(source, call.actor, call.teamId, body)
      return createApiResponse(await previewImport(call.teamData, file, {
        ...(body.sheet !== undefined ? { sheet: body.sheet } : {}),
        ...(body.firstRowIsHeadings !== undefined ? { firstRowIsHeadings: body.firstRowIsHeadings } : {}),
      }))
    } catch (error) { return failTable(reply, error) }
  })

  app.post('/api/v1/tables/imports', async (request, reply) => {
    const call = await calls.mutator(request, reply)
    const body = call && parseTableInput(TableImportStartRequestSchema, request.body, reply)
    if (!call || !body) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const file = await resolveTableImportSource(source, call.actor, call.teamId, body.source)
      const started = await startImport(call.teamData, call.viewer, {
        origin: call.actor, source: file, mapping: body.mapping,
        ...(body.source.sheet !== undefined ? { sheet: body.source.sheet } : {}),
        ...(body.source.firstRowIsHeadings !== undefined
          ? { firstRowIsHeadings: body.source.firstRowIsHeadings } : {}),
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
        ...(body.intoTable !== undefined ? { intoTable: body.intoTable } : {}),
      })
      return reply.code(202).send(createApiResponse(started))
    } catch (error) { return failTable(reply, error) }
  })

  app.get('/api/v1/tables/imports/:importId', async (request, reply) => {
    const call = await calls.reader(request, reply)
    const params = call && parseTableInput(ImportParams, request.params, reply)
    if (!call || !params) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      return createApiResponse(await getImport(call.teamData, call.viewer, params.importId))
    } catch (error) { return failTable(reply, error) }
  })

  app.post('/api/v1/tables/:tableId/export', async (request, reply) => {
    const call = await calls.reader(request, reply)
    const params = call && parseTableInput(TableParams, request.params, reply)
    const body = params && parseTableInput(TableExportRequestSchema, request.body, reply)
    if (!call || !params || !body) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const file = await exportTable(call.teamData, call.viewer, {
        table: params.tableId, format: body.format, ...(body.query !== undefined ? { query: body.query } : {}),
      })
      return reply
        .header('Content-Type', file.mime)
        .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`)
        .send(file.body)
    } catch (error) { return failTable(reply, error) }
  })
}
