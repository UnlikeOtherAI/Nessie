import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import {
  editSpreadsheet,
  readSpreadsheetColumnValues,
  readSpreadsheetLayout,
  readSpreadsheetWindow,
  stepSpreadsheetHistory,
} from '@nessie/knowledge'
import {
  A1Schema,
  SPREADSHEET_LIMITS,
  SpreadsheetEditInputSchema,
  SpreadsheetHistoryInputSchema,
  parseA1Range,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import {
  sendSpreadsheetError,
  spreadsheetActorFor,
  spreadsheetAttribution,
  type OpenKnowledgePage,
  type SpreadsheetRouteContext,
} from './knowledge-spreadsheets-context.js'

/**
 * The surface for an app that draws the grid itself and has no engine: the
 * layout and a window of cells to read, typed changes and undo to write.
 *
 * Its own module for the 500-line budget. The grants, the helper that checks
 * them and the write door behind it are the ones `/ops` uses.
 */

/** An A1 range as a selection; a column past the grid is a bad request, not a fault. */
export const A1RangeSchema = A1Schema.transform((a1, context) => {
  try {
    return parseA1Range(a1)
  } catch {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'expected an A1 range inside the grid' })
    return z.NEVER
  }
})

const SheetQuery = z.coerce.number().int().min(0).max(SPREADSHEET_LIMITS.maxSheets - 1)

const LayoutQuerySchema = z.object({
  /** Without it, the first sheet a person can see. */
  sheet: SheetQuery.optional(),
})

const WindowQuerySchema = z.object({ sheet: SheetQuery, a1: A1RangeSchema })

export const registerKnowledgeSpreadsheetEditRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  context: SpreadsheetRouteContext,
  openPage: OpenKnowledgePage,
): void => {
  const { requireActorContext } = deps
  const { service } = context

  // ─── Reads ────────────────────────────────────────────────────────────────
  app.get('/api/v1/knowledge/pages/:pageId/spreadsheet/layout', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const query = parseInput(LayoutQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const opened = await openPage(actorContext, pageId, 'read', reply)
    if (!opened) return reply
    try {
      return createApiResponse(
        await readSpreadsheetLayout(service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          ...(query.sheet === undefined ? {} : { sheet: query.sheet }),
          canWrite: opened.canWrite,
          actorId: actorContext.actor.actorId,
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  app.get('/api/v1/knowledge/pages/:pageId/spreadsheet/window', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const query = parseInput(WindowQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    try {
      return createApiResponse(
        await readSpreadsheetWindow(service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          sheet: query.sheet,
          range: query.a1,
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  /** What a filter's list offers: the different values of the range's first column. */
  app.get('/api/v1/knowledge/pages/:pageId/spreadsheet/column-values', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const query = parseInput(WindowQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    try {
      return createApiResponse(
        await readSpreadsheetColumnValues(service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          sheet: query.sheet,
          column: query.a1.c0,
          firstRow: query.a1.r0,
          lastRow: query.a1.r1,
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  // ─── Writes ───────────────────────────────────────────────────────────────
  app.post('/api/v1/knowledge/pages/:pageId/spreadsheet/edits', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit'))) return reply
    const body = parseInput(SpreadsheetEditInputSchema, request.body, reply)
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'write', reply))) return reply
    const { clientOpId, ...edit } = body
    try {
      return createApiResponse(
        await editSpreadsheet(
          service,
          {
            actor: await spreadsheetActorFor(deps, actorContext),
            attribution: spreadsheetAttribution(actorContext),
            clientOpId,
          },
          { ...edit, organizationId: actorContext.tenant.organizationId, pageId },
        ),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  app.post('/api/v1/knowledge/pages/:pageId/spreadsheet/undo', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit'))) return reply
    const body = parseInput(SpreadsheetHistoryInputSchema, request.body, reply)
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'write', reply))) return reply
    const { clientOpId, ...step } = body
    try {
      return createApiResponse(
        await stepSpreadsheetHistory(
          service,
          {
            actor: await spreadsheetActorFor(deps, actorContext),
            attribution: spreadsheetAttribution(actorContext),
            clientOpId,
          },
          { ...step, organizationId: actorContext.tenant.organizationId, pageId },
        ),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })
}
