import type { PrismaClient } from '@prisma/client'
import { writeDraft } from './active-draft.js'
import { KnowledgePageRevisionConflictError } from './types.js'
import { KnowledgeConflictError } from './errors.js'
import { assertPackageContent } from './document-package.js'
import { versionInclude } from './native-mappers.js'
import { fetchPage } from './native-page-read.js'
import { currentVersionOrder } from './version-order.js'
import { markdownProjectionForAttachment, indexVersionChunks } from './native-version-content.js'
import { getMutablePage } from './page-write-admission.js'
import { withVersionNumberRetry, journalVersion } from './native-version-writer.js'
import { supersededAttachment } from './version-collapse.js'
import type { RestorePageVersionInput } from './types.js'
import { admitVersionAttachmentInTransaction } from './version-attachment-ownership.js'
import { mergeVersionDisclosure, persistVersionDisclosure } from './version-disclosure.js'
import { announceVersionCreated, type NativeKnowledgeProviderOptions } from './version-events.js'

export const restoreVersion = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: RestorePageVersionInput,
) =>
  withVersionNumberRetry(async () => {
    const result = await prisma.$transaction(async (tx) => {
      const page = await getMutablePage(tx, input.organizationId, input.pageId)
      if (!page) return null
      if (input.expectedRevision !== undefined && input.expectedRevision !== page.revision) {
        throw new KnowledgePageRevisionConflictError(page.revision)
      }
      if (page.coreDocumentFor && input.authorType !== 'user') {
        throw new KnowledgeConflictError('Only an authorized person may restore required agent instructions')
      }
      const version = await tx.knowledgePageVersion.findFirst({
        // A draft that was replaced can be gone back to only as a step of its design.
        where: { id: input.versionId, pageId: input.pageId,
          ...(input.keepStep ? {} : { supersededDraft: false }) },
        include: versionInclude,
      })
      if (!version) return null
      assertPackageContent(page.kind, version, true)
      const current = await tx.knowledgePageVersion.findFirst({
        where: { pageId: input.pageId }, orderBy: currentVersionOrder, include: versionInclude,
      })
      const projection = version.attachmentId
        ? await markdownProjectionForAttachment(tx, options, input.organizationId, version.attachmentId)
        : null
      await admitVersionAttachmentInTransaction(tx, input.organizationId, version.attachmentId)
      const restored = await writeDraft(tx, page, current, {
        body: projection?.body ?? version.body,
        bodyRef: projection ? null : version.bodyRef,
        attachmentId: version.attachmentId,
        ...(input.keepStep ? { draftPinned: true, keepReplaced: true } : {}),
        sourceContentHash: projection?.sourceContentHash ?? version.sourceContentHash,
        authorType: input.authorType,
        authorId: input.authorId,
        changeComment: input.changeComment ?? `Restored version ${version.versionNumber}`,
        origin: input.origin ?? version.origin,
        trust: input.trust ?? version.trust,
      })
      await persistVersionDisclosure(tx, {
        disclosure: mergeVersionDisclosure(current ?? undefined, mergeVersionDisclosure(version, input)),
        organizationId: input.organizationId, versionId: restored.id,
      })
      await indexVersionChunks(tx, options, page, restored, undefined, restored.id === current?.id, version)
      await announceVersionCreated(tx, options, page, restored)
      // The revision is the page's one guard for content, placement and lifecycle.
      await tx.knowledgePage.update({
        where: { id: input.pageId }, data: { openVersionId: null,
          status: page.kind === 'package' ? 'published' : 'draft', revision: { increment: 1 } },
      })
      const released = current?.id === restored.id
        ? await supersededAttachment(tx, current.attachmentId, page, input) : null
      await journalVersion(tx, input, page, restored.id, page.revision + 1)
      return { released, page: await fetchPage(tx, input.organizationId, input.pageId) }
    })
    if (result?.released) await input.releaseAttachment?.(result.released)
    return result?.page ?? null
  })
