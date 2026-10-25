import { Readable } from 'node:stream'

import { classifyUpload } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { KNOWLEDGE_EXTRACT_MAX_ATTACHMENT_BYTES } from '@nessie/schemas'
import { fileServiceFor } from '../file-service.js'
import { markUnknownPrivateConversationChannels } from '../execute/private-conversation-lineage.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildVisibleChannelWhere, resolveRunTeamId } from './access.js'
import { readPdfContent } from './attachment-pdf.js'
import { createDocumentOcr } from '../../documents/mistral-ocr.js'
import { extractOfficeText } from '../../documents/office-text.js'
import { readDocumentBytes } from '../../documents/source.js'
import { parseAttachmentTextRange, readAttachmentText, type AttachmentTextRange } from './attachment-text.js'
import { admitAttachmentRead } from './attachment-read-access.js'
import { recordMessageChannelRead } from './message-search-basis.js'
import { clampLimit, formatSection } from './tool-output.js'

const isTextLikeMime = (mime: string): boolean =>
  mime.startsWith('text/') ||
  mime === 'application/json' ||
  mime === 'application/xml' ||
  mime.endsWith('+json') ||
  mime.endsWith('+xml')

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

  // Resolve the candidate message ids in a thread/channel the caller can see,
  // then list attachments linked to those messages. Without a user context fall
  // back to the run's own thread.
  const threadId = input.threadId ?? (input.channelId ? undefined : context.run.threadId)
  // A user actor (or the PA acting for its owner) sees attachments in channels
  // that user can reach. An autonomous run has no user to inherit reach from, so
  // it must NOT fall back to the whole organisation — that hands it every
  // channel's attachments. Its own channel is the correct bound.
  const visibleChannel = userId
    ? buildVisibleChannelWhere(organizationId, userId, resolveRunTeamId(context))
    : { id: context.channel.id, organizationId }

  const messageWhere = input.channelId
    ? { thread: { channelId: input.channelId, channel: visibleChannel } }
    : { thread: { id: threadId, channel: visibleChannel } }

  const messages = await context.prisma.message.findMany({
    where: messageWhere,
    select: {
      id: true,
      basisScopes: { select: { scopeId: true, scopeType: true } },
      thread: { select: { channel: { select: { id: true, visibility: true } } } },
    },
    take: 200,
  })
  const messageIds = messages.map((m) => m.id)
  // A filename names what exists somewhere. Record the channels listed from,
  // and inherit the basis of any message whose attachments are being named.
  recordMessageChannelRead(
    context,
    messages.map((message) => message.thread.channel),
  )
  context.consumedSources?.addAll(messages.flatMap((message) => message.basisScopes))
  if (context.consumedSources) {
    markUnknownPrivateConversationChannels(
      context.consumedSources,
      messages.map((message) => message.thread.channel),
    )
  }

  if (messageIds.length === 0) {
    return {
      inputSummary: input.channelId
        ? `channelId=${input.channelId}`
        : `threadId=${threadId}`,
      outputPreview: 'No accessible messages found for the requested scope.',
      toolName: 'attachment_list',
    }
  }

  const attachments = await context.prisma.attachment.findMany({
    where: { organizationId, messageId: { in: messageIds } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, filename: true, mime: true, sizeBytes: true },
    take,
  })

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
  input: { id?: string } & AttachmentTextRange,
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
  if (isDocument && Number(attachment.sizeBytes) > KNOWLEDGE_EXTRACT_MAX_ATTACHMENT_BYTES) {
    return answer([
      `content=(this document is too large to read here: documents are read up to ${KNOWLEDGE_EXTRACT_MAX_ATTACHMENT_BYTES} `
      + 'bytes. Ask the person for a smaller copy.)',
    ])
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
  if (isPdf) {
    const bytes = await readDocumentBytes(opened.stream)
    const ocr = createDocumentOcr({
      attribution: attributionFromActorContext(context.actorContext, {
        agentId: context.agentId, agentKind: context.agentKind, runId: context.run.id,
      }),
      ledgerIdentity: context.ledgerIdentity,
      toolCallId: context.toolCallId ?? '',
      signal: context.signal,
    })
    return answer(await readPdfContent(bytes, async (source, pages) => {
      if (context.runContext?.run.personalInferenceSnapshot != null) {
        throw new Error('This private inference source cannot send document bytes to external OCR.')
      }
      return ocr(source, pages)
    }), bytes.byteLength)
  }
  if (isDocument) {
    const bytes = await readDocumentBytes(opened.stream)
    const extracted = await extractOfficeText(bytes, attachment.filename, attachment.mime)
    const text = await readAttachmentText(Readable.from([extracted]), textRange)
    return answer(text.lines, bytes.byteLength)
  }
  const text = await readAttachmentText(opened.stream, textRange)
  return answer(text.lines, text.downloadedBytes)
}
