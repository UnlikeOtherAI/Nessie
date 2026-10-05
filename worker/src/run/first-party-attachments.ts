import { collectStream, type FileService } from '@nessie/runtime'
import type { FirstPartyAttachmentLoader } from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import { parseOrganizationId, type AuthorizedActionContext } from '@nessie/schemas'

import { fileServiceFor } from './file-service.js'
import { admitAttachmentRead, type AttachmentReadContext } from './pa-tools/attachment-read-access.js'

/**
 * The file reader a first-party connector is given for `bill_attach`: one
 * stored file, by id, that the person the run acts for may read. The bytes go
 * from `FileService` to the provider and never into the run's context.
 */

type RunFileScope = {
  organizationId: string
  /** The run's own channel: an autonomous run with no person reads only files posted there. */
  channelId: string
  owningTeamId: string | null
  consumedSources?: AttachmentReadContext['consumedSources']
  actorContext: AuthorizedActionContext
}

/** Shared admission keeps saved files and message files under the same live access rules. */
export const admitRunAttachmentRead = async (prisma: PrismaClient, scope: RunFileScope, attachmentId: string) => {
  const attachment = await prisma.attachment.findFirst({
    where: { id: attachmentId, organizationId: scope.organizationId },
  })
  if (!attachment) return null
  const context: AttachmentReadContext = {
    prisma, actorContext: scope.actorContext, consumedSources: scope.consumedSources,
    channel: {
      id: scope.channelId, organizationId: parseOrganizationId(scope.organizationId), owningTeamId: scope.owningTeamId,
    },
  }
  try {
    await admitAttachmentRead(context, attachment)
  } catch {
    return null
  }
  return attachment
}

export const createRunAttachmentLoader = (
  prisma: PrismaClient, scope: RunFileScope,
  files: Pick<FileService, 'openStream'> = {
    openStream: (id, organizationId) => fileServiceFor(prisma).openStream(id, organizationId),
  },
): FirstPartyAttachmentLoader =>
  async (attachmentId, { maxBytes }) => {
    const attachment = await admitRunAttachmentRead(prisma, scope, attachmentId)
    if (!attachment) return { kind: 'refused', reason: 'not_found' }
    const sizeBytes = Number(attachment.sizeBytes)
    // Refused from the row, before a byte is read.
    if (sizeBytes > maxBytes) return { kind: 'refused', reason: 'too_large', sizeBytes }
    const opened = await files.openStream(attachment.id, scope.organizationId)
    if (!opened) return { kind: 'refused', reason: 'unreadable' }
    const bytes = await collectStream(opened.stream)
    return { kind: 'file', file: { bytes, fileName: attachment.filename, mime: attachment.mime } }
  }
