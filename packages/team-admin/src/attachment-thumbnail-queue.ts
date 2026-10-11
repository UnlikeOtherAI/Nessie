import type { Attachment, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { isThumbnailableMime } from '@nessie/runtime'
import { ATTACHMENT_THUMBNAIL_TOPIC } from '@nessie/schemas'

/**
 * Ask the worker for a preview of what the store chokepoint could not produce
 * inline: PDFs, animated/exotic images, oversized images, and orgs opted out of
 * metadata stripping (docs/standards/file-storage.md). Fire-and-forget,
 * mirroring enqueueKnowledgeExtract — the file is already committed, so a
 * queue-insert failure must not fail its caller; it only means this file has
 * no preview until something re-enqueues. Returns the attachment as the
 * caller should serialize it, so a response reports `pending` rather than
 * claiming there is no preview coming. Asked by the upload route, the
 * executor daemon's image upload and the Clients file fetch alike.
 */
export const enqueueAttachmentThumbnail = async (
  prisma: PrismaClient,
  attachment: Attachment,
): Promise<Attachment> => {
  if (attachment.thumbnailKey || !isThumbnailableMime(attachment.mime)) {
    return attachment
  }
  try {
    const pending = await prisma.attachment.update({
      where: { id: attachment.id },
      data: { thumbnailStatus: 'pending' },
    })
    await enqueueQueueJob(prisma, {
      idempotencyKey: `thumb:${attachment.id}`,
      payload: {
        attachmentId: attachment.id,
        organizationId: attachment.organizationId,
      },
      topic: ATTACHMENT_THUMBNAIL_TOPIC,
    })
    return pending
  } catch (error) {
    console.error('[uploads] Failed to enqueue attachment.thumbnail:', attachment.id, error)
    return attachment
  }
}
