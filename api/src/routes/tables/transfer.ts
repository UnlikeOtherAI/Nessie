import { isSelectedTeam } from '@nessie/db'
import {
  isAdminActor, TableExportRequestSchema, TableImportSourceRequestSchema, TableImportStartRequestSchema,
  type AuthorizedActionContext, type TableRefusal, type TableRefusalCode,
} from '@nessie/schemas'
import { canModifyProject } from '@nessie/team-admin'
import {
  exportTable, getImport, isTeamDataRefusal, previewImport, resolveTableViewerForUser, startImport,
  TableQueryRefusedError, TeamDataRefusalError, type TableViewer, type TeamDataDeps,
} from '@nessie/team-data'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { checkPolicy } from '../../services/policy.js'
import { resolveTableImportSource, type TableImportSourceDeps } from '../../services/tables/import-source.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import { createKnowledgeAccess } from '../knowledge-base-access.js'
import type { RouteDeps } from '../types.js'

/**
 * Tables › import and export (docs/plans/2026-11-17-team-databases/access-and-agents.md → "API").
 * Every route answers the selected team for a signed-in member and calls one
 * `@nessie/team-data` function. A preview stores nothing and creates no
 * database; starting an import is a person's, from a permitted browser
 * origin. Refusals use the one table refusal shape: its `code` is the
 * envelope's code and the rest rides in `details`.
 */

const ImportParams = z.object({ importId: z.string().uuid() }).strict()
const TableParams = z.object({ tableId: z.string().min(1).max(64) }).strict()

const DATABASE_STATUS: Partial<Record<TableRefusalCode, number>> = {
  database_being_created: 409, database_unavailable: 503, database_moving: 503, busy: 503, not_available: 404,
  query_too_slow: 422, import_too_many_rows: 422,
}

/** The status a refusal answers with: a limit is 422, a validation refusal 400. */
export const tableRefusalStatus = (code: TableRefusalCode): number =>
  DATABASE_STATUS[code] ?? (code.startsWith('limit_') ? 422 : 400)

const detailsOf = (refusal: TableRefusal, all?: readonly TableRefusal[]) => {
  const { code, message, ...details } = refusal
  void code
  void message
  return all && all.length > 1 ? { ...details, refusals: all } : details
}

export const sendTableRefusal = (reply: FastifyReply, error: TeamDataRefusalError): FastifyReply => {
  const { refusal } = error
  if (refusal.code === 'database_being_created') reply.header('Retry-After', '2')
  return sendApiError(reply, tableRefusalStatus(refusal.code), refusal.code, refusal.message, undefined,
    detailsOf(refusal, error instanceof TableQueryRefusedError ? error.refusals : undefined))
}

const notAvailable = () => new TeamDataRefusalError({ code: 'not_available', path: '',
  message: 'That does not exist or is not available to you.' })

export const registerTableTransferRoutes = (
  app: FastifyInstance, deps: RouteDeps, overrides: { source?: TableImportSourceDeps } = {},
): void => {
  const teamData: TeamDataDeps = { teamData: deps.teamData, prisma: deps.prisma }
  const knowledge = overrides.source ? null : createKnowledgeAccess(deps)
  const source: TableImportSourceDeps = overrides.source ?? {
    prisma: deps.prisma,
    fileService: deps.fileService,
    knowledgeAccessFor: async (actor) => {
      if (!knowledge || !(await checkPolicy(deps.prisma, actor, 'knowledge_page', 'read')).allowed) {
        throw notAvailable()
      }
      const viewer = await knowledge.buildViewer(actor)
      const disclosureViewer = knowledge.buildDisclosureViewer(viewer)
      if (!disclosureViewer) throw notAvailable()
      return { prisma: deps.prisma, organizationId: actor.tenant.organizationId, actorType: 'user', viewer,
        disclosureViewer }
    },
  }

  /** The person's table viewer in their selected team; built here until the tables routes share one. */
  const viewerFor = (actor: AuthorizedActionContext, teamId: string): Promise<TableViewer> =>
    resolveTableViewerForUser(deps.prisma, {
      organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
      isOrganizationAdmin: isAdminActor(actor),
    }, { canModifyProject })

  type Signed = { actor: AuthorizedActionContext; teamId: string }
  const act = async (
    request: FastifyRequest, reply: FastifyReply, options: { mutation: boolean },
    operation: (signed: Signed) => Promise<unknown>,
  ): Promise<unknown> => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (options.mutation && !requireMailMutationRequest(request, reply, deps)) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const teamId = actor.tenant.teamId
      if (!isSelectedTeam(teamId)) throw notAvailable()
      return await operation({ actor, teamId })
    } catch (error) {
      if (isTeamDataRefusal(error)) return sendTableRefusal(reply, error)
      throw error
    }
  }

  app.post('/api/tables/imports/preview', (request, reply) => act(request, reply, { mutation: false },
    async ({ actor, teamId }) => {
      const body = parseInput(TableImportSourceRequestSchema, request.body, reply)
      if (!body) return reply
      const file = await resolveTableImportSource(source, actor, teamId, body)
      const options = body.sheet === undefined ? {} : { sheet: body.sheet }
      return createApiResponse(await previewImport(teamData, file, options))
    }))

  app.post('/api/tables/imports', (request, reply) => act(request, reply, { mutation: true },
    async ({ actor, teamId }) => {
      const body = parseInput(TableImportStartRequestSchema, request.body, reply)
      if (!body) return reply
      const file = await resolveTableImportSource(source, actor, teamId, body.source)
      const started = await startImport(teamData, await viewerFor(actor, teamId), {
        source: file, mapping: body.mapping,
        ...(body.source.sheet !== undefined ? { sheet: body.source.sheet } : {}),
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
        ...(body.intoTable !== undefined ? { intoTable: body.intoTable } : {}),
      })
      return reply.code(202).send(createApiResponse(started))
    }))

  app.get('/api/tables/imports/:importId', (request, reply) => act(request, reply, { mutation: false },
    async ({ actor, teamId }) => {
      const params = parseInput(ImportParams, request.params, reply, 'params')
      if (!params) return reply
      return createApiResponse(await getImport(teamData, await viewerFor(actor, teamId), params.importId))
    }))

  app.post('/api/tables/:tableId/export', (request, reply) => act(request, reply, { mutation: false },
    async ({ actor, teamId }) => {
      const params = parseInput(TableParams, request.params, reply, 'params')
      const body = params && parseInput(TableExportRequestSchema, request.body, reply)
      if (!params || !body) return reply
      const file = await exportTable(teamData, await viewerFor(actor, teamId), {
        table: params.tableId, format: body.format, ...(body.query !== undefined ? { query: body.query } : {}),
      })
      return reply
        .header('Content-Type', file.mime)
        .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`)
        .send(file.body)
    }))
}
