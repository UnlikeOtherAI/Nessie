import type { Prisma } from '@prisma/client'
import { KnowledgeConflictError } from './errors.js'
import { isMarkdownAttachment, projectMarkdownAttachment, type MarkdownProjection } from './markdown-projection.js'
import type { NativeKnowledgeProviderOptions } from './version-events.js'

type AttachmentLookupClient = Pick<Prisma.TransactionClient, 'attachment'>

/** Resolve the owned upload before projecting the exact canonical bytes. */
export const markdownProjectionForAttachment = async (
  client: AttachmentLookupClient,
  options: Pick<NativeKnowledgeProviderOptions, 'readMarkdownAttachment'>,
  organizationId: string,
  attachmentId: string,
): Promise<MarkdownProjection | null> => {
  const attachment = await client.attachment.findUnique({
    where: { id: attachmentId },
    select: { filename: true, mime: true, organizationId: true },
  })
  if (!attachment || attachment.organizationId !== organizationId) {
    throw new KnowledgeConflictError('Knowledge file attachment was not found in this organization')
  }
  if (!isMarkdownAttachment(attachment)) return null
  if (!options.readMarkdownAttachment) {
    throw new KnowledgeConflictError('Markdown file versions require a FileService reader')
  }
  return projectMarkdownAttachment(options.readMarkdownAttachment, attachmentId, organizationId)
}

