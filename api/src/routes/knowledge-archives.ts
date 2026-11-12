import type { FastifyInstance } from 'fastify'
import { supportsKnowledgeCreationReceipts } from '@nessie/knowledge'
import { extractKnowledgeArchive, ArchiveSiblingExists } from '../services/knowledge-archive-extraction.js'
import { archiveFolderName } from '@nessie/schemas'
import { z } from 'zod'
import { ARCHIVE_MAX_BYTES, archiveKind, readArchive } from '../lib/archive.js'
import { readStreamCapped } from '../lib/markdown.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createKnowledgeAccess, requireKnowledgePolicy,
  type KnowledgeRouteDeps } from './knowledge-base-access.js'

const EntryQuery = z.object({ path: z.string().min(1).max(4096) })

export const registerKnowledgeArchiveRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { prisma, fileService, requireActorContext } = deps
  const { provider, buildViewer, accessPageSpace, accessSpaceForPageCreate, canReadVersion } =
    createKnowledgeAccess(deps)

  const source = async (request: Parameters<typeof requireActorContext>[0],
    reply: Parameters<typeof requireActorContext>[1], write: boolean) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return null
    if (!(await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', write ? 'edit' : 'read'))) return null
    const { pageId, versionId } = request.params as { pageId: string; versionId: string }
    const page = await provider.getPage(actor.tenant.organizationId, pageId)
    if (!page || page.kind !== 'file' || !archiveKind(page.title)) {
      sendApiError(reply, 404, 'ARCHIVE_NOT_FOUND', 'Archive not found')
      return null
    }
    const viewer = await buildViewer(actor)
    if (!(await accessPageSpace(actor, page, viewer, write ? 'write' : 'read', reply))) return null
    const history = await provider.listVersions(actor.tenant.organizationId, pageId)
    const version = history.find((row) => row.id === versionId && canReadVersion(viewer, row))
    if (!version?.attachmentId) {
      sendApiError(reply, 404, 'ARCHIVE_VERSION_NOT_FOUND', 'Archive version not found')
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
    return { actor, bytes, page, viewer, version, history }
  }

  app.get('/api/knowledge-base/pages/:pageId/versions/:versionId/archive', async (request, reply) => {
    const item = await source(request, reply, false)
    if (!item) return reply
    try {
      const { entries } = await readArchive(item.page.title, item.bytes)
      return createApiResponse({ entries, tooLarge: false })
    } catch {
      return sendApiError(reply, 400, 'ARCHIVE_UNREADABLE', 'Archive cannot be read')
    }
  })

  app.get('/api/knowledge-base/pages/:pageId/versions/:versionId/archive/entry', async (request, reply) => {
    const query = parseInput(EntryQuery, request.query, reply, 'query')
    if (!query) return reply
    const item = await source(request, reply, false)
    if (!item) return reply
    try {
      const { entries, files } = await readArchive(item.page.title, item.bytes, true)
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

  app.post('/api/knowledge-base/pages/:pageId/versions/:versionId/unarchive', async (request, reply) => {
    const item = await source(request, reply, true)
    if (!item) return reply
    const { actor, page, viewer } = item
    const space = await accessSpaceForPageCreate(actor, page.spaceId, viewer, page.parentPageId, reply)
    if (!space) return reply
    const title = archiveFolderName(page.title)
    let unpacked
    try {
      unpacked = await readArchive(page.title, item.bytes, true)
    } catch {
      return sendApiError(reply, 400, 'ARCHIVE_UNREADABLE', 'Archive cannot be extracted')
    }
    if (!supportsKnowledgeCreationReceipts(provider)) throw new Error('Archive extraction requires transactional creation')
    const key = request.headers['idempotency-key']
    if (key !== undefined && !z.string().uuid().safeParse(key).success) {
      return sendApiError(reply, 400, 'INVALID_INPUT', 'Invalid creation key')
    }
    try {
      const result = await extractKnowledgeArchive({ prisma, fileService, provider }, {
        ...item, title, unpacked, key: typeof key === 'string' ? key : undefined,
        revalidate: async () => {
          const fresh = await buildViewer(actor)
          if (!await accessPageSpace(actor, page, fresh, 'write', reply)
            || !await accessSpaceForPageCreate(actor, page.spaceId, fresh, page.parentPageId, reply)) {
            throw new Error('Archive access changed')
          }
        },
      })
      return reply.code(201).send(createApiResponse(result))
    } catch (error) {
      if (reply.sent) return reply
      if (error instanceof ArchiveSiblingExists) {
        return sendApiError(reply, 409, 'ARCHIVE_FOLDER_EXISTS', 'A sibling with this name already exists')
      }
      request.log.warn({ err: error }, 'Archive extraction retained for retry')
      return sendApiError(reply, 500, 'ARCHIVE_EXTRACTION_FAILED', 'Archive could not be extracted')
    }
  })
}
