import { Readable } from 'node:stream'

import { Prisma } from '@prisma/client'
import { classifyUpload } from '@nessie/knowledge'
import {
  attributionFromActorContext,
  resolveDisclosureViewer,
  viewerSatisfiesBasis,
  withDevSectionAccess,
} from '@nessie/runtime'
import { DIRECT_DOCUMENT_READ_MAX_BYTES, type DocumentReadInput } from '@nessie/schemas'
import { fileServiceFor } from '../file-service.js'
import { markUnknownPrivateConversationChannels } from '../execute/private-conversation-lineage.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildVisibleChannelWhere, resolveRunTeamId } from './access.js'
import { readDocumentBytes } from '../../documents/source.js'
import { isTextLikeMime, readDocumentBytesAsText } from './document-bytes-text.js'
import { parseAttachmentTextRange, readAttachmentText, type AttachmentTextRange } from './attachment-text.js'
import { admitAttachmentRead } from './attachment-read-access.js'
import { recordMessageChannelRead, UNRESTRICTED_MESSAGES_ONLY } from './message-search-basis.js'
import { clampLimit, formatSection } from './tool-output.js'
import { readPreparedDocument, requestsDocumentSections } from './document-sections.js'

export const runAttachmentUploadTool = async (
  context: BuiltinToolRuntimeContext,
  input: { filename?: string; mime?: string; contentBase64?: string },
): Promise<ToolExecutionResult> => {
  const filename = (input.filename ?? '').trim()
  const mime = (input.mime ?? '').trim() || 'application/octet-stream'
  if (!filename) {
    throw new Error('filename is required.')
  }
  if (!input.contentBase64) {
    throw new Error('contentBase64 is required.')
  }

  const bytes = Buffer.from(input.contentBase64, 'base64')
  if (bytes.byteLength === 0) {
    throw new Error('contentBase64 decoded to zero bytes.')
  }

  const organizationId = context.channel.organizationId
  const uploaderId =
    context.actorContext.actor.actorType === 'user'
      ? context.actorContext.actor.actorId
      : context.actorContext.actionContext.effectiveUserId ?? null

  const { attachment } = await fileServiceFor(context.prisma).store({
    attribution: attributionFromActorContext(context.actorContext),
    organizationId,
    uploaderId,
    filename,
    mime,
    body: Readable.from(bytes),
  })

  return {
    connectorUsage: {
      connectorType: 'storage',
      target: 'attachment',
      operation: 'upload',
      calls: 1,
      units: Number(attachment.sizeBytes),
      unitType: 'bytes',
      metadata: { attachmentId: attachment.id, source: 'worker.attachment_upload' },
    },
    inputSummary: `filename=${filename}`,
    outputPreview: [
      `Uploaded attachment id=${attachment.id}`,
      `filename=${attachment.filename} | mime=${attachment.mime} | sizeBytes=${attachment.sizeBytes}`,
      'Link it to a message via send_message attachmentIds.',
    ].join('\n'),
    toolName: 'attachment_upload',
  }
}

export const runAttachmentListTool = async (
  context: BuiltinToolRuntimeContext,
  input: { threadId?: string; channelId?: string; limit?: unknown },
): Promise<ToolExecutionResult> => {
  const userId =
    context.actorContext.actor.actorType === 'user'
      ? context.actorContext.actor.actorId
      : context.actorContext.actionContext.effectiveUserId ?? null

  const organizationId = context.channel.organizationId
  const take = clampLimit(input.limit, 20)

  // List the files linked to messages in a thread/channel the caller can see.
  // Without a user context fall back to the run's own thread.
  const threadId = input.threadId ?? (input.channelId ? undefined : context.run.threadId)
  // A user actor (or the PA acting for its owner) sees attachments in channels
  // that user can reach. An autonomous run has no user to inherit reach from, so
  // it must NOT fall back to the whole organisation — that hands it every
  // channel's attachments. Its own channel is the correct bound.
  const visibleChannel = userId
    ? buildVisibleChannelWhere(organizationId, userId, resolveRunTeamId(context))
    : { id: context.channel.id, organizationId }
  const channelIds = (await context.prisma.channel.findMany({
    where: { AND: [visibleChannel, input.channelId ? { id: input.channelId } : {}] },
    select: { id: true },
  })).map((channel) => channel.id)

  // The reach is inside the query that picks the files; for a live user viewer
  // we also allow restricted messages whose basis the viewer satisfies (matching
  // `attachment_read`), while autonomous runs stay strictly on unrestricted rows.
  const queryTake = userId ? Math.min(take * 4, 200) : take
  const candidateAttachments = channelIds.length === 0 || (!input.channelId && !threadId) ? [] : await context.prisma
    .$queryRaw<{ id: string; filename: string; mime: string; sizeBytes: bigint; messageId: string }[]>(Prisma.sql`
      SELECT a.id, a.filename, a.mime, a.size_bytes AS "sizeBytes", a.message_id AS "messageId"
      FROM attachments a
      JOIN messages m ON m.id = a.message_id
      JOIN threads t ON t.id = m.thread_id
      WHERE a.organization_id = ${organizationId}::uuid
        AND m.deleted_at IS NULL
        ${userId ? Prisma.empty : Prisma.sql`AND ${UNRESTRICTED_MESSAGES_ONLY}`}
        AND t.channel_id IN (${Prisma.join(channelIds.map((id) => Prisma.sql`${id}::uuid`))})
        ${input.channelId ? Prisma.empty : Prisma.sql`AND m.thread_id = ${threadId}::uuid`}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ${queryTake}`)

  // A filename names what exists somewhere. Verify viewer basis per message,
  // record the channels the returned files were listed from, and inherit the
  // basis of exactly the messages they belong to.
  const candidateMessages = candidateAttachments.length === 0 ? [] : await context.prisma.message.findMany({
    where: { id: { in: [...new Set(candidateAttachments.map((attachment) => attachment.messageId))] } },
    select: {
      id: true,
      basisScopes: { select: { scopeId: true, scopeType: true } },
      thread: {
        select: {
          channel: { select: { id: true, systemChannelType: true, type: true, visibility: true } },
        },
      },
    },
  })
  const messageById = new Map(candidateMessages.map((message) => [message.id, message]))
  let attachments = candidateAttachments
  if (userId && candidateAttachments.length > 0) {
    const allBasis = candidateMessages.flatMap((message) => message.basisScopes)
    const viewer = allBasis.length > 0
      ? await withDevSectionAccess(
          context.prisma,
          await resolveDisclosureViewer(context.prisma, organizationId, userId, {
            teamId: resolveRunTeamId(context),
            sourceActor: context.actorContext,
          }),
          allBasis,
        )
      : null
    attachments = candidateAttachments
      .filter((attachment) => {
        const message = messageById.get(attachment.messageId)
        if (!message) return false
        return message.basisScopes.length === 0
          || (viewer !== null && viewerSatisfiesBasis(message.basisScopes, viewer))
      })
      .slice(0, take)
  }
  const returnedMessageIds = new Set(attachments.map((attachment) => attachment.messageId))
  const messages = candidateMessages.filter((message) => returnedMessageIds.has(message.id))
  const normalizedChannels = messages.map((message) => {
    const channel = message.thread.channel
    return {
      ...channel,
      visibility: channel.type === 'dm' || channel.systemChannelType ? 'private' : channel.visibility,
    }
  })
  recordMessageChannelRead(context, normalizedChannels)
  context.consumedSources?.addAll(messages.flatMap((message) => message.basisScopes))
  if (context.consumedSources) {
    markUnknownPrivateConversationChannels(context.consumedSources, normalizedChannels)
  }

  const lines = attachments.map(
    (a, index) =>
      `${index + 1}. id=${a.id} | ${a.filename} | mime=${a.mime} | sizeBytes=${a.sizeBytes}`,
  )

  return {
    inputSummary: input.channelId
      ? `channelId=${input.channelId}`
      : `threadId=${threadId}`,
    outputPreview:
      formatSection(`Attachments (${lines.length})`, lines) || 'No attachments found.',
    toolName: 'attachment_list',
  }
}

