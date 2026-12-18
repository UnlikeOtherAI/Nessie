import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { DOCUMENT_SOURCE_MAX_BYTES } from '@nessie/schemas'
import { classifyUpload, prepareDocumentSections, readDocumentSections } from '@nessie/knowledge'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { readableKnowledgePageVersion } from './knowledge-base-file-access.js'
import { requireApiKnowledgeInferenceOrigin, withKnowledgeInferenceActorContext } from '../services/knowledge-inference-origin.js'

const Query = z.object({ section: z.coerce.number().int().min(0).default(0),
  query: z.string().max(300).optional(), take: z.coerce.number().int().min(1).max(10).default(1),
  skip: z.coerce.number().int().min(0).max(100_000).default(0),
  draftRevision: z.coerce.number().int().min(0).optional(),
  retry: z.enum(['1']).optional() })

export const registerKnowledgeDocumentContentRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const access = createKnowledgeAccess(deps)
  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/contents', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const policy = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'read')
    if (!policy) return reply
    const query = parseInput(Query, request.query, reply)
    if (!query) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const organizationId = actor.tenant.organizationId
    const page = await access.provider.getPage(organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await access.buildViewer(actor)
    if (!(await access.accessPageSpace(actor, page, viewer, 'read', reply))) return reply
    const version = await readableKnowledgePageVersion(access, organizationId, viewer, pageId, versionId)
    if (!version) return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Document version not found')
    const revision = version.draftRevision ?? 0
    const needsRevision = (query.section > 0 || query.skip > 0)
      && (revision > 0 || (page.latestVersion?.id === version.id && page.publishedVersionId !== version.id))
    if (query.draftRevision === undefined ? needsRevision : query.draftRevision !== revision) {
      return sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The document changed. Reopen it to continue reading.')
    }
    const file = version?.attachmentId ? await deps.prisma.attachment.findFirst({
      where: { id: version.attachmentId, organizationId },
    }) : null
    if (!file) return sendApiError(reply, 404, 'VERSION_FILE_NOT_FOUND', 'Document version has no file')
    if (classifyUpload(file.filename, file.mime) === 'unsupported') {
      return sendApiError(reply, 415, 'DOCUMENT_PREVIEW_UNSUPPORTED', 'Download this file to view it.')
    }
    if (file.sizeBytes > BigInt(DOCUMENT_SOURCE_MAX_BYTES)) {
      return sendApiError(reply, 413, 'DOCUMENT_PROCESSING_LIMIT', 'This file exceeds the 128 MiB processing limit.')
    }
    try {
      const origin = await withKnowledgeInferenceActorContext(actor, () => requireApiKnowledgeInferenceOrigin(
        deps.prisma, { organizationId, pageId, versionId }, 'document-viewer'))
      const extraction = await prepareDocumentSections(deps.prisma, file,
        { kind: 'knowledge', pageId, versionId, origin, allowExternalProcessing: true }, query.retry === '1')
      return createApiResponse(await readDocumentSections(deps.prisma, extraction.id, query))
    } catch (error) {
      return sendApiError(reply, 422, 'DOCUMENT_PREPARATION_FAILED',
        error instanceof Error ? error.message : 'Could not prepare this document.')
    }
  })
}
