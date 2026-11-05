import { Readable } from 'node:stream'
import type { Prisma } from '@prisma/client'
import type { TransferSpaceScope } from './collect.js'

export type TransferCopyAttachmentWork = {
  newPageId: string
  newVersionId: string | null
} & ({ sourceAttachmentId: string } | { bytes: Buffer; filename: string })

/**
 * The bytes half of a copy, and its rollback.
 *
 * Structurally typed rather than importing `FileService` so `@nessie/knowledge`
 * keeps no dependency on `@nessie/runtime`; the real service satisfies it.
 */
export type TransferCopyFileOps = {
  store(input: {
    organizationId: string; uploaderId: string | null; knowledgePageId?: string | null
    scope: { projectId?: string | null; teamId?: string | null; spaceId?: string | null }
    attribution: never; body: Readable; filename: string; mime: string
  }): Promise<{ attachment: { id: string } }>
  copy(
    attachmentId: string,
    input: {
      organizationId: string
      uploaderId: string | null
      scope: { projectId?: string | null; teamId?: string | null; spaceId?: string | null }
      knowledgePageId?: string | null
      attribution: unknown
    },
  ): Promise<{ attachment: { id: string } } | null>
  delete(
    attachmentId: string,
    organizationId: string,
    attribution: never,
    scope?: { projectId?: string | null; teamId?: string | null; spaceId?: string | null },
  ): Promise<boolean>
}

export type ApplyTransferCopyAttachmentsInput = {
  organizationId: string
  targetSpace: TransferSpaceScope
  work: readonly TransferCopyAttachmentWork[]
  actorUserId: string | null
  attribution: unknown
}

/**
 * Re-stores every attachment the plan named. On any failure it deletes the
 * copies it had already stored and rethrows, so the caller's own rollback of
 * the rows leaves **nothing** behind — not a page, not an `Attachment` row, not
 * an orphan object in the bucket. A quota refusal arrives here as the
 * `QuotaExceededError` the store threw and is answered 507 upstream.
 */
export const applyTransferCopyAttachments = async (
  files: TransferCopyFileOps,
  prisma: Pick<Prisma.TransactionClient, 'knowledgePageVersion'>,
  input: ApplyTransferCopyAttachmentsInput,
): Promise<{ attachmentsCopied: number }> => {
  const scope = {
    projectId: input.targetSpace.projectId,
    teamId: input.targetSpace.teamId,
    spaceId: input.targetSpace.id,
  }
  const stored: string[] = []
  try {
    for (const item of input.work) {
      const destination = {
        organizationId: input.organizationId,
        uploaderId: input.actorUserId,
        scope,
        knowledgePageId: item.newPageId,
        attribution: input.attribution,
      }
      const copied = 'bytes' in item
        ? await files.store({ ...destination, attribution: input.attribution as never,
          body: Readable.from([item.bytes]), filename: item.filename,
          mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
        : await files.copy(item.sourceAttachmentId, destination)
      if (!copied) throw new Error('Source attachment is no longer available')
      stored.push(copied.attachment.id)
      if (item.newVersionId) {
        await prisma.knowledgePageVersion.update({
          where: { id: item.newVersionId },
          data: { attachmentId: copied.attachment.id },
        })
      }
    }
    return { attachmentsCopied: stored.length }
  } catch (error) {
    for (const attachmentId of stored) {
      await files
        .delete(attachmentId, input.organizationId, input.attribution as never, scope)
        .catch(() => undefined)
    }
    throw error
  }
}