/**
 * Read a stored file the run may read (`admitAttachmentRead`): its details,
 * and its text where it has any — a bounded text range, a PDF page by
 * page. Images and other files answer with their details, as they always did.
 */
export const runAttachmentReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: { id?: string } & AttachmentTextRange & DocumentReadInput,
): Promise<ToolExecutionResult> => {
  const id = (input.id ?? '').trim()
  if (!id) {
    throw new Error('id is required.')
  }
  const textRange = parseAttachmentTextRange(input)

  const attachment = await context.prisma.attachment.findUnique({ where: { id } })
  if (!attachment || attachment.organizationId !== context.channel.organizationId) {
    throw new Error('Attachment not found.')
  }

  // Even the metadata-only answers below name a file, so the read is admitted
  // — and its provenance stamped on the run — before anything is returned.
  await admitAttachmentRead(context, attachment)

  const metadataLines = [
    `id=${attachment.id}`,
    `filename=${attachment.filename}`,
    `mime=${attachment.mime}`,
    `kind=${attachment.kind}`,
    `sizeBytes=${attachment.sizeBytes}`,
  ]
  const answer = (contentLines: string[], downloadedBytes?: number): ToolExecutionResult => {
    const result: ToolExecutionResult = {
      inputSummary: `id=${id}`,
      outputPreview: [...metadataLines, ...contentLines].join('\n'),
      toolName: 'attachment_read',
    }
    if (downloadedBytes !== undefined) {
      result.connectorUsage = {
        connectorType: 'storage',
        target: 'attachment',
        operation: 'download',
        calls: 1,
        units: downloadedBytes,
        unitType: 'bytes',
        metadata: { attachmentId: attachment.id, source: 'worker.attachment_read' },
      }
    }
    return result
  }

  // The same classification Knowledge extracts uploads by: a type or a name.
  const kind = classifyUpload(attachment.filename, attachment.mime)
  const isPdf = kind === 'pdf'
  const isDocument = isPdf || kind === 'docx' || kind === 'document'
  if ((isDocument || kind === 'text') && (requestsDocumentSections(input)
    || isDocument && Number(attachment.sizeBytes) > DIRECT_DOCUMENT_READ_MAX_BYTES)) {
    return answer(await readPreparedDocument(context, attachment, {
      kind: 'attachment', actorContext: context.actorContext, channelId: context.channel.id,
      teamId: resolveRunTeamId(context), runId: context.run.id, agentId: context.agentId,
      allowExternalProcessing: context.runContext?.run.personalInferenceSnapshot == null,
    }, input))
  }
  if (!isDocument && kind !== 'text' && !isTextLikeMime(attachment.mime)) {
    return answer(['content=(binary file; metadata only)'])
  }

  const opened = await fileServiceFor(context.prisma).openStream(
    attachment.id,
    context.channel.organizationId,
  )
  if (!opened) {
    return answer(['content=(stored bytes missing)'])
  }
  if (isDocument) {
    const bytes = await readDocumentBytes(opened.stream)
    return answer(await readDocumentBytesAsText(context, {
      bytes, filename: attachment.filename, mime: attachment.mime,
    }, textRange), bytes.byteLength)
  }
  const text = await readAttachmentText(opened.stream, textRange)
  return answer(text.lines, text.downloadedBytes)
}
