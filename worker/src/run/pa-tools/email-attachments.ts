import type { PrismaClient } from '@prisma/client'
import { emailPictureAuthorityForAgent } from '@nessie/dashboard'
import { loadEmailAttachments, type FileService } from '@nessie/runtime'
import { EmailAttachmentIdsSchema } from '@nessie/schemas'

import { fileServiceFor } from '../file-service.js'
import { admitAttachmentRead, type AttachmentReadContext } from './attachment-read-access.js'

export const emailMediaAuthorityForAgentRun = (prisma: PrismaClient, agentId: string, channel: {
  id: string; organizationId: string; teamId?: string | null; owningTeamId?: string | null
}) => emailPictureAuthorityForAgent(prisma, { agentId, organizationId: channel.organizationId, channelId: channel.id,
  teamId: channel.owningTeamId ?? channel.teamId ?? null })

export const loadRunEmailAttachments = async (context: AttachmentReadContext, ids: unknown, files?: FileService) => {
  const attachmentIds = EmailAttachmentIdsSchema.parse(ids ?? [])
  if (!attachmentIds.length) return []
  return loadEmailAttachments({ prisma: context.prisma, files: files ?? fileServiceFor(context.prisma) }, {
    organizationId: context.channel.organizationId,
    attachmentIds,
    authorize: (attachment) => admitAttachmentRead(context, attachment),
  })
}
