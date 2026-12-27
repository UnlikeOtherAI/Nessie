import { EmailAttachmentError } from '@nessie/runtime'
import { Readable } from 'node:stream'
import { MESSAGE_UPLOAD_MAX_BYTES, reviewUrlForMailPresentation } from '@nessie/schemas'
import { ConnectedMailError } from '@nessie/team-admin'
import { documentReadKind, readLocalAttachmentContent } from '@nessie/worker/attachment-content'
import { z } from 'zod'

import { beginMailUpload, fileDetails } from '../mail-upload.js'
import type { GrantedMailbox, McpMailRuntime } from '../mail-runtime.js'
import { MessageUploadError } from '../../services/message-upload.js'
import { createKnowledgeFilePage } from '../../services/knowledge-file-create.js'
import { resolveKnowledgeSpaceWrite } from '../../services/knowledge-space-write.js'
import type { McpToolDefinition } from '../tool-context.js'
import {
  folderSchema,
  isDisallowedExternalFolder,
  MAIL_UNAVAILABLE,
  mailboxIdSchema,
  mailFailureCode,
  normalizeFolderForGrant,
  resolveSealedAttachment,
  resolveSealedThread,
  UNTRUSTED_MAIL_NOTE,
  withMailOp,
} from './mail-shared.js'

const MAX_SERIALIZED_TEXT_OUTPUT_BYTES = 72_000
const MAX_UPLOAD_BASE64_CHARS = Math.ceil(MESSAGE_UPLOAD_MAX_BYTES / 3) * 4

const isPersonalOnlySpace = (
  space: { visibility?: string; userId?: string | null; memberUserIds: string[]; memberAgentIds: string[] },
  userId: string,
): boolean =>
  space.visibility === 'private'
  && space.userId === userId
  && space.memberUserIds.every(id => id === userId)
  && space.memberAgentIds.length === 0

const resolveTarget = (
  mail: McpMailRuntime,
  grant: GrantedMailbox,
  input: {
    attachmentRef?: string
    threadId?: string
    messageId?: string
    attachmentIndex?: number
    folder?: string
  },
) => {
  if (input.attachmentRef) {
    const opened = resolveSealedAttachment(mail, grant, input.attachmentRef)
    if (!opened) return { error: 'search_again' as const }
    if (isDisallowedExternalFolder(opened.folder ?? undefined)) return { error: 'folder' as const }
    return { target: { ...opened, folder: opened.folder ?? undefined } }
  }
  if (!input.threadId || !input.messageId || input.attachmentIndex === undefined) {
    return { error: 'target' as const }
  }
  if (isDisallowedExternalFolder(input.folder)) return { error: 'folder' as const }
  const folder = normalizeFolderForGrant(grant, input.folder)
  const resolved = resolveSealedThread(mail, grant, folder, input.threadId)
  if (!resolved.ok) return { error: 'search_again' as const }
  return {
    target: {
      threadId: resolved.threadId,
      messageId: input.messageId,
      attachmentIndex: input.attachmentIndex,
      folder,
    },
  }
}

