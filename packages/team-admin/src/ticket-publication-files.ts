import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import { executorResultImageReferences, readExecutorCommandResult } from '@nessie/executor-manage'
import type { EncryptionKeyRingInput, FileService, PrivateTicketWorkAuthority } from '@nessie/runtime'
import { EXECUTOR_RESULT_IMAGE_MAX_BYTES, sniffExecutorImageMimeType, type TicketPublicationFile } from '@nessie/schemas'

import { assertTicketPublicationBasis, ticketPublicationRefused } from './ticket-publication-content.js'

export const readPublicationImage = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const raw of stream) {
      const chunk: unknown = raw
      if (!(chunk instanceof Uint8Array)) throw ticketPublicationRefused()
      size += chunk.byteLength
      if (size > EXECUTOR_RESULT_IMAGE_MAX_BYTES) throw ticketPublicationRefused()
      chunks.push(Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  } finally {
    stream.destroy()
  }
}

/** The frozen hash covers the stored copy after FileService's metadata stripping. */
export const readFrozenPublicationFile = async (
  files: FileService, organizationId: string, file: TicketPublicationFile,
): Promise<Buffer> => {
  const opened = await files.openStream(file.attachmentId, organizationId)
  if (!opened || opened.attachment.executorCommandId || opened.attachment.uploaderId
    || opened.attachment.mime !== file.mime || opened.attachment.filename !== file.filename) {
    opened?.stream.destroy()
    throw ticketPublicationRefused()
  }
  const bytes = await readPublicationImage(opened.stream)
  if (bytes.length !== file.sizeBytes || sniffExecutorImageMimeType(bytes) !== file.mime
    || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw ticketPublicationRefused()
  return bytes
}

/** An executor screenshot must be in the acknowledged result of this exact work/thread/agent. */
export const assertPublicationOriginal = async (
  prisma: PrismaClient, authority: PrivateTicketWorkAuthority, attachmentId: string,
  encryptionSecret: EncryptionKeyRingInput,
) => {
  const original = await prisma.attachment.findFirst({
    where: { id: attachmentId, organizationId: authority.organizationId },
  })
  if (!original || original.sizeBytes > BigInt(EXECUTOR_RESULT_IMAGE_MAX_BYTES)
    || original.sizeBytes < 1n || original.kind !== 'image') throw ticketPublicationRefused()
  if (!original.executorCommandId) {
    if (original.uploaderId !== authority.ownerUserId || original.knowledgePageId || original.emailMessageId
      || original.taskId || original.taskCommentId) throw ticketPublicationRefused()
    if (original.messageId && !await prisma.message.count({ where: {
      id: original.messageId, userId: authority.ownerUserId, thread: { channelId: authority.channelId },
    } })) throw ticketPublicationRefused()
    return original
  }
  const command = await prisma.executorCommand.findFirst({
    where: { id: original.executorCommandId, state: 'result_acknowledged', toolCall: {
      agentId: authority.agentId, run: { agentId: authority.agentId,
        threadId: authority.threadId, ticketWorkId: authority.workId },
    } },
    select: { toolCall: { select: { runId: true } } },
  })
  if (!command) throw ticketPublicationRefused()
  const result = await readExecutorCommandResult(prisma, encryptionSecret, original.executorCommandId)
  const referenced = executorResultImageReferences(result ?? undefined).some((reference) => (
    reference.attachmentDigest === original.contentDigest && reference.byteLength === original.contentByteLength
      && reference.mimeType === original.mime
  ))
  if (!referenced) throw ticketPublicationRefused()
  const [basis, checkpoint] = await Promise.all([
    prisma.runBasisScope.findMany({ where: { runId: command.toolCall.runId },
      select: { scopeType: true, scopeId: true } }),
    prisma.runCheckpoint.findFirst({ where: { runId: command.toolCall.runId }, orderBy: { createdAt: 'desc' },
      select: { disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } } } }),
  ])
  assertTicketPublicationBasis(authority, basis, checkpoint?.disclosureSources ?? [])
  return original
}
