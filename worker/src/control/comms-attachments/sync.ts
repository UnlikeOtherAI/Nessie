import { Readable } from 'node:stream'

import type { Prisma, PrismaClient } from '@prisma/client'
import {
  FileTooLargeError,
  QuotaExceededError,
  type FileService,
  type LedgerAttribution,
} from '@nessie/runtime'
import {
  CommsStoredAttachmentsSchema,
  MESSAGE_UPLOAD_MAX_BYTES,
  type CommsAttachmentKind,
  type CommsAttachmentSyncJobPayload,
  type CommsStoredAttachment,
} from '@nessie/schemas'
import { CommsMediaError, enqueueAttachmentThumbnail } from '@nessie/team-admin'

import { commsFileSource, type CommsSourceDeps, type FetchedCommsFile } from './sources.js'

/*
 * `comms.attachments.sync`: a stored Clients message's files, kept
 * (docs/standards/clients-meta-channels.md → "Receiving"). Each pending entry
 * is read from its provider and stored through the one FileService, linked to
 * the message by `commsMessageId`, and the entry then names the file. A file
 * that cannot be read keeps its kind: a transient failure is retried by the
 * queue, and after the last attempt — or at once for a file that is gone or
 * too large — it is marked failed, which a person who manages the channel can
 * retry. A message the customer unsent has its files freed instead. Nothing
 * here ever fails intake: the message was committed before this job ran.
 */

export type CommsAttachmentSyncDeps = {
  prisma: PrismaClient
  fileService: FileService
  source: Omit<CommsSourceDeps, 'prisma' | 'maxBytes'>
}

type Outcome = { index: number; attachmentId: string } | { index: number; failure: 'permanent' | 'transient' }

const attributionFor = (organizationId: string): LedgerAttribution => ({
  actorId: 'worker.comms-attachments',
  actorType: 'system',
  organizationId,
  systemComponent: 'worker.comms-attachments',
  userId: null,
})

const parseEntries = (summary: unknown): CommsStoredAttachment[] => {
  const parsed = CommsStoredAttachmentsSchema.safeParse(summary ?? [])
  return parsed.success ? parsed.data : []
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/3gpp': '3gp',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/amr': 'amr',
  'audio/wav': 'wav', 'application/pdf': 'pdf',
}

/** A provider's type, as a plain `type/subtype`; anything else is bytes. */
const mimeOf = (contentType: string | null): string => {
  const value = (contentType ?? '').split(';')[0]!.trim().toLowerCase()
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(value) ? value : 'application/octet-stream'
}

/** The file's own name when it has one, else what it is and its place: `image-2.jpg`. */
const filenameOf = (fetched: FetchedCommsFile, kind: CommsAttachmentKind, index: number, mime: string): string => {
  // No path separators or control characters: the name is shown and offered as a download name.
  const own = [...(fetched.filename ?? '')]
    .filter((character) => character >= ' ' && character !== '\u007f' && character !== '/' && character !== '\\')
    .join('').trim().slice(0, 200)
  if (own) return own
  const extension = EXTENSIONS[mime]
  return `${kind}-${index + 1}${extension ? `.${extension}` : ''}`
}

const failureOf = (error: unknown): 'permanent' | 'transient' => {
  if (error instanceof CommsMediaError) return error.reason === 'unavailable' ? 'transient' : 'permanent'
  if (error instanceof QuotaExceededError || error instanceof FileTooLargeError) return 'permanent'
  return 'transient'
}

/**
 * Write the outcomes into the message's entries under its row lock, so two
 * jobs for one message never both fill an entry: the loser's file is returned
 * to be freed, as is every file of a message unsent in the meantime.
 */
