import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import type { KnowledgeProvider, KnowledgeSpaceRecord } from '@nessie/knowledge'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import { archiveFolderName, type AuthorizedActionContext } from '@nessie/schemas'
import { archiveExtractionPlan, readArchive } from '../lib/archive.js'

type ArchiveExtractionResult =
  | { folderId: string; title: string }
  | { status: number; code: string; error: string }

/** Materializes a bounded archive in an already-authorized Documents destination. */
export const extractKnowledgeArchive = async (
  { prisma, provider, fileService }: { prisma: PrismaClient; provider: KnowledgeProvider; fileService: FileService },
  { actor, space, parentPageId, filename, bytes }: {
    actor: AuthorizedActionContext; space: KnowledgeSpaceRecord; parentPageId: string | null;
    filename: string; bytes: Buffer;
  },
): Promise<ArchiveExtractionResult> => {
  const { organizationId } = actor.tenant
  const title = archiveFolderName(filename)
  const attribution = attributionFromActorContext(actor)
  const createdPages: string[] = []
  const createdAttachments: string[] = []
  const unreadable = { status: 400, code: 'ARCHIVE_UNREADABLE', error: 'Archive cannot be extracted' }
  try {
    const existing = await prisma.knowledgePage.findFirst({ where: {
      organizationId, spaceId: space.id, parentPageId, title, deletedAt: null, status: { not: 'archived' },
    }, select: { id: true } })
    if (existing) {
      return { status: 409, code: 'ARCHIVE_FOLDER_EXISTS', error: 'A sibling with this name already exists' }
    }

    let unpacked
    try {
      unpacked = await readArchive(filename, bytes, true)
    } catch {
      return unreadable
    }
    const { files, folders: paths } = archiveExtractionPlan(unpacked.entries)
    if (files.length === 0) return unreadable
    const base = { organizationId, projectId: space.projectId, spaceId: space.id, authorId: actor.actor.actorId,
      authorType: actor.actor.actorType === 'agent' ? 'agent' as const : 'user' as const, createdBy: actor.actor.actorId }
    const root = await provider.createPage({ ...base, kind: 'folder', title, parentPageId })
    createdPages.push(root.id)
    const folders = new Map<string, string>([['', root.id]])
    for (const path of paths) {
      const parts = path.split('/')
      const parent = parts.slice(0, -1).join('/')
      const folder = await provider.createPage({ ...base, kind: 'folder', title: parts.at(-1) ?? path,
        parentPageId: folders.get(parent) ?? root.id })
      createdPages.push(folder.id)
      folders.set(path, folder.id)
    }
    for (const entry of files) {
      const parts = entry.name.split('/')
      const filename = parts.at(-1) ?? entry.name
      const bytes = unpacked.files.get(entry.name)
      if (!bytes) throw new Error('Missing archive member')
      const stored = await fileService.store({
        attribution, organizationId, uploaderId: actor.actor.actorId, filename, mime: 'application/octet-stream',
        body: Readable.from([bytes]), scope: { projectId: space.projectId, teamId: space.teamId, spaceId: space.id },
      })
      createdAttachments.push(stored.attachment.id)
      const file = await provider.createPage({ ...base, kind: 'file', title: filename,
        parentPageId: folders.get(parts.slice(0, -1).join('/')) ?? root.id, attachmentId: stored.attachment.id })
      createdPages.push(file.id)
    }
    return { folderId: root.id, title }
  } catch (error) {
    console.error('[kb.archives] Archive extraction failed', error)
    // Remove page references before deleting their file bytes. If cleanup fails,
    // keep the extraction error so the caller still receives its original upload receipt.
    if (createdPages.length) {
      await prisma.knowledgePage.deleteMany({ where: { id: { in: createdPages }, organizationId } })
        .catch(cleanupError => console.error('[kb.archives] Failed to remove extracted pages', cleanupError))
    }
    for (const id of createdAttachments.reverse()) {
      await fileService.delete(id, organizationId, attribution, undefined, { onlyUnreferenced: true })
        .catch(cleanupError => console.error('[kb.archives] Failed to remove extracted attachment', cleanupError))
    }
    return { status: 500, code: 'ARCHIVE_EXTRACTION_FAILED', error: 'Archive could not be extracted' }
  }
}
