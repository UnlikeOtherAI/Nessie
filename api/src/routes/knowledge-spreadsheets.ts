import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import {
  applySpreadsheetBatch,
  bootstrapSpreadsheet,
  createSpreadsheetPage,
  findInSpreadsheet,
  listSpreadsheetBatches,
  readSpreadsheetRange,
  replaceInSpreadsheet,
  restructureSpreadsheet,
} from '@nessie/knowledge'
import {
  SPREADSHEET_LIMITS,
  SpreadsheetOpBatchInputSchema,
  SpreadsheetSelectionSchema,
  parseA1Range,
} from '@nessie/schemas'
import type { FindScope } from '@nessie/spreadsheet'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  attachPageEnvelope,
  requireKnowledgePolicy,
  requireProjectId,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import {
  createPageOpener,
  createSpreadsheetRouteContext,
  spreadsheetReadServiceFor,
  sendSpreadsheetError,
  spreadsheetActorFor,
  spreadsheetAttribution,
  type SpreadsheetRouteContext,
} from './knowledge-spreadsheets-context.js'
import { A1RangeSchema, registerKnowledgeSpreadsheetEditRoutes } from './knowledge-spreadsheets-edits.js'
import { registerKnowledgeSpreadsheetFilterRoutes } from './knowledge-spreadsheets-filters.js'
import { registerKnowledgeSpreadsheetIoRoutes } from './knowledge-spreadsheets-io.js'

/**
 * The spreadsheet REST surface.
 *
 * Permissions are the kind's siblings' exactly: create is
 * `accessSpaceForPageCreate` + `page:create`; bootstrap, catch-up, read, find
 * and export are `accessPageSpace(read)` — which also enforces
 * every-version-readable; batches, structure, filters, replace,
 * save-version and restore are `accessPageSpace(write)` + `page:edit`.
 *
 * A person-to-person share (`KnowledgePageShare`) reaches all of it through
 * those same two helpers and nowhere else: a `view` share opens every read
 * door above and none of the write ones, an `edit` share opens both, and the
 * acts the documents contract reserves to the owner — publish, move, delete,
 * re-share — are not on this surface at all.
 *
 * **The batch summary is never read on this path.** Access is decided from the
 * actor context and the page's space before `applySpreadsheetBatch` is called,
 * and the summary travels to the write door as a separate argument.
 */

const CreateSpreadsheetBodySchema = z.object({
  title: z.string().min(1).max(512),
  parentPageId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
})

const OpsQuerySchema = z.object({
  afterSeq: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(SPREADSHEET_LIMITS.opsCatchUpPageSize).optional(),
})

const RangeQuerySchema = z.object({
  sheet: z.coerce.number().int().min(0).default(0),
  a1: z.string().min(1).max(64),
  values: z.enum(['formatted', 'both']).default('formatted'),
})

const FindQuerySchema = z.object({
  q: z.string().min(1).max(1_000),
  sheet: z.coerce.number().int().min(0).optional(),
  /** Search only this range of `sheet`. */
  a1: A1RangeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  matchCase: z.enum(['true', 'false']).optional(),
  wholeCell: z.enum(['true', 'false']).optional(),
  regex: z.enum(['true', 'false']).optional(),
  inFormulas: z.enum(['true', 'false']).optional(),
})

const ReplaceBodySchema = z.object({
  query: z.string().min(1).max(1_000),
  replacement: z.string().max(SPREADSHEET_LIMITS.maxCellTextChars),
  clientOpId: z.string().uuid().optional(),
  sheet: z.number().int().min(0).optional(),
  matchCase: z.boolean().optional(),
  wholeCell: z.boolean().optional(),
  regex: z.boolean().optional(),
  inFormulas: z.boolean().optional(),
  /** Where to look. Without it, `sheet` alone decides: that sheet, or every one. */
  scope: z.enum(['workbook', 'sheet', 'range']).optional(),
  /** The range for `scope: 'range'`, or the match to replace for `all: false`. */
  selection: SpreadsheetSelectionSchema.optional(),
  /** `false` replaces only the match in the first cell of `selection`. */
  all: z.boolean().optional(),
}).superRefine(({ all, scope, selection, sheet }, context) => {
  // Only an unscoped request may infer workbook scope from a missing sheet.
  // An incomplete single-cell or range request must never widen the write.
  const needsSelection = all === false || scope === 'range'
  if ((needsSelection || scope === 'sheet') && sheet === undefined) {
    context.addIssue({ code: 'custom', path: ['sheet'], message: 'Choose a sheet for this replacement.' })
  }
  if (needsSelection && !selection) {
    context.addIssue({ code: 'custom', path: ['selection'], message: 'Choose the cells to replace.' })
  }
})

