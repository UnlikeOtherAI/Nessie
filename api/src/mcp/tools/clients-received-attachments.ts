import { canAccessAttachment } from '@nessie/dashboard'
import { DIRECT_DOCUMENT_READ_MAX_BYTES } from '@nessie/schemas'
import { documentReadKind, readLocalAttachmentContent } from '@nessie/worker/attachment-content'
import { z } from 'zod'

import { readStreamCapped } from '../../lib/markdown.js'
import { requireScope } from '../scopes.js'
import { McpImageResult, type McpToolDefinition } from '../tool-context.js'

const notFound = { code: 'ATTACHMENT_NOT_FOUND', error: 'Received attachment not found.' }
const imageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const maxImageBytes = 2 * 1024 * 1024
const imageTooLarge = { code: 'ATTACHMENT_TOO_LARGE', error: 'Images over 2 MiB can be opened in the Inbox.' }

export const clientsReceivedAttachmentTools = (): McpToolDefinition[] => [{
  name: 'nessie_clients_attachment_read',
  title: 'Read a received customer attachment',
  description: 'Read a received attachment by id from nessie_clients_conversation_get. '
    + 'Returns bounded text for text and Office files, or the first pages of a PDF with a text layer. '
    + 'Continue text or Office files with the returned character offset. PNG, JPEG, GIF and WebP up to 2 MiB '
    + 'return image content with metadata. Other binary files return metadata.',
  effect: 'read',
  inputSchema: {
    attachmentId: z.string().uuid(),
    offset: z.number().int().nonnegative().max(DIRECT_DOCUMENT_READ_MAX_BYTES).optional()
      .describe('Character offset for text and Office files.'),
    limit: z.number().int().min(1).max(12_000).optional()
      .describe('Maximum characters for text and Office files. Defaults to 8,000.'),
  },
  run: async (context, input) => {
    requireScope(context.scopes, 'clients_read')
    const { actorContext: actor, prisma, fileService } = context
    const { organizationId, teamId } = actor.tenant
    if (!teamId) return notFound
    // The Clients scope must reach this file through its message. Other attachment
    // arms, such as an uploader, a ticket or a Documents version, cannot admit it.
    const attachment = await prisma.attachment.findFirst({
      where: {
        id: input.attachmentId as string, organizationId, commsMessageId: { not: null }, removedAt: null,
        messageId: null, emailMessageId: null, executorCommandId: null,
      },
    })
    if (!attachment?.commsMessageId || !await canAccessAttachment(prisma, attachment, {
      organizationId, teamId, userId: actor.actor.actorId, sourceActor: actor,
      uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
    })) return notFound
    const receivedMessage = await prisma.commsMessage.findFirst({
      where: { id: attachment.commsMessageId, kind: 'inbound', providerDeletedAt: null },
      select: { id: true },
    })
    if (!receivedMessage) return notFound
    const { id, filename, mime, kind, sizeBytes } = attachment
    const metadata = { id, filename, mime, kind, sizeBytes: sizeBytes.toString() }
    const imageMime = mime.split(';', 1)[0]!.trim().toLowerCase()
    const isImage = imageMimes.has(imageMime)
    const reader = documentReadKind(filename, mime)
    if (isImage && sizeBytes > maxImageBytes) return imageTooLarge
    if (!isImage && reader === 'binary') return metadata
    if (!isImage && reader !== 'text' && sizeBytes > DIRECT_DOCUMENT_READ_MAX_BYTES) {
      return { code: 'ATTACHMENT_TOO_LARGE', error: 'This attachment is too large to extract. Open it in the Inbox.' }
    }
    if (!isImage && reader === 'pdf' && input.offset !== undefined && input.offset !== 0) {
      return { code: 'INVALID_OFFSET', error: 'PDF reads start at the first page.' }
    }
    if (!fileService) return { code: 'STORAGE_UNAVAILABLE', error: 'File storage is unavailable.' }
    try {
      const opened = await fileService.openStream(id, organizationId)
      if (!opened) return { code: 'ATTACHMENT_UNAVAILABLE', error: 'The stored file is unavailable.' }
      if (isImage) {
        const bytes = await readStreamCapped(opened.stream, maxImageBytes)
        if (!bytes) return imageTooLarge
        return new McpImageResult(metadata, { type: 'image', data: bytes.toString('base64'), mimeType: imageMime })
      }
      const lines = await readLocalAttachmentContent(opened.stream, attachment, {
        offset: input.offset, limit: input.limit,
      })
      return { ...metadata, content: lines.join('\n') }
    } catch {
      return { code: 'ATTACHMENT_UNREADABLE', error: 'The attachment could not be read. Open it in the Inbox.' }
    }
  },
}]