export const mailAttachmentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_mail_attachment_read',
    title: 'Read a mail attachment',
    effect: 'read',
    openWorld: true,
    description:
      'Extract bounded UTF-8 text or PDF pages (up to 72 KB) from an attachment on a selected mailbox without '
      + 'modifying provider flags or persisting bytes. Pass attachmentRef from nessie_mail_thread_get.',
    inputSchema: {
      mailboxId: mailboxIdSchema,
      attachmentRef: z.string().min(1).max(4000).optional(),
      threadId: z.string().min(1).max(8000).optional(),
      messageId: z.string().min(1).max(500).optional(),
      attachmentIndex: z.number().int().min(0).max(99).optional(),
      folder: folderSchema,
      offset: z.number().int().min(0).max(2_000_000).optional(),
      limit: z.number().int().min(1).max(24_000).optional(),
    },
    run: (context, input) => withMailOp(context, 'read', ['mail_read'], async mail => {
      if (!mail.attachment) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Attachment reading is unavailable.' }
      const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      const resolved = resolveTarget(mail, grant, input as never)
      if ('error' in resolved) {
        return resolved.error === 'folder'
          ? {
            code: 'MAIL_FOLDER_UNAVAILABLE',
            error: 'Draft, spam, and trash folders are excluded for external reads.',
          }
          : { code: 'search_again', error: 'Read the mail thread again for a valid attachmentRef.' }
      }
      try {
        const file = await mail.run(grant, signal => mail.attachment!(grant, resolved.target, signal))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        const kind = documentReadKind(file.filename, file.contentType)
        const lines = await readLocalAttachmentContent(
          Readable.from([file.content]),
          { filename: file.filename, mime: file.contentType },
          {
            ...(typeof input.offset === 'number' ? { offset: input.offset } : {}),
            ...(typeof input.limit === 'number' ? { limit: input.limit } : {}),
          },
        )
        let content = lines.join('\n')
        let truncated = false
        while (Buffer.byteLength(content, 'utf8') > MAX_SERIALIZED_TEXT_OUTPUT_BYTES - 2048) {
          content = content.slice(0, Math.floor(content.length * 0.75))
          truncated = true
        }
        return {
          untrusted: UNTRUSTED_MAIL_NOTE,
          mailboxId: grant.grantId,
          filename: file.filename,
          contentType: file.contentType,
          sizeBytes: file.content.byteLength,
          kind,
          content,
          truncated,
        }
      } catch (error) {
        return { code: mailFailureCode(error), error: 'This attachment could not be read.' }
      }
    }),
  },
  {
    name: 'nessie_mail_attachment_save_to_docs',
    title: 'Save a mail attachment to Documents',
    effect: 'write',
    description:
      'Stream an email attachment directly into a writable Nessie Documents space on the server without routing '
      + 'base64 through the model. Personal mailbox saves to a shared space require confirmSharedSpace: true.',
    inputSchema: {
      mailboxId: mailboxIdSchema,
      attachmentRef: z.string().min(1).max(4000).optional(),
      threadId: z.string().min(1).max(8000).optional(),
      messageId: z.string().min(1).max(500).optional(),
      attachmentIndex: z.number().int().min(0).max(99).optional(),
      folder: folderSchema,
      spaceId: z.string().uuid(),
      parentPageId: z.string().uuid().optional(),
      title: z.string().trim().min(1).max(300).optional(),
      confirmSharedSpace: z.boolean().optional(),
    },
    run: (context, input) => withMailOp(context, 'write', ['mail_read', 'documents_write'], async mail => {
      if (!mail.attachment || !context.knowledge || !context.fileService) {
        return { code: 'STORAGE_UNAVAILABLE', error: 'Document storage is unavailable.' }
      }
      const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      const resolved = resolveTarget(mail, grant, input as never)
      if ('error' in resolved) {
        return { code: 'search_again', error: 'Read the mail thread again for a valid attachmentRef.' }
      }
      const policy = await context.checkPolicy(context.prisma, context.actorContext, 'knowledge_page', 'create')
      if (!policy.allowed) {
        return { code: 'POLICY_DENIED', error: `Knowledge base access denied: ${policy.reasonCode}` }
      }
      const viewer = await context.knowledge.buildViewer(context.actorContext)
      const destination = await resolveKnowledgeSpaceWrite(
        context.knowledge.provider,
        context.actorContext.tenant.organizationId,
        input.spaceId as string,
        viewer,
      )
      if (destination.kind === 'missing') return { code: 'KNOWLEDGE_SPACE_NOT_FOUND', error: 'Docs space not found.' }
      if (destination.kind === 'denied') {
        return { code: 'WRITE_NOT_PERMITTED', error: 'You cannot write to this space.' }
      }
      if (grant.scope === 'personal'
        && !isPersonalOnlySpace(destination.space, context.actorContext.actor.actorId)
        && input.confirmSharedSpace !== true) {
        return {
          code: 'CONFIRM_SHARED_SPACE_REQUIRED',
          error:
            'Confirm saving an attachment from a personal mailbox into a shared team space '
            + 'with confirmSharedSpace: true.',
        }
      }
      try {
        const file = await mail.run(grant, signal => mail.attachment!(grant, resolved.target, signal))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        const outcome = await createKnowledgeFilePage(
          { prisma: context.prisma, provider: context.knowledge.provider, fileService: context.fileService },
          {
            actor: context.actorContext,
            space: destination.space,
            parentPageId: input.parentPageId as string | undefined,
            title: (input.title as string | undefined) ?? file.filename,
            filename: file.filename,
            mime: file.contentType,
            body: Object.assign(Readable.from([file.content]), { truncated: false }),
            auditRequest: context.auditRequest,
          },
        )
        if (outcome.kind !== 'created') {
          return { code: 'SOURCE_TOO_LARGE', error: 'Attachment exceeds the document import limit.' }
        }
        const reviewUrl = await mail.threadUrl(reviewUrlForMailPresentation({
          source: grant.source,
          accountId: grant.accountId,
          mode: 'thread',
          threadId: resolved.target.threadId,
          ...(resolved.target.folder && grant.source !== 'gmail' ? { folder: resolved.target.folder } : {}),
        }))
        return {
          pageId: outcome.row.id,
          spaceId: outcome.row.spaceId,
          title: outcome.row.title,
          attachmentId: outcome.attachmentId,
          reviewUrl,
        }
      } catch (error) {
        if (error instanceof ConnectedMailError) return { code: error.code, error: 'Attachment could not be saved.' }
        return { code: 'SAVE_FAILED', error: 'Attachment could not be saved to Documents.' }
      }
    }),
  },
  {
    name: 'nessie_mail_file_upload',
    title: 'Upload a file for mail',
    effect: 'write',
    description:
      'For a local file provide filename, contentType, sizeBytes and optional sha256. PUT the raw file with '
      + 'Content-Length and the returned headers to uploadUrl within five minutes. Pass the response attachmentId '
      + 'to nessie_mail_send. Alternatively supply text, contentBase64, attachmentId or a readable documentId '
      + 'in the sending team. Maximum 25 MiB.',
    inputSchema: {
      sizeBytes: fileDetails.shape.sizeBytes.optional(),
      sha256: fileDetails.shape.sha256,
      filename: fileDetails.shape.filename.optional(),
      contentType: z.string().trim().min(3).max(200).optional(),
      contentBase64: z.string().max(MAX_UPLOAD_BASE64_CHARS).optional(),
      text: z.string().max(2_000_000).optional(),
      documentId: z.string().uuid().optional(),
      attachmentId: z.string().uuid().optional(),
    },
    run: (context, input) => {
      const scopes = typeof input.documentId === 'string'
        ? (['mail_write', 'documents_read'] as const)
        : (['mail_write'] as const)
      return withMailOp(context, 'write', scopes, async mail => {
        if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Staging mail attachments is unavailable.' }
        const remaining = await mail.releaseGrants()
        if (!remaining) return MAIL_UNAVAILABLE
        try {
          const sources = [input.sizeBytes, input.contentBase64, input.text, input.attachmentId, input.documentId]
          if (sources.filter(value => value !== undefined).length !== 1
            || (input.sha256 !== undefined && input.sizeBytes === undefined)) {
            return { code: 'VALIDATION_ERROR', error: 'Choose one file source. Use sha256 only with sizeBytes.' }
          }
          if (input.sizeBytes !== undefined) {
            const details = fileDetails.safeParse(input)
            if (!details.success) return { code: 'VALIDATION_ERROR', error: 'Provide a filename and valid MIME type.' }
            if (!context.publicOrigin) return { code: 'UPLOAD_UNAVAILABLE', error: 'No upload origin configured.' }
            const origin = new URL(context.publicOrigin)
            if (mail.localPort) origin.port = String(mail.localPort)
            return beginMailUpload(mail.secret, origin.href, context.actorContext, details.data)
          }
          return await mail.actions.uploadFile(input as never)
        } catch (error) {
          if (error instanceof MessageUploadError) return { code: error.code, error: error.message }
          if (error instanceof EmailAttachmentError && error.code === 'ATTACHMENTS_UNAVAILABLE') {
            return { code: error.code, error: 'Select a file you can read in the sending team.' }
          }
          const code = error instanceof EmailAttachmentError ? 'too_large' : mailFailureCode(error)
          return { code, error: code === 'too_large'
            ? 'Choose a non-empty file up to 25 MiB.' : 'File could not be staged.' }
        }
      })
    },
  },
]