type ReplaceBody = z.infer<typeof ReplaceBodySchema>

const replaceScopeOf = (body: ReplaceBody): { scope?: FindScope } => {
  const { selection, sheet } = body
  if (sheet === undefined) return {}
  if (body.all === false && selection) {
    const { r0, c0 } = selection
    return { scope: { kind: 'range', sheet, range: { r0, c0, r1: r0, c1: c0 } } }
  }
  if (body.scope === 'workbook') return {}
  if (body.scope === 'range' && selection) return { scope: { kind: 'range', sheet, range: selection } }
  return { scope: { kind: 'sheet', sheet } }
}

const RestructureBodySchema = z.object({
  clientOpId: z.string().uuid().optional(),
  action: z.unknown(),
})

export const registerKnowledgeSpreadsheetRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  /**
   * Built once per process by the composition root — the model cache and the
   * presence budget are its closure state, and the io, live and restore paths
   * all have to share exactly this instance.
   */
  spreadsheetContext?: SpreadsheetRouteContext,
): void => {
  const context: SpreadsheetRouteContext = spreadsheetContext ?? createSpreadsheetRouteContext(deps)
  const { service, access } = context
  const { prisma, requireActorContext } = deps
  const { buildViewer, accessSpaceForPageCreate } = access

  // A page that is not a spreadsheet is the same 404 as a missing one, so the
  // routes reveal nothing about a page the caller cannot see.
  const openPage = createPageOpener(access, {
    accepts: (page) => page.kind === 'spreadsheet',
    notFoundMessage: 'Spreadsheet not found',
  })

  // ─── Create ───────────────────────────────────────────────────────────────
  app.post('/api/v1/knowledge/spaces/:spaceId/spreadsheets', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(CreateSpreadsheetBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { spaceId } = routeParams(request.params, 'spaceId')
    const viewer = await buildViewer(actorContext)
    // Creating at the space root takes the space's write grant and never
    // consults shares; creating *under* a page an `edit` share reaches is
    // writing inside the grant's subtree, which the documents contract allows
    // (data-and-api.md §2, "What an edit grant is"). One helper answers both.
    const space = await accessSpaceForPageCreate(
      actorContext,
      spaceId,
      viewer,
      body.parentPageId ?? null,
      reply,
    )
    if (!space) return reply
    const projectId = requireProjectId(actorContext, body.projectId ?? space.projectId, reply)
    if (!projectId) return reply

    try {
      const page = await createSpreadsheetPage(service, {
        organizationId: actorContext.tenant.organizationId,
        spaceId,
        projectId: space.projectId,
        title: body.title,
        parentPageId: body.parentPageId ?? null,
        taskId: body.taskId ?? null,
        authorId: actorContext.actor.actorId,
        authorType: actorContext.actor.actorType === 'agent' ? 'agent' : 'user',
        createdBy: actorContext.actor.actorId,
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.page.created',
        resourceType: 'knowledge_page',
        resourceId: page.id,
        outcome: 'success',
        metadata: { spaceId, title: page.title, kind: 'spreadsheet' },
        ...requestIds(request),
      })
      return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  // ─── Bootstrap and catch-up ───────────────────────────────────────────────
  app.get('/api/v1/knowledge/pages/:pageId/spreadsheet', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const opened = await openPage(actorContext, pageId, 'read', reply)
    if (!opened) return reply
    try {
      return createApiResponse(
        await bootstrapSpreadsheet(spreadsheetReadServiceFor(deps, service, actorContext), {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          viewer: {
            canWrite: opened.canWrite,
            actor: await spreadsheetActorFor(deps, actorContext),
          },
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  app.get('/api/v1/knowledge/pages/:pageId/spreadsheet/ops', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const query = parseInput(OpsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    try {
      return createApiResponse(
        await listSpreadsheetBatches(spreadsheetReadServiceFor(deps, service, actorContext), {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          afterSeq: query.afterSeq ?? 0,
          ...(query.limit === undefined ? {} : { limit: query.limit }),
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  // ─── The write door ───────────────────────────────────────────────────────
  app.post('/api/v1/knowledge/pages/:pageId/spreadsheet/ops', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit'))) return reply
    const body = parseInput(SpreadsheetOpBatchInputSchema, request.body, reply)
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    // Access is settled here, from the actor context and the page's space.
    // `body.summary` has not been read and never will be on this path.
    if (!(await openPage(actorContext, pageId, 'write', reply))) return reply

    try {
      const result = await applySpreadsheetBatch(
        service,
        {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          clientOpId: body.clientOpId,
          actor: await spreadsheetActorFor(deps, actorContext),
          attribution: spreadsheetAttribution(actorContext),
          source: {
            kind: 'client',
            diffs: Buffer.from(body.diffs, 'base64'),
            baseSeq: body.baseSeq,
          },
        },
        body.summary,
      )
      return createApiResponse(result)
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  app.post('/api/v1/knowledge/pages/:pageId/spreadsheet/structure', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit'))) return reply
    const body = parseInput(RestructureBodySchema, request.body, reply)
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'write', reply))) return reply
    try {
      return createApiResponse(
        await restructureSpreadsheet(service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          actor: await spreadsheetActorFor(deps, actorContext),
          attribution: spreadsheetAttribution(actorContext),
          ...(body.clientOpId ? { clientOpId: body.clientOpId } : {}),
          action: body.action as Parameters<typeof restructureSpreadsheet>[1]['action'],
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  app.post('/api/v1/knowledge/pages/:pageId/spreadsheet/replace', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit'))) return reply
    const body = parseInput(ReplaceBodySchema, request.body, reply)
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'write', reply))) return reply
    try {
      return createApiResponse(
        await replaceInSpreadsheet(service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          actor: await spreadsheetActorFor(deps, actorContext),
          attribution: spreadsheetAttribution(actorContext),
          ...(body.clientOpId ? { clientOpId: body.clientOpId } : {}),
          options: {
            query: body.query,
            replacement: body.replacement,
            ...replaceScopeOf(body),
            ...(body.matchCase === undefined ? {} : { matchCase: body.matchCase }),
            ...(body.wholeCell === undefined ? {} : { wholeCell: body.wholeCell }),
            ...(body.regex === undefined ? {} : { regex: body.regex }),
            ...(body.inFormulas === undefined ? {} : { inFormulas: body.inFormulas }),
          },
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  // ─── Reads ────────────────────────────────────────────────────────────────
  app.get('/api/v1/knowledge/pages/:pageId/spreadsheet/range', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const query = parseInput(RangeQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    try {
      return createApiResponse(
        await readSpreadsheetRange(service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          sheet: query.sheet ?? 0,
          range: parseA1Range(query.a1),
          withContent: query.values === 'both',
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  app.get('/api/v1/knowledge/pages/:pageId/spreadsheet/find', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const query = parseInput(FindQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    if (!(await openPage(actorContext, pageId, 'read', reply))) return reply
    try {
      return createApiResponse(
        await findInSpreadsheet(service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          query: query.q,
          ...(query.sheet === undefined
            ? {}
            : {
                scope: query.a1
                  ? { kind: 'range' as const, sheet: query.sheet, range: query.a1 }
                  : { kind: 'sheet' as const, sheet: query.sheet },
              }),
          ...(query.limit === undefined ? {} : { limit: query.limit }),
          matchCase: query.matchCase === 'true',
          wholeCell: query.wholeCell === 'true',
          regex: query.regex === 'true',
          inFormulas: query.inFormulas === 'true',
        }),
      )
    } catch (error) {
      return sendSpreadsheetError(reply, error)
    }
  })

  registerKnowledgeSpreadsheetEditRoutes(app, deps, context, openPage)
  registerKnowledgeSpreadsheetFilterRoutes(app, deps, context, openPage)
  registerKnowledgeSpreadsheetIoRoutes(app, deps, context)
}
