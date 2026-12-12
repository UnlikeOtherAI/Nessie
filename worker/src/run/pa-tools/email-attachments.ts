import { htmlToText, looksLikeEmailHtml, readMailboxMessageParts } from '@nessie/agent-mail'
import { EmailAttachmentError, loadEmailAttachments, type EmailAttachment, type FileService } from '@nessie/runtime'
import {
  ConnectedMailForwardedAttachmentSchema,
  EmailAttachmentIdsSchema,
  MESSAGE_ATTACHMENT_LIMIT,
  MESSAGE_UPLOAD_MAX_BYTES,
  type ConnectedMailForwardedAttachment,
} from '@nessie/schemas'
import {
  mailboxDialOptions,
  openMailboxEndpoints,
  readConnectedMailAttachment,
  renderEmailBody,
  type ConnectedMailDeps,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { requireActingUserId, resolveRunTeamId } from './access.js'
import { admitAttachmentRead, type AttachmentReadContext } from './attachment-read-access.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from './knowledge-basis.js'
import { loadReadableVersion, openReadablePage, versionPlainText } from './knowledge-page-gate.js'
import { recordPrivateMailRead } from './mail-presentation-access.js'
import { useMailbox } from './mailbox-tool-access.js'

export const DocumentIdsInputSchema = z.array(z.string().uuid()).max(MESSAGE_ATTACHMENT_LIMIT)
export const ForwardedAttachmentsInputSchema = z
  .array(ConnectedMailForwardedAttachmentSchema)
  .max(MESSAGE_ATTACHMENT_LIMIT)

export type RunMailSendFileSelection = {
  attachmentIds?: unknown
  documentIds?: readonly string[]
  forwardedAttachments?: readonly ConnectedMailForwardedAttachment[]
  files?: FileService
  serviceDeps?: Partial<ConnectedMailDeps>
}

const documentFilename = (title: string): string => {
  const base = title.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 120) || 'document'
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`
}

export const loadRunEmailAttachments = async (context: AttachmentReadContext, ids: unknown, files?: FileService) => {
  const attachmentIds = EmailAttachmentIdsSchema.parse(ids ?? [])
  if (!attachmentIds.length) return []
  return loadEmailAttachments({ prisma: context.prisma, files: files ?? fileServiceFor(context.prisma) }, {
    organizationId: context.channel.organizationId,
    attachmentIds,
    authorize: (attachment) => admitAttachmentRead(context, attachment),
  })
}

const loadRunDocumentAttachments = async (
  context: BuiltinToolRuntimeContext,
  documentIds: readonly string[],
  files: FileService,
): Promise<EmailAttachment[]> => {
  if (!documentIds.length) return []
  if (new Set(documentIds).size !== documentIds.length) {
    throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
  }
  const teamId = resolveRunTeamId(context)
  const organizationId = String(context.channel.organizationId)
  const result: EmailAttachment[] = []
  for (const pageId of documentIds) {
    const opened = await openReadablePage(context, pageId)
    if ('refused' in opened) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    if (opened.space.teamId && opened.space.teamId !== teamId) {
      throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    }
    const versionId = opened.page.latestVersion?.id ?? opened.page.publishedVersionId
    if (!versionId) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    const version = await loadReadableVersion(context, opened, versionId)
    if ('refused' in version) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')

    recordKnowledgeSpaceRead(context, [opened.space])
    recordKnowledgeVersionRead(context, version, opened.space.id)

    if (opened.page.kind === 'file' && version.attachmentId) {
      const [file] = await loadEmailAttachments(
        { prisma: context.prisma, files },
        {
          organizationId,
          attachmentIds: [version.attachmentId],
          authorize: async () => undefined,
        },
      )
      if (!file) throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
      result.push({ ...file, id: opened.page.id })
      continue
    }

    const bodyText = await versionPlainText(context, version, { files })
    const bytes = Buffer.from(bodyText, 'utf8')
    if (bytes.byteLength > MESSAGE_UPLOAD_MAX_BYTES) {
      throw new EmailAttachmentError('ATTACHMENTS_TOO_LARGE')
    }
    result.push({
      id: opened.page.id,
      filename: documentFilename(opened.page.title),
      mime: 'text/markdown; charset=utf-8',
      bytes,
    })
  }
  return result
}

const loadRunForwardedMailAttachments = async (
  context: BuiltinToolRuntimeContext,
  forwarded: readonly ConnectedMailForwardedAttachment[],
  serviceDeps?: Partial<ConnectedMailDeps>,
): Promise<EmailAttachment[]> => {
  if (!forwarded.length) return []
  const userId = requireActingUserId(context)
  const teamId = resolveRunTeamId(context)
  const organizationId = String(context.channel.organizationId)
  const encryptionSecret = context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing()
  const deps: ConnectedMailDeps = {
    encryptionSecret,
    ...serviceDeps,
  }
  const files: EmailAttachment[] = []

  for (const item of forwarded) {
    try {
      if (item.source === 'mailbox') {
        const mailbox = await useMailbox(context, item.accountId)
        if (/^\d+$/u.test(item.messageId)) {
          const endpoints = await openMailboxEndpoints(context.prisma, mailbox, encryptionSecret)
          const [part] = await readMailboxMessageParts(endpoints, {
            folder: item.folder,
            uid: Number(item.messageId),
            uidValidity: null,
            indexes: [item.attachmentIndex],
            maxBytes: MESSAGE_UPLOAD_MAX_BYTES,
          }, mailboxDialOptions()) ?? []
          if (!part || part.status !== 'read') {
            throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
          }
          files.push({
            id: `${item.source}:${item.accountId}:${item.messageId}:${item.attachmentIndex}`,
            filename: part.filename || `attachment-${item.attachmentIndex + 1}`,
            mime: part.contentType || 'application/octet-stream',
            bytes: part.content,
          })
          continue
        }
      } else {
        recordPrivateMailRead(context, userId)
      }

      const attachment = await readConnectedMailAttachment(context.prisma, {
        organizationId,
        teamId,
        userId,
        gmailAgentId: context.agentId,
      }, item, deps)
      files.push({
        id: `${item.source}:${item.accountId}:${item.messageId}:${item.attachmentIndex}`,
        filename: attachment.filename,
        mime: attachment.contentType,
        bytes: attachment.content,
      })
    } catch (error) {
      if (error instanceof EmailAttachmentError) throw error
      throw new EmailAttachmentError('ATTACHMENTS_UNAVAILABLE')
    }
  }
  return files
}

/** Load pending uploads, entitled Docs files/pages, and forwarded mail attachments within caps. */
export const loadRunMailSendFiles = async (
  context: BuiltinToolRuntimeContext,
  selection: RunMailSendFileSelection = {},
): Promise<EmailAttachment[]> => {
  const attachmentIds = EmailAttachmentIdsSchema.parse(selection.attachmentIds ?? [])
  const documentIds = DocumentIdsInputSchema.parse(selection.documentIds ?? [])
  const forwardedAttachments = ForwardedAttachmentsInputSchema.parse(selection.forwardedAttachments ?? [])
  const totalCount = attachmentIds.length + documentIds.length + forwardedAttachments.length
  if (totalCount === 0) return []
  if (totalCount > MESSAGE_ATTACHMENT_LIMIT) {
    throw new EmailAttachmentError('ATTACHMENTS_TOO_LARGE')
  }
  const files = selection.files ?? fileServiceFor(context.prisma)
  const [uploads, documents, forwarded] = await Promise.all([
    loadRunEmailAttachments(context, attachmentIds, files),
    loadRunDocumentAttachments(context, documentIds, files),
    loadRunForwardedMailAttachments(context, forwardedAttachments, selection.serviceDeps),
  ])
  const combined = [...uploads, ...documents, ...forwarded]
  const totalBytes = combined.reduce((sum, file) => sum + file.bytes.byteLength, 0)
  if (totalBytes > MESSAGE_UPLOAD_MAX_BYTES) {
    throw new EmailAttachmentError('ATTACHMENTS_TOO_LARGE')
  }
  return combined
}

/** Render Markdown into sanitized HTML + plain-text parts when rich formatting is requested. */
export const renderRichAgentMailBody = (
  body: string,
  format: 'plain' | 'rich' = 'rich',
): { format: 'plain' | 'rich'; text: string; html?: string } => {
  if (format === 'plain') {
    return { format: 'plain', text: body }
  }
  if (looksLikeEmailHtml(body)) {
    return { format: 'rich', text: htmlToText(body), html: body }
  }
  const rendered = renderEmailBody(body, 'markdown', false)
  if (rendered.html) {
    return { format: 'rich', text: rendered.text, html: rendered.html }
  }
  return { format: 'plain', text: rendered.text }
}