const recordOutcomes = (
  prisma: PrismaClient,
  messageId: string,
  outcomes: readonly Outcome[],
  lastAttempt: boolean,
): Promise<{ orphans: string[]; retry: boolean }> => prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM comms_messages WHERE id = ${messageId}::uuid FOR UPDATE`
  const current = await tx.commsMessage.findUnique({
    where: { id: messageId }, select: { attachmentSummary: true, providerDeletedAt: true },
  })
  const stored = outcomes.flatMap((outcome) => 'attachmentId' in outcome ? [outcome.attachmentId] : [])
  if (!current || current.providerDeletedAt) return { orphans: stored, retry: false }
  const entries = parseEntries(current.attachmentSummary)
  const orphans: string[] = []
  let retry = false
  for (const outcome of outcomes) {
    const entry = entries[outcome.index]
    if (!entry || entry.fetch !== 'pending') {
      if ('attachmentId' in outcome) orphans.push(outcome.attachmentId)
      continue
    }
    if ('attachmentId' in outcome) {
      entries[outcome.index] = { kind: entry.kind, attachmentId: outcome.attachmentId }
    } else if (outcome.failure === 'permanent' || lastAttempt) {
      entries[outcome.index] = { ...entry, fetch: 'failed' }
    } else {
      retry = true
    }
  }
  await tx.commsMessage.update({
    where: { id: messageId },
    data: { attachmentSummary: entries as unknown as Prisma.InputJsonValue },
  })
  return { orphans, retry }
})

/** Free every file a message held: the customer took it back. */
const freeFiles = async (deps: CommsAttachmentSyncDeps, messageId: string, organizationId: string) => {
  const files = await deps.prisma.attachment.findMany({
    where: { commsMessageId: messageId, organizationId }, select: { id: true },
  })
  for (const file of files) await deps.fileService.delete(file.id, organizationId, attributionFor(organizationId))
}

export const syncCommsMessageAttachments = async (
  deps: CommsAttachmentSyncDeps,
  payload: CommsAttachmentSyncJobPayload,
  job: { attempt: number; maxAttempts: number },
): Promise<void> => {
  const message = await deps.prisma.commsMessage.findUnique({
    where: { id: payload.messageId },
    select: {
      id: true, providerMessageId: true, whatsAppMediaId: true, providerDeletedAt: true, attachmentSummary: true,
      conversation: { select: { organizationId: true } },
      stream: { select: { externalStreamId: true, endpoint: { select: {
        id: true, provider: true, organizationId: true, monitorUserId: true,
        externalAccountId: true, personalOwnerUserId: true, audience: true, address: true, status: true,
        teamId: true, metaPageConnectionId: true, mailboxConnectionId: true, gmailConnectionId: true,
      } } } },
    },
  })
  if (!message) return
  const organizationId = message.conversation.organizationId
  if (message.providerDeletedAt) {
    await freeFiles(deps, message.id, organizationId)
    return
  }
  const entries = parseEntries(message.attachmentSummary)
  const pending = entries.flatMap((entry, index) => entry.fetch === 'pending' ? [index] : [])
  if (pending.length === 0) return
  const source = commsFileSource({ ...deps.source, prisma: deps.prisma, maxBytes: MESSAGE_UPLOAD_MAX_BYTES },
    message, { sources: payload.sources, indexes: pending })
  const outcomes: Outcome[] = []
  for (const index of pending) {
    try {
      const fetched = await source(index)
      const mime = mimeOf(fetched.contentType)
      const { attachment } = await deps.fileService.store({
        attribution: attributionFor(organizationId),
        organizationId,
        uploaderId: null,
        filename: filenameOf(fetched, entries[index]!.kind, index, mime),
        mime,
        body: Readable.from(fetched.bytes),
        commsMessageId: message.id,
      })
      await enqueueAttachmentThumbnail(deps.prisma, attachment)
      outcomes.push({ index, attachmentId: attachment.id })
    } catch (error) {
      outcomes.push({ index, failure: failureOf(error) })
    }
  }
  const { orphans, retry } = await recordOutcomes(deps.prisma, message.id, outcomes, job.attempt >= job.maxAttempts)
  for (const id of orphans) await deps.fileService.delete(id, organizationId, attributionFor(organizationId))
  // The queue's own backoff retries what may still come; the stored ones are kept.
  if (retry) throw new Error('A Clients file could not be fetched yet')
}
