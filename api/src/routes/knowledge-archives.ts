import { Readable } from 'node:stream'
import type { FastifyInstance } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import { archiveFolderName } from '@nessie/schemas'
import { z } from 'zod'
import { ARCHIVE_MAX_BYTES, archiveKind, readArchive } from '../lib/archive.js'
import { readStreamCapped } from '../lib/markdown.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { actorAuthorType, createKnowledgeAccess, requireKnowledgePolicy,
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
    const version = (await provider.listVersions(actor.tenant.organizationId, pageId))
      .find((row) => row.id === versionId && canReadVersion(viewer, row))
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
    return { actor, bytes, page, viewer }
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
    const existing = await prisma.knowledgePage.findFirst({ where: {
      organizationId: actor.tenant.organizationId, spaceId: page.spaceId,
      parentPageId: page.parentPageId, title, deletedAt: null, status: { not: 'archived' },
    }, select: { id: true } })
    if (existing) return sendApiError(reply, 409, 'ARCHIVE_FOLDER_EXISTS', 'A sibling with this name already exists')
    let unpacked
    try {
      unpacked = await readArchive(page.title, item.bytes, true)
    } catch {
      return sendApiError(reply, 400, 'ARCHIVE_UNREADABLE', 'Archive cannot be extracted')
    }
    const createdPages: string[] = []
    const createdAttachments: string[] = []
    const base = { organizationId: actor.tenant.organizationId, projectId: space.projectId,
      spaceId: space.id, authorId: actor.actor.actorId,
      authorType: actorAuthorType(actor), createdBy: actor.actor.actorId }
    try {
      const root = await provider.createPage({ ...base, kind: 'folder', title,
        parentPageId: page.parentPageId })
      createdPages.push(root.id)
      const folders = new Map<string, string>([['', root.id]])
      const paths = new Set<string>()
      for (const entry of unpacked.entries) {
        const parts = entry.name.replace(/\/$/, '').split('/')
        if (entry.isDirectory) paths.add(parts.join('/'))
        for (let index = 1; index < parts.length; index += 1) paths.add(parts.slice(0, index).join('/'))
      }
      for (const path of [...paths].sort((a, b) => a.split('/').length - b.split('/').length)) {
        const parts = path.split('/')
        const parent = parts.slice(0, -1).join('/')
        const folder = await provider.createPage({ ...base, kind: 'folder', title: parts.at(-1) ?? path,
          parentPageId: folders.get(parent) ?? root.id })
        createdPages.push(folder.id)
        folders.set(path, folder.id)
      }
      for (const entry of unpacked.entries) {
        if (entry.isDirectory) continue
        const parts = entry.name.split('/')
        const filename = parts.at(-1) ?? entry.name
        const bytes = unpacked.files.get(entry.name)
        if (!bytes) throw new Error('Missing archive member')
        const stored = await fileService.store({
          attribution: attributionFromActorContext(actor), organizationId: actor.tenant.organizationId,
          uploaderId: actor.actor.actorId, filename, mime: 'application/octet-stream',
          body: Readable.from([bytes]),
          scope: { projectId: space.projectId, teamId: space.teamId, spaceId: space.id },
        })
        createdAttachments.push(stored.attachment.id)
        const file = await provider.createPage({ ...base, kind: 'file', title: filename,
          parentPageId: folders.get(parts.slice(0, -1).join('/')) ?? root.id,
          attachmentId: stored.attachment.id })
        createdPages.push(file.id)
      }
      return reply.code(201).send(createApiResponse({ folderId: root.id, title }))
    } catch {
      for (const id of createdAttachments.reverse()) {
        await fileService.delete(id, actor.tenant.organizationId,
          attributionFromActorContext(actor)).catch(() => undefined)
      }
      await prisma.knowledgePage.deleteMany({ where: {
        id: { in: createdPages }, organizationId: actor.tenant.organizationId,
      } })
      return sendApiError(reply, 500, 'ARCHIVE_EXTRACTION_FAILED', 'Archive could not be extracted')
    }
  })
}
