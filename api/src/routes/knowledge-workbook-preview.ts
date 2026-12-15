import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { WorkbookPreviewQuerySchema } from '@nessie/schemas'
import { readWorkbookPreview, TaskSetSourceError, TASK_SET_SOURCE_LIMITS } from '@nessie/knowledge'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { applyWorkbookRowProgress, createWorkbookProgressAccess } from './knowledge-workbook-progress-access.js'

/** Original file preview uses the same page, version and disclosure gates as its download. */
export const registerKnowledgeWorkbookPreviewRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const progress = createWorkbookProgressAccess(deps)
  const { provider, buildViewer, accessPageSpace, canReadVersion } = createKnowledgeAccess(deps)
  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/workbook', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'read')) return reply
    const query = parseInput(WorkbookPreviewQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const organizationId = actor.tenant.organizationId
    const page = await provider.getPage(organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actor)
    if (!await accessPageSpace(actor, page, viewer, 'read', reply)) return reply
    const versions = await provider.listVersions(organizationId, pageId, versionId)
    const version = versions.find(candidate => candidate.id === versionId)
    if (!version?.attachmentId || !await canReadVersion(viewer, version)) {
      return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Version has no file')
    }
    const opened = await deps.fileService.openStream(version.attachmentId, organizationId)
    if (!opened) return sendApiError(reply, 404, 'ATTACHMENT_BYTES_MISSING', 'File bytes not found')
    if (opened.attachment.sizeBytes > BigInt(TASK_SET_SOURCE_LIMITS.bytes)) {
      opened.stream.destroy()
      return sendApiError(reply, 413, 'FILE_TOO_LARGE', 'This workbook exceeds the preview file limit')
    }
    try {
      const result = await readWorkbookPreview(opened.stream, query)
      reply.header('Cache-Control', 'private, no-store')
      try {
        const linked = await progress.resolve(actor, page, versionId, result.sheet,
          { first: query.firstRow, last: query.firstRow + query.limit - 1 })
        return createApiResponse({ ...result, progress: linked?.reference ?? { state: 'none' },
          rows: linked ? applyWorkbookRowProgress(result.rows, linked.rows, result.keyColumn) : result.rows })
      } catch {
        return createApiResponse({ ...result, progress: { state: 'unavailable' } })
      }
    } catch (error) {
      if (error instanceof TaskSetSourceError) {
        return sendApiError(reply, error.code === 'input_too_large' ? 413 : 400, error.code, error.message)
      }
      return sendApiError(reply, 400, 'WORKBOOK_PREVIEW_FAILED', 'This workbook could not be read')
    }
  })
}
