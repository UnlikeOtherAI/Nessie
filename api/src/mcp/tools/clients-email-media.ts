import { EMAIL_BODY_MEDIA_GUIDANCE, emailPictureByteLimit, isEmailPictureMime, renderEmailPicture } from '@nessie/runtime'
import { EmailLinkPreviewRequestSchema, EmailMediaCheckRequestSchema,
  formatEmailPictureSource } from '@nessie/schemas'
import { z } from 'zod'

import { checkActorEmailMedia, guardEmailMedia, storeEmailLinkPreview } from '../../services/email-media.js'
import { storeMessageUpload } from '../../services/message-upload.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import { binaryFields, stageBinary } from '../mail-upload.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { admitClientsPerson } from './clients-person.js'
import { MCP_ATTACHMENT_MAX_BYTES } from '../upload-limit.js'

const uploadInput = z.object({
  ...binaryFields,
  mime: z.string().trim().min(1).max(255).optional(),
  filename: z.string().trim().min(1).max(255),
  contentBase64: z.string().max(Math.ceil(MCP_ATTACHMENT_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/u).optional(),
})

const pictureMarkdown = (attachmentId: string, variant: 'plain' | 'play', label: string) =>
  `![${label}](${formatEmailPictureSource({ attachmentId, variant })})`

export const clientsUploadReceipt = async (stored: { id: string; mime: string }, bytes: Buffer) => {
  const picture = isEmailPictureMime(stored.mime) && bytes.length <= emailPictureByteLimit(stored.mime)
    && await renderEmailPicture(bytes, stored.mime, false).catch(() => null)
  return { attachmentId: stored.id, ...(picture ? { markdown: pictureMarkdown(stored.id, 'plain', 'Picture') } : {}) }
}

export const clientsEmailMediaTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_file_upload', title: 'Upload a file for Clients', effect: 'write',
    description: 'Upload up to 10 MiB. Give filename, mime, sizeBytes and optional sha256 for a single-use PUT, '
      + 'or contentBase64 for small files. Use the returned attachmentId on email start or reply. '
      + 'Email-ready PNG, JPEG, WebP and GIF files also return Markdown for an inline picture.',
    inputSchema: uploadInput.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { actorContext, fileService, prisma } = context
      if (!fileService) return CLIENTS_UNAVAILABLE
      if (!await newsletterScope(prisma, actorContext)) return NOT_IN_CLIENTS
      const startedAt = Date.now()
      const { mime = 'application/octet-stream', filename, contentBase64 } = uploadInput.parse(input)
      if (input.sizeBytes !== undefined) return stageBinary(context, input, { kind: 'clients' })
      if (contentBase64 === undefined || input.sha256 !== undefined) {
        return { code: 'VALIDATION_ERROR', error: 'Supply sizeBytes for PUT or contentBase64 for inline upload.' }
      }
      const bytes = Buffer.from(contentBase64, 'base64')
      if (bytes.toString('base64') !== contentBase64) {
        return { code: 'VALIDATION_ERROR', error: 'Supply the complete file as canonical base64.' }
      }
      if (bytes.length > MCP_ATTACHMENT_MAX_BYTES) {
        return { code: 'FILE_TOO_LARGE', error: 'The file exceeds the 10 MiB upload limit.' }
      }
      return clientsCall(async () => {
        const stored = await storeMessageUpload({ fileService, prisma }, actorContext, {
          bytes, mime, filename, source: 'mcp.clients.file_upload', startedAt,
        })
        return clientsUploadReceipt(stored, bytes)
      })
    },
  },
  {
    name: 'nessie_clients_email_link_preview', title: 'Make an email link preview', effect: 'write', openWorld: true,
    description: 'Fetch a still for a YouTube, Vimeo, Loom or other web page link and upload it as your picture. '
      + 'Returns Markdown for a linked picture with a play button.',
    inputSchema: EmailLinkPreviewRequestSchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { actorContext, clients, fileService, prisma, requestMetadata } = context
      const rateLimiter = clients?.rateLimiter
      if (!rateLimiter || !fileService) return CLIENTS_UNAVAILABLE
      if (!await newsletterScope(prisma, actorContext)) return NOT_IN_CLIENTS
      const { url } = EmailLinkPreviewRequestSchema.parse(input)
      return clientsCall(async () => {
        const rate = await guardEmailMedia(rateLimiter, 'preview', actorContext,
          requestMetadata?.ip, requestMetadata?.userAgent)
        if (!rate.allowed) return { code: 'RATE_LIMITED', error: 'Too many requests.',
          details: { retryAfterSeconds: rate.retryAfterSeconds } }
        const preview = await storeEmailLinkPreview(fileService, actorContext, url)
        if (!preview) return { code: 'EMAIL_PICTURE_UNAVAILABLE', error: 'This link has no usable preview picture.' }
        return { ...preview,
          markdown: `[${pictureMarkdown(preview.attachmentId, 'play', 'Play video')}](<${new URL(url).href}>)` }
      })
    },
  },
  {
    name: 'nessie_clients_email_media_check', title: 'Check pictures and documents in email', effect: 'read',
    description: 'Check a draft for unavailable pictures and documents, and see what a person’s Outbox Send would share. '
      + 'MCP sends require active document links.' + EMAIL_BODY_MEDIA_GUIDANCE,
    inputSchema: EmailMediaCheckRequestSchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { actorContext, clients, prisma, requestMetadata } = context
      const rateLimiter = clients?.rateLimiter
      const documentLinks = clients?.outbox?.emailDocumentLinks
      if (!rateLimiter || !documentLinks) return CLIENTS_UNAVAILABLE
      if (!await newsletterScope(prisma, actorContext)) return NOT_IN_CLIENTS
      const { body } = EmailMediaCheckRequestSchema.parse(input)
      return clientsCall(async () => {
        const rate = await guardEmailMedia(rateLimiter, 'check', actorContext,
          requestMetadata?.ip, requestMetadata?.userAgent)
        if (!rate.allowed) return { code: 'RATE_LIMITED', error: 'Too many requests.',
          details: { retryAfterSeconds: rate.retryAfterSeconds } }
        const admitted = await admitClientsPerson(context, body)
        if ('error' in admitted) return admitted
        return checkActorEmailMedia(prisma, admitted.actor, body, documentLinks)
      })
    },
  },
]
