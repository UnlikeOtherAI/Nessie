import { createHash } from 'node:crypto'
import { projectInTeamWhere, selectedTeamIdOf, stableStringify } from '@nessie/db'
import { digestStream } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'

export const publicationReviewSchema = z.object({
  pageId: z.string().uuid(), spaceId: z.string().uuid(), versionId: z.string().uuid(),
  revision: z.number().int().nonnegative(),
})

export const publicationReceiptFields = {
  attachmentId: true, sourceContentHash: true, body: true, bodyRef: true,
} as const

type Version = Prisma.KnowledgePageVersionGetPayload<{ select: typeof publicationReceiptFields }>
export type ApprovalFileReader = Pick<FileService, 'openStream'>

/** Cache the digest of immutable stored bytes before taking the page and decision locks. */
export const preparePublicationAttachmentDigest = async (
  db: Prisma.TransactionClient, actor: AuthorizedActionContext,
  review: z.infer<typeof publicationReviewSchema>, files?: ApprovalFileReader,
): Promise<void> => {
  if (!files) return
  const { organizationId } = actor.tenant
  const version = await db.knowledgePageVersion.findFirst({
    where: { id: review.versionId, page: { id: review.pageId, organizationId, deletedAt: null,
      project: { is: projectInTeamWhere(selectedTeamIdOf(actor.tenant)) } } },
    select: { attachmentId: true },
  })
  if (!version?.attachmentId) return
  const attachment = await db.attachment.findFirst({ where: { id: version.attachmentId, organizationId },
    select: { id: true, storedSha256: true, storageKey: true } })
  if (!attachment || attachment.storedSha256) return
  const opened = await files.openStream(attachment.id, organizationId)
  if (!opened) return
  try {
    const { sha256 } = await digestStream(opened.stream)
    await db.attachment.updateMany({ where: {
      id: attachment.id, organizationId, storageKey: opened.attachment.storageKey, storedSha256: null,
    }, data: { storedSha256: 'sha256:' + sha256 } })
  } finally {
    opened.stream.destroy()
  }
}

export const publicationVersionHash = async (
  db: Prisma.TransactionClient, organizationId: string, version: Version,
): Promise<string | null> => {
  if (!version.attachmentId) return version.sourceContentHash
    ?? createHash('sha256').update(stableStringify([version.body, version.bodyRef])).digest('hex')
  const file = await db.attachment.findFirst({ where: { id: version.attachmentId, organizationId },
    select: { storedSha256: true } })
  return file?.storedSha256?.match(/^sha256:([a-f0-9]{64})$/)?.[1] ?? null
}
