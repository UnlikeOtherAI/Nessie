import { loadEmailAttachments, type FileService } from '@nessie/runtime'
import { EmailAttachmentIdsSchema } from '@nessie/schemas'

import { fileServiceFor } from '../file-service.js'
import { admitAttachmentRead, type AttachmentReadContext } from './attachment-read-access.js'

export const loadRunEmailAttachments = async (context: AttachmentReadContext, ids: unknown, files?: FileService) => {
  const attachmentIds = EmailAttachmentIdsSchema.parse(ids ?? [])
  if (!attachmentIds.length) return []
  return loadEmailAttachments({ prisma: context.prisma, files: files ?? fileServiceFor(context.prisma) }, {
    organizationId: context.channel.organizationId,
    attachmentIds,
    authorize: (attachment) => admitAttachmentRead(context, attachment),
  })
}
