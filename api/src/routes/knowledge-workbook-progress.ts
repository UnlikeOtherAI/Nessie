import { routeParams } from '../lib/request-input.js'
import { createReadStream } from 'node:fs'
import type { Readable } from 'node:stream'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { WorkbookPreviewQuerySchema, WorkbookProgressUpdateSchema } from '@nessie/schemas'
import {
  KnowledgePageRevisionConflictError, readWorkbookPreview, renderAnnotatedWorkbook,
  TaskSetSourceError, WORKBOOK_PROGRESS_FIELDS,
} from '@nessie/knowledge'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  actorAuthorType, attachPageEnvelope, createKnowledgeAccess, requireAgentCoreDocumentEditAuthority,
  requireKnowledgePolicy, type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { FileDraftRevisionQuery, hasFileDraftRevision } from './knowledge-base-file-access.js'
import { createWorkbookProgressAccess, workbookProgressForSheet } from './knowledge-workbook-progress-access.js'

export const registerKnowledgeWorkbookProgressRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const access = createKnowledgeAccess(deps)
  const progress = createWorkbookProgressAccess(deps)
  app.post('/api/v1/knowledge/pages/:pageId/workbook-progress', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const body = parseInput(WorkbookProgressUpdateSchema, request.body, reply, 'body')
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const page = await access.provider.getPage(actor.tenant.organizationId, pageId)
    if (!page || page.kind !== 'file') return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'File not found')
    const viewer = await access.buildViewer(actor)
    if (!await access.accessPageSpace(actor, page, viewer, 'write', reply)) return reply
    if (!await requireAgentCoreDocumentEditAuthority(deps, actor, pageId, reply)) return reply
    try {
      const source = await progress.source(actor, pageId, body.sourceVersionId)
      const observed = { id: body.sourceVersionId, draftRevision: source.draftRevision }
      if (!hasFileDraftRevision(source, body.sourceDraftRevision ?? 0)) {
        throw new KnowledgePageRevisionConflictError(page.revision)
      }
      if (body.progressPageId) {
        await progress.resolve(actor, page, observed, body.sheet, undefined, {
          sourceVersionId: body.sourceVersionId, sourceDraftRevision: source.draftRevision,
          sheet: body.sheet, progressPageId: body.progressPageId,
        })
        const opened = await deps.fileService.openStream(source.attachmentId, actor.tenant.organizationId)
        if (!opened) throw new TaskSetSourceError('source_unavailable', 'The original workbook bytes are unavailable.')
        await readWorkbookPreview(opened.stream, { sheet: body.sheet, firstRow: 1, limit: 1 })
      }
      const metadata = { ...page.metadata }
      if (body.progressPageId) metadata.workbookProgress = {
        sourceVersionId: body.sourceVersionId, sourceDraftRevision: source.draftRevision,
        sheet: body.sheet, progressPageId: body.progressPageId,
      }
      else {
        if (!workbookProgressForSheet(metadata.workbookProgress, observed, body.sheet)) {
          throw new KnowledgePageRevisionConflictError(page.revision)
        }
        delete metadata.workbookProgress
      }
      const saved = await access.provider.updatePage(pageId, { organizationId: actor.tenant.organizationId,
        metadata, expectedRevision: body.expectedRevision,
        authorId: actor.actor.actorId, authorType: actorAuthorType(actor) })
      if (!saved) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'File not found')
      await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'kb.page.updated',
        resourceType: 'knowledge_page', resourceId: pageId, outcome: 'success',
        metadata: { workbookProgressLinked: Boolean(body.progressPageId) } })
      return createApiResponse(attachPageEnvelope(saved, decision))
    } catch (error) {
      if (error instanceof KnowledgePageRevisionConflictError) {
        return sendApiError(reply, 409, 'KNOWLEDGE_PAGE_REVISION_CONFLICT', 'The file changed. Reopen it and try again.')
      }
      if (error instanceof TaskSetSourceError) return sendApiError(reply, 400, error.code, error.message)
      throw error
    }
  })

  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/workbook-progress/download', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'read')) return reply
    const query = parseInput(WorkbookPreviewQuerySchema.pick({ sheet: true }).extend(FileDraftRevisionQuery.shape),
      request.query, reply, 'query')
    if (!query) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const page = await access.provider.getPage(actor.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'File not found')
    const viewer = await access.buildViewer(actor)
    if (!await access.accessPageSpace(actor, page, viewer, 'read', reply)) return reply
    let directory: string | undefined
    let sourceStream: Readable | undefined
    try {
      const source = await progress.source(actor, pageId, versionId)
      if (!hasFileDraftRevision(source, query.draftRevision)) {
        return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The workbook version changed.')
      }
      const observed = { id: versionId, draftRevision: source.draftRevision }
      const linked = await progress.resolve(actor, page, observed, query.sheet ?? '')
      if (!linked) return sendApiError(reply, 404, 'WORKBOOK_PROGRESS_NOT_FOUND', 'Link a progress spreadsheet first')
      const opened = await deps.fileService.openStream(source.attachmentId, actor.tenant.organizationId)
      if (!opened) throw new TaskSetSourceError('source_unavailable', 'The original workbook bytes are unavailable.')
      sourceStream = opened.stream
      directory = await mkdtemp(join(tmpdir(), 'nessie-workbook-progress-'))
      const path = join(directory, 'progress.xlsx')
      const rows = [...linked.rows.values()].sort((left, right) => left.sourceRow - right.sourceRow)
      await renderAnnotatedWorkbook(path, { columns: [...WORKBOOK_PROGRESS_FIELDS], identity: {
        pageId, versionId, progressPageId: linked.reference.pageId, progressVersionId: linked.reference.versionId,
      } }, (async function* () { yield* rows })(), {
        source: { kind: 'document', pageId, versionId, format: 'xlsx', selection: { sheet: query.sheet, headerRow: 1 } },
        stream: opened.stream, disclosure: source.disclosure,
      }, async () => {
        const current = await progress.source(actor, pageId, versionId)
        if (current.draftRevision !== source.draftRevision) {
          throw new KnowledgePageRevisionConflictError(current.draftRevision)
        }
        const currentPage = await access.provider.getPage(actor.tenant.organizationId, pageId)
        const verified = currentPage && await progress.verify(
          actor, currentPage, observed, query.sheet ?? '', undefined, linked.reference.versionId,
        )
        if (verified?.reference.pageId !== linked.reference.pageId) {
          throw new KnowledgePageRevisionConflictError(currentPage?.revision ?? page.revision)
        }
      }, linked.disclosure)
      const download = createReadStream(path)
      const completedDirectory = directory
      download.once('close', () => { void rm(completedDirectory, { recursive: true, force: true }).catch(() => undefined) })
      const filename = page.title.replace(/\.xlsx$/i, '') + '-research-progress.xlsx'
      directory = undefined
      return reply.header('Cache-Control', 'private, no-store')
        .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`).send(download)
    } catch (error) {
      sourceStream?.destroy()
      if (directory) await rm(directory, { recursive: true, force: true })
      if (error instanceof KnowledgePageRevisionConflictError) {
        return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The workbook version changed.')
      }
      if (error instanceof TaskSetSourceError) return sendApiError(reply, 400, error.code, error.message)
      throw error
    }
  })
}
