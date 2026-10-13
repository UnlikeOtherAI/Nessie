import { loadEmailAttachments } from '@nessie/runtime'
import { EmailAttachmentIdsSchema } from '@nessie/schemas'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { admitAttachmentRead } from './attachment-read-access.js'

export const loadRunEmailAttachments = async (context: BuiltinToolRuntimeContext, ids: unknown) => {
  const attachmentIds = EmailAttachmentIdsSchema.parse(ids ?? [])
  if (!attachmentIds.length) return []
  return loadEmailAttachments({ prisma: context.prisma, files: fileServiceFor(context.prisma) }, {
    organizationId: context.channel.organizationId,
    attachmentIds,
    authorize: (attachment) => admitAttachmentRead(context, attachment),
  })
}
