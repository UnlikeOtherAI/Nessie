import type { FastifyInstance } from 'fastify'
import {
  SPREADSHEET_IMPORT_LIMITS,
  invalidRequest,
  pinKnowledgeTransformationSource,
  exportSpreadsheet,
  stageFileConversion,
  stageSpreadsheetImport,
  type XlsxImportWarning,
} from '@nessie/knowledge'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readStreamCapped } from '../lib/markdown.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  attachPageEnvelope,
  requireKnowledgePolicy,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import {
  sendSpreadsheetError,
  spreadsheetActorFor,
  spreadsheetAttribution,
  type SpreadsheetRouteContext,
} from './knowledge-spreadsheets-context.js'

/**
 * Import, convert and export.
 *
 * **The API never parses a workbook.** `fromXlsx` plus `evaluate()` on a
 * foreign file writes one diagnostic line per affected cell to fd 1 from a
 * Rust thread — tens of thousands for a small workbook — and a failed write
 * panics inside the napi call and kills the process, which `try`/`catch`
 * cannot see. On an API replica that is every open stream in the building. So
 * the route does everything that is safe without the engine (sniff the format,
 * apply the caps, derive the loss list, create the page and store the upload)
 * and enqueues the parse for the worker, which answers `202`.
 *
 * `@nessie/knowledge`'s engine module makes that a capability rather than a
 * convention: parsing throws in a process that has not been granted it, so a
 * later route cannot reintroduce the hazard by calling the wrong function.
 *
 * Export is different and stays here: `saveToXlsx` renders a model this
 * process built, emits no diagnostics, and its one abort mode (a missing
 * parent directory) is closed by the temp-directory helper.
 */

/**
 * The worker topic the parse rides. The transactional staging service publishes it;
 * `worker/src/control/spreadsheet-import.ts` is its only consumer.
 */
export const SPREADSHEET_IMPORT_TOPIC = 'spreadsheet.import'

const CreationKeySchema = z.string().uuid().optional()

const ImportQuerySchema = z.object({
  title: z.string().min(1).max(512).optional(),
  parentPageId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
})

const ConvertBodySchema = z.object({
  title: z.string().min(1).max(512).optional(),
})

const ExportQuerySchema = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  sheet: z.coerce.number().int().min(0).optional(),
  versionId: z.string().uuid().optional(),
})

export const registerKnowledgeSpreadsheetIoRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  context: SpreadsheetRouteContext,
): void => {
  const { prisma, requireActorContext } = deps
  const { service, access } = context
  const { buildViewer, accessPageSpace, accessSpaceForPageCreate } = access

  app.post('/api/knowledge-base/spaces/:spaceId/spreadsheets/import', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const creationKey = CreationKeySchema.safeParse(request.headers['idempotency-key'])
    if (!creationKey.success) return sendApiError(reply, 400, 'INVALID_REQUEST', 'Invalid creation key')
    const query = parseInput(ImportQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { spaceId } = request.params as { spaceId: string }
    const viewer = await buildViewer(actorContext)
    // Same rule as creating an empty one: the space's write grant, or an `edit`
    // share on the parent the workbook is being filed under.
    const space = await accessSpaceForPageCreate(
      actorContext,
      spaceId,
      viewer,
      query.parentPageId ?? null,
      reply,
    )
    if (!space) return reply

    const file = await request.file()
    if (!file) return sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
    const bytes = await readStreamCapped(file.file, SPREADSHEET_IMPORT_LIMITS.maxImportBytes, { drain: true })
    if (!bytes) {
      return sendApiError(reply, 413, 'FILE_TOO_LARGE', 'That workbook exceeds the import limit')
    }
    const filename = file.filename || 'workbook.xlsx'

    try {
      const staged = await stageSpreadsheetImport(service, {
        organizationId: actorContext.tenant.organizationId,
        spaceId,
        projectId: space.projectId,
        title: query.title ?? filename.replace(/\.[^.]+$/, ''),
        filename,
        bytes,
        parentPageId: query.parentPageId ?? null,
        taskId: query.taskId ?? null,
        actor: await spreadsheetActorFor(deps, actorContext),
        attribution: spreadsheetAttribution(actorContext),
        createdBy: actorContext.actor.actorId,
        creationKey: creationKey.data,
        revalidate: async () => {
          const fresh = await buildViewer(actorContext)
          if (!await accessSpaceForPageCreate(actorContext, spaceId, fresh, query.parentPageId ?? null, reply)) {
            throw new Error('Import destination access changed')
          }
        },
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.spreadsheet.imported',
        resourceType: 'knowledge_page',
        resourceId: staged.page.id,
        outcome: 'success',
        metadata: {
          spaceId,
          filename,
          attachmentId: staged.attachmentId,
          warnings: staged.warnings.map((warning: XlsxImportWarning) => warning.code),
        },
        ...requestIds(request),
      })
      // 202: the page exists and is reachable now, and the workbook lands when
      // the worker has parsed it. The pane watches the live lane for the
      // `restore` batch that says it arrived.
      return reply.code(202).send(
        createApiResponse({
          page: attachPageEnvelope(staged.page, decision),
          status: 'importing',
          warnings: staged.warnings,
        }),
      )
    } catch (error) {
      if (reply.sent) return reply
      return sendSpreadsheetError(reply, error)
    }
  })

  app.post('/api/knowledge-base/pages/:pageId/convert-to-spreadsheet', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const creationKey = CreationKeySchema.safeParse(request.headers['idempotency-key'])
    if (!creationKey.success) return sendApiError(reply, 400, 'INVALID_REQUEST', 'Invalid creation key')
    const body = parseInput(ConvertBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { pageId } = request.params as { pageId: string }
    const source = await access.provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!source) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    // Converting reads the original's bytes, so it takes write on the source —
    // not just read.
    if (!(await accessPageSpace(actorContext, source, viewer, 'write', reply))) return reply
    // It also *creates* a page, at the source's own parent. Write on the source
    // is not enough to authorize that on its own: an `edit` share on a file
    // sitting at the root of somebody's personal space would otherwise put a
    // new page at that root, which the documents contract reserves to the owner
    // (data-and-api.md §2 — "create at the space root never consults shares").
    // Inside a shared folder the same check passes, which is the case that
    // should work.
    if (
      (await accessSpaceForPageCreate(
        actorContext,
        source.spaceId,
        viewer,
        source.parentPageId,
        reply,
      )) === null
    ) return reply

    try {
      if (source.kind !== 'file') {
        throw invalidRequest('Only an uploaded file can be opened as a spreadsheet', { pageId })
      }
      const history = await access.provider.listVersions(actorContext.tenant.organizationId, pageId)
      const version = history.find(row => row.id === source.latestVersion?.id)
      if (!version?.attachmentId || !access.canReadVersion(viewer, version)) {
        return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Source version not found')
      }
      const staged = await stageFileConversion(service, {
        source: pinKnowledgeTransformationSource(source, version, history),
        creationKey: creationKey.data,
        revalidate: async () => {
          const fresh = await buildViewer(actorContext)
          if (!await accessPageSpace(actorContext, source, fresh, 'write', reply)
            || !await accessSpaceForPageCreate(actorContext, source.spaceId, fresh, source.parentPageId, reply)) {
            throw new Error('Conversion access changed')
          }
        },
        organizationId: actorContext.tenant.organizationId,
        pageId,
        actor: await spreadsheetActorFor(deps, actorContext),
        attribution: spreadsheetAttribution(actorContext),
        ...(body.title ? { title: body.title } : {}),
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.spreadsheet.imported',
        resourceType: 'knowledge_page',
        resourceId: staged.page.id,
        outcome: 'success',
        metadata: {
          convertedFromPageId: pageId,
          attachmentId: staged.attachmentId,
          warnings: staged.warnings.map((warning: XlsxImportWarning) => warning.code),
        },
        ...requestIds(request),
      })
      return reply.code(202).send(
        createApiResponse({
          page: attachPageEnvelope(staged.page, decision),
          status: 'importing',
          warnings: staged.warnings,
        }),
      )
    } catch (error) {
      if (reply.sent) return reply
      return sendSpreadsheetError(reply, error)
    }
  })

  app.get('/api/knowledge-base/pages/:pageId/spreadsheet/export', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!(await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read'))) return reply
    const query = parseInput(ExportQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = request.params as { pageId: string }
    const page = await access.provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page || page.kind !== 'spreadsheet') {
      return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Spreadsheet not found')
    }
    const viewer = await buildViewer(actorContext)
    // `accessPageSpace` also enforces every-version-readable, which is what
    // makes exporting a *version* safe without a second disclosure check.
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply

    try {
      const rendition = await exportSpreadsheet(service, {
        organizationId: actorContext.tenant.organizationId,
        pageId,
        format: query.format ?? 'xlsx',
        ...(query.sheet === undefined ? {} : { sheet: query.sheet }),
        ...(query.versionId ? { versionId: query.versionId } : {}),
      })
      return reply
        .header('Content-Type', rendition.mime)
        .header(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(rendition.filename)}`,
        )
        .send(rendition.bytes)
    } catch (error) {
      if (reply.sent) return reply
      return sendSpreadsheetError(reply, error)
    }
  })
}
