import { collectStream } from '@nessie/runtime'
import type { FirstPartyAttachmentLoader } from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { fileServiceFor } from './file-service.js'
import { buildVisibleChannelWhere, resolveRunTeamId } from './pa-tools/access.js'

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
  actorContext: AuthorizedActionContext
}

/**
 * Whether the person this run acts for may read a stored file — the rule the
 * `attachment_read` tool applies (`pa-tools/attachments.ts`): a file posted on
 * a message in a channel that person can see, or in the run's own channel when
 * no person is in the run. This one function is the swap point for the shared
 * attachment predicate the evidence slice moves into a package both the API
 * and the worker import.
 */
const findRunReadableAttachment = async (prisma: PrismaClient, scope: RunFileScope, attachmentId: string) => {
  const readerId = scope.actorContext.actor.actorType === 'user'
    ? scope.actorContext.actor.actorId
    : scope.actorContext.actionContext.effectiveUserId ?? null
  const teamId = resolveRunTeamId({
    actorContext: scope.actorContext,
    channel: { owningTeamId: scope.owningTeamId },
  })
  const visibleChannel = readerId
    ? buildVisibleChannelWhere(scope.organizationId, readerId, teamId)
    : { id: scope.channelId, organizationId: scope.organizationId }
  const attachment = await prisma.attachment.findFirst({
    where: { id: attachmentId, organizationId: scope.organizationId },
    select: { id: true, filename: true, mime: true, sizeBytes: true, messageId: true },
  })
  // `messageId` is an app-enforced pointer, not a relation: the message is read on its own.
  if (!attachment?.messageId) return null
  const visibleMessage = await prisma.message.findFirst({
    where: { id: attachment.messageId, thread: { channel: visibleChannel } },
    select: { id: true },
  })
  return visibleMessage ? attachment : null
}

export const createRunAttachmentLoader = (prisma: PrismaClient, scope: RunFileScope): FirstPartyAttachmentLoader =>
  async (attachmentId, { maxBytes }) => {
    const attachment = await findRunReadableAttachment(prisma, scope, attachmentId)
    if (!attachment) return { kind: 'refused', reason: 'not_found' }
    const sizeBytes = Number(attachment.sizeBytes)
    // Refused from the row, before a byte is read.
    if (sizeBytes > maxBytes) return { kind: 'refused', reason: 'too_large', sizeBytes }
    const opened = await fileServiceFor(prisma).openStream(attachment.id, scope.organizationId)
    if (!opened) return { kind: 'refused', reason: 'unreadable' }
    const bytes = await collectStream(opened.stream)
    return { kind: 'file', file: { bytes, fileName: attachment.filename, mime: attachment.mime } }
  }
