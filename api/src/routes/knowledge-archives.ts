import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ARCHIVE_MAX_BYTES, archiveKind, readArchive } from '../lib/archive.js'
import { readStreamCapped } from '../lib/markdown.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { extractKnowledgeArchive } from '../services/knowledge-archive-extract.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { FileDraftRevisionQuery, hasFileDraftRevision, readableKnowledgePageVersion } from './knowledge-base-file-access.js'

const EntryQuery = FileDraftRevisionQuery.extend({ path: z.string().min(1).max(4096) })

export const registerKnowledgeArchiveRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { prisma, fileService, requireActorContext } = deps
  const access = createKnowledgeAccess(deps)
  const { provider, buildViewer, accessPageSpace, accessSpaceForPageCreate } = access

  const source = async (request: Parameters<typeof requireActorContext>[0],
    reply: Parameters<typeof requireActorContext>[1], write: boolean, draftRevision: number | undefined) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return null
    if (!(await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', write ? 'edit' : 'read'))) return null
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const page = await provider.getPage(actor.tenant.organizationId, pageId)
    if (!page || page.kind !== 'file' || !archiveKind(page.title)) {
      sendApiError(reply, 404, 'ARCHIVE_NOT_FOUND', 'Archive not found')
      return null
    }
    const viewer = await buildViewer(actor)
    if (!(await accessPageSpace(actor, page, viewer, write ? 'write' : 'read', reply))) return null
    const version = await readableKnowledgePageVersion(access, actor.tenant.organizationId, viewer, pageId, versionId)
    if (!version?.attachmentId) {
      sendApiError(reply, 404, 'ARCHIVE_VERSION_NOT_FOUND', 'Archive version not found')
      return null
    }
    if (!hasFileDraftRevision(version, draftRevision)) {
      sendApiError(reply, 409, 'KNOWLEDGE_FILE_VERSION_CONFLICT', 'The archive version changed.')
      return null
    }
    const opened = await fileService.openStream(version.attachmentId, actor.tenant.organizationId)
    if (!opened) {
      sendApiError(reply, 404, 'ARCHIVE_BYTES_MISSING', 'Archive bytes not found')
      return null
    }
    const bytes = await readStreamCapped(opened.stream, ARCHIVE_MAX_BYTES)
    if (!bytes) {
      sendApiError(reply, 413, 'ARCHIVE_TOO_LARGE', 'Archive exceeds the browse limit')
      return null
    }
    return { actor, bytes, page, viewer }
  }

  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/archive', async (request, reply) => {
    const query = parseInput(FileDraftRevisionQuery, request.query, reply, 'query')
    if (!query) return reply
    const item = await source(request, reply, false, query.draftRevision)
    if (!item) return reply
    try {
      const { entries } = await readArchive(item.page.title, item.bytes)
      return createApiResponse({ entries, tooLarge: false })
    } catch {
      return sendApiError(reply, 400, 'ARCHIVE_UNREADABLE', 'Archive cannot be read')
    }
  })

  app.get('/api/v1/knowledge/pages/:pageId/versions/:versionId/archive/entry', async (request, reply) => {
    const query = parseInput(EntryQuery, request.query, reply, 'query')
    if (!query) return reply
    const item = await source(request, reply, false, query.draftRevision)
    if (!item) return reply
    try {
      const { entries, files } = await readArchive(item.page.title, item.bytes, true, query.path)
      const entry = entries.find((row) => row.name === query.path && row.isText)
      if (!entry) return sendApiError(reply, 404, 'ARCHIVE_ENTRY_NOT_FOUND', 'Text entry not found')
      const bytes = files.get(entry.name)
      if (!bytes) return sendApiError(reply, 404, 'ARCHIVE_ENTRY_NOT_FOUND', 'Text entry not found')
      return createApiResponse({ text: bytes.subarray(0, 256 * 1024).toString('utf8'),
        truncated: bytes.length > 256 * 1024 })
    } catch {
      return sendApiError(reply, 400, 'ARCHIVE_UNREADABLE', 'Archive cannot be read')
    }
  })

  app.post('/api/v1/knowledge/pages/:pageId/versions/:versionId/unarchive', async (request, reply) => {
    const query = parseInput(FileDraftRevisionQuery, request.query, reply, 'query')
    if (!query) return reply
    const item = await source(request, reply, true, query.draftRevision)
    if (!item) return reply
    const { actor, page, viewer } = item
    const space = await accessSpaceForPageCreate(actor, page.spaceId, viewer, page.parentPageId, reply)
    if (!space) return reply
    const result = await extractKnowledgeArchive({ prisma, provider, fileService },
      { actor, space, parentPageId: page.parentPageId, filename: page.title, bytes: item.bytes })
    if ('error' in result) return sendApiError(reply, result.status, result.code, result.error)
    return reply.code(201).send(createApiResponse(result))
  })
}
