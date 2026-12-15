import { Readable } from 'node:stream'
import { Prisma, type PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { canAccessAttachment } from '@nessie/dashboard'
import {
  canWriteSpace, createNativeKnowledgeProvider, isMarkdownAttachment, isDocxAttachment,
  DOCX_IMPORT_MAX_BYTES, isSpaceInViewerTeam,
  mapSpace, MARKDOWN_IMPORT_MAX_BYTES,
  spaceInclude, type KnowledgePageRecord, type NativeKnowledgeProviderOptions, type SpaceViewer,
} from '@nessie/knowledge'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import { buildEntityPath, isAdminActor, type AuthorizedActionContext,
  type SaveChatAttachmentToDocsBody, type SavedChatAttachmentDocument } from '@nessie/schemas'
import { emitAuditEvent } from './audit.js'
import { readStreamCapped } from '../lib/markdown.js'
import { enqueueKnowledgeFileExtraction } from './knowledge-file-indexing.js'
import { createKnowledgePageWithReceiptInTransaction, findKnowledgeCreationReceipt, knowledgeCreationHashes,
  type KnowledgeCreationResult } from './knowledge-page-creations.js'

export class KnowledgeAttachmentSaveError extends Error {
  constructor(readonly code: 'SOURCE_NOT_FOUND' | 'DESTINATION_NOT_FOUND' | 'WRITE_REFUSED'
    | 'SAVE_CONFLICT' | 'SAVED_DOCUMENT_GONE' | 'SOURCE_TOO_LARGE', message: string) { super(message) }
}

class ExistingAttachmentSave extends Error {
  constructor(readonly result: KnowledgeCreationResult) { super('Existing attachment save') }
}

export type KnowledgeAttachmentSaveDeps = {
  prisma: PrismaClient
  fileService: FileService
  providerOptions: NativeKnowledgeProviderOptions
}

const readDocumentCopySource = async (
  files: FileService, id: string, organizationId: string, maxBytes: number,
): Promise<Buffer> => {
  const opened = await files.openStream(id, organizationId)
  if (!opened) throw new KnowledgeAttachmentSaveError('SOURCE_NOT_FOUND', 'Stored file bytes not found')
  const bytes = await readStreamCapped(opened.stream, maxBytes)
  if (!bytes) throw new KnowledgeAttachmentSaveError('SOURCE_TOO_LARGE', 'Document exceeds the import limit')
  return bytes
}

/** A person explicitly copies a chat file into a Docs audience; the source chat reference never moves. */
export const saveChatAttachmentToDocs = async (
  deps: KnowledgeAttachmentSaveDeps,
  actor: AuthorizedActionContext,
  viewer: SpaceViewer,
  attachmentId: string,
  target: SaveChatAttachmentToDocsBody,
): Promise<SavedChatAttachmentDocument> => {
  const { prisma, fileService } = deps
  const organizationId = actor.tenant.organizationId
  const source = await prisma.attachment.findUnique({ where: { id: attachmentId } })
  if (actor.actor.actorType !== 'user' || !source?.messageId || source.knowledgePageId
    || source.organizationId !== organizationId
    || !(await canAccessAttachment(prisma, source, {
      organizationId, teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
      isOrganizationAdmin: isAdminActor(actor), uoaIdentity: actor.actionContext.uoaIdentity,
      uoaTeamRoles: actor.actionContext.uoaTeamRoles,
    }))) {
    throw new KnowledgeAttachmentSaveError('SOURCE_NOT_FOUND', 'Chat attachment not found')
  }
  const requireDestination = async (client: Prisma.TransactionClient, spaceId = target.spaceId) => {
    const row = await client.knowledgeSpace.findFirst({
      where: { id: spaceId, organizationId, deletedAt: null }, include: spaceInclude,
    })
    if (!row) {
      throw new KnowledgeAttachmentSaveError('DESTINATION_NOT_FOUND', 'Docs folder not found')
    }
    const space = mapSpace(row)
    if (!isSpaceInViewerTeam(space, viewer)) {
      throw new KnowledgeAttachmentSaveError('DESTINATION_NOT_FOUND', 'Docs folder not found')
    }
    if (!canWriteSpace(space, viewer)) throw new KnowledgeAttachmentSaveError('WRITE_REFUSED', 'Cannot save to this folder')
    return space
  }
  const space = await requireDestination(prisma)
  const body = { operation: 'save-chat-attachment', attachmentId, spaceId: target.spaceId,
    parentPageId: target.parentPageId }
  const finish = async (result: KnowledgeCreationResult): Promise<SavedChatAttachmentDocument> => {
    if (result.kind === 'conflict') {
      throw new KnowledgeAttachmentSaveError('SAVE_CONFLICT', 'This save key belongs to another file or folder')
    }
    const page = result.page ?? (result.receipt.pageId
      ? await provider.getPage(organizationId, result.receipt.pageId) : null)
    if (!page || page.deletedAt) {
      throw new KnowledgeAttachmentSaveError('SAVED_DOCUMENT_GONE', 'The saved document is no longer available')
    }
    await requireDestination(prisma, page.spaceId)
    const path = buildEntityPath('document', { id: page.id, spaceId: page.spaceId })
    // A document kind always has a screen; null would mean the kind table lost it.
    if (path === null) throw new Error('document kind has no path')
    return { pageId: page.id, spaceId: page.spaceId, path }
  }
  const provider = createNativeKnowledgeProvider(prisma, deps.providerOptions)
  const existing = await findKnowledgeCreationReceipt(prisma, actor, target.spaceId, target.key)
  if (existing) return finish({ receipt: existing, page: null,
    kind: existing.inputHash === knowledgeCreationHashes(body).inputHash ? 'replayed' : 'conflict' })

  // Capture authorized import bytes before the store transaction so their
  // projection never tries to read an uncommitted attachment through FileService's separate connection.
  const capturedSource = isMarkdownAttachment(source) || isDocxAttachment(source)
    ? await readDocumentCopySource(fileService, source.id, organizationId,
      isDocxAttachment(source) ? DOCX_IMPORT_MAX_BYTES : MARKDOWN_IMPORT_MAX_BYTES) : null
  const result: { value?: KnowledgeCreationResult } = {}
  try {
    const copied = await fileService.copy(source.id, {
      organizationId, uploaderId: actor.actor.actorId,
      scope: { projectId: space.projectId, teamId: space.teamId, spaceId: space.id },
      attribution: attributionFromActorContext(actor),
      onStored: async (tx, attachment) => {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM knowledge_spaces WHERE id = ${space.id}::uuid FOR SHARE`)
        const current = await requireDestination(tx)
        const copyProvider = capturedSource ? createNativeKnowledgeProvider(prisma, {
          ...deps.providerOptions,
          readMarkdownAttachment: async (id, org) => id === attachment.id && org === organizationId
            ? Readable.from(capturedSource) : null,
        }) : provider
        const created = await createKnowledgePageWithReceiptInTransaction(tx, copyProvider, actor, target.key, body, {
          organizationId, projectId: current.projectId, spaceId: current.id,
          parentPageId: target.parentPageId, kind: 'file', attachmentId: attachment.id, title: source.filename,
          authorId: actor.actor.actorId, authorType: 'user', createdBy: actor.actor.actorId,
        }, async (client, page: KnowledgePageRecord) => {
          // This transaction owns both inserts. Link the copy once its new page exists.
          await client.attachment.update({ where: { id: attachment.id }, data: { knowledgePageId: page.id } })
          await emitAuditEvent(client, { actorContext: actor, action: 'kb.page.created',
            resourceType: 'knowledge_page', resourceId: page.id, outcome: 'success',
            metadata: { spaceId: current.id, sourceAttachmentId: source.id, kind: page.kind } })
          if (page.kind === 'file' && !isMarkdownAttachment(source) && page.latestVersion) await enqueueKnowledgeFileExtraction(client, {
            organizationId, pageId: page.id, versionId: page.latestVersion.id,
            attachmentId: attachment.id, filename: source.filename, mime: source.mime,
          })
        })
        // A concurrent retry has already committed; throwing rolls this attempt's extra bytes back too.
        if (created.kind !== 'created') throw new ExistingAttachmentSave(created)
        result.value = created
      },
    })
    if (!copied || !result.value) throw new KnowledgeAttachmentSaveError('SOURCE_NOT_FOUND', 'Stored file bytes not found')
    return finish(result.value)
  } catch (error) {
    if (error instanceof ExistingAttachmentSave) return finish(error.result)
    throw error
  }
}
