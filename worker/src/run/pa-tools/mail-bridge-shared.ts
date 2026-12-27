import {
  htmlToText,
  readMailboxMessageParts,
} from '@nessie/agent-mail'
import type { FetchLike as GoogleFetchLike } from '@nessie/comms-google'
import type { FetchLike as MicrosoftFetchLike } from '@nessie/comms-microsoft'
import { safeFetch, type FileService } from '@nessie/runtime'
import { reviewUrlForMailPresentation } from '@nessie/schemas'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailCalendarInvite,
  ConnectedMailSource,
} from '@nessie/schemas'
import {
  listConnectedMailAccounts,
  mailboxDialOptions,
  openMailboxEndpoints,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  signaturePersonName,
  type Actor,
  type ConnectedMailDeps,
  type ConnectedMailSendDeps,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { FETCHED_FILE_MAX_BYTES } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { recordPrivateMailRead } from './mail-presentation-access.js'
import { readFullImapMessage } from './mailbox-tools.js'
import { useMailbox } from './mailbox-tool-access.js'

export type MailBridgeDependencies = {
  fetch?: MicrosoftFetchLike | GoogleFetchLike
  files?: FileService
}

export const CONFIRM_SHARED_PROJECT_ERROR = 'CONFIRM_SHARED_PROJECT_REQUIRED'
export const CONFIRM_SHARED_FINANCE_ERROR = 'CONFIRM_SHARED_FINANCE_REQUIRED'

export const SourceSchema = z.enum(['gmail', 'mailbox', 'microsoft'])

export const ThreadLocatorFields = {
  source: SourceSchema,
  accountId: z.string().uuid().optional(),
  threadId: z.string().trim().min(1).max(500).optional(),
  uid: z.number().int().positive().optional(),
  folder: z.string().trim().min(1).max(200).optional(),
} as const

export const validateThreadLocator = (
  input: { source: ConnectedMailSource; threadId?: string; uid?: number },
  ctx: z.RefinementCtx,
): void => {
  if (!input.threadId && !(input.source === 'mailbox' && input.uid !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      message: input.source === 'mailbox'
        ? 'Provide threadId or uid for a connected mailbox message.'
        : 'Provide threadId from mail search or read.',
    })
  }
}

export type BridgeMessageAttachment = {
  index: number
  partId?: string
  filename: string
  contentType: string
  sizeBytes: number
}

export type BridgeMessageSummary = {
  id: string
  subject: string
  from: string | null
  date: string | null
  text: string
  uid?: number
  uidValidity?: number
  inReplyTo?: string | null
  calendarInvite?: ConnectedMailCalendarInvite
  attachments: BridgeMessageAttachment[]
}

export const serviceDepsFor = (
  context: BuiltinToolRuntimeContext,
  deps: MailBridgeDependencies = {},
): ConnectedMailSendDeps => ({
  encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
  fetchImpl: (deps.fetch ?? safeFetch) as unknown as ConnectedMailDeps['fetchImpl'],
  signaturePersonName: signaturePersonName(context.prisma, context.actorContext, context.personDisplays),
})

export const mailActorFor = (
  context: BuiltinToolRuntimeContext,
  member: { organizationId: string; teamId: string; userId: string },
): Actor => ({
  organizationId: member.organizationId,
  teamId: member.teamId,
  userId: member.userId,
  gmailAgentId: context.agentId,
})

export const resolveBridgeAccount = async (
  context: BuiltinToolRuntimeContext,
  actor: Actor,
  input: { source: ConnectedMailSource; accountId?: string },
): Promise<ConnectedMailAccountRecord> => {
  const accounts = await listConnectedMailAccounts(
    context.prisma,
    actor,
    input.accountId ? [{ id: input.accountId, source: input.source }] : undefined,
  )
  const matching = accounts.filter((account) => account.source === input.source)
  if (matching.length === 0) {
    throw new Error(
      `No authorized ${input.source} mail account was found for this agent. `
      + 'Connect and enable the account for this agent in Mail first.',
    )
  }
  if (matching.length > 1) {
    const labels = matching.map((account) => `${account.address} (${account.id})`).join(', ')
    throw new Error(`Multiple ${input.source} accounts are available: ${labels}. Pass accountId explicitly.`)
  }
  return matching[0]!
}

export const readBridgeMessages = async (
  context: BuiltinToolRuntimeContext,
  actor: Actor,
  account: ConnectedMailAccountRecord,
  locator: { threadId?: string; uid?: number; folder?: string },
  deps: MailBridgeDependencies,
): Promise<{ threadRef: string; messages: BridgeMessageSummary[] }> => {
  if (account.scope === 'personal') {
    recordPrivateMailRead(context, actor.userId)
  }
  const sDeps = serviceDepsFor(context, deps)
  if (locator.threadId) {
    const conversation = await readConnectedMailConversation(
      context.prisma,
      actor,
      {
        source: account.source,
        accountId: account.id,
        threadId: locator.threadId,
        ...(locator.folder ? { folder: locator.folder } : {}),
      },
      sDeps,
    )
    return {
      threadRef: conversation.id,
      messages: conversation.messages.map((message) => ({
        id: message.id,
        subject: message.subject,
        from: message.from,
        date: message.receivedAt,
        text: message.bodyFormat === 'html' ? htmlToText(message.body) : message.body,
        inReplyTo: message.inReplyTo,
        ...(message.calendarInvite ? { calendarInvite: message.calendarInvite } : {}),
        attachments: message.attachments.map((file, idx) => ({
          index: idx,
          ...(file.partId ? { partId: file.partId } : {}),
          filename: file.filename,
          contentType: file.contentType,
          sizeBytes: file.sizeBytes,
        })),
      })),
    }
  }

  const mailbox = await useMailbox(context, account.id)
  const endpoints = await openMailboxEndpoints(
    context.prisma,
    mailbox,
    context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
  )
  const imapMessage = await readFullImapMessage(endpoints, {
    uid: locator.uid!,
    ...(locator.folder ? { folder: locator.folder } : {}),
  })
  if (!imapMessage) {
    throw new Error('There is no message with that uid in that folder.')
  }
  return {
    threadRef: String(imapMessage.uid),
    messages: [{
      id: imapMessage.messageId || String(imapMessage.uid),
      subject: imapMessage.subject,
      from: imapMessage.from,
      date: imapMessage.date,
      text: imapMessage.text,
      uid: imapMessage.uid,
      uidValidity: imapMessage.uidValidity,
      inReplyTo: imapMessage.messageId || null,
      ...(imapMessage.calendarInvite ? { calendarInvite: imapMessage.calendarInvite } : {}),
      attachments: imapMessage.enrichedAttachments,
    }],
  }
}

export const readBridgeAttachmentBytes = async (
  context: BuiltinToolRuntimeContext,
  actor: Actor,
  account: ConnectedMailAccountRecord,
  input: {
    threadId?: string
    uid?: number
    uidValidity?: number
    messageId?: string
    attachmentIndex: number
    folder?: string
  },
  deps: MailBridgeDependencies,
): Promise<{ content: Buffer; filename: string; contentType: string }> => {
  if (input.threadId && input.messageId) {
    return readConnectedMailAttachment(
      context.prisma,
      actor,
      {
        source: account.source,
        accountId: account.id,
        threadId: input.threadId,
        messageId: input.messageId,
        attachmentIndex: input.attachmentIndex,
        ...(input.folder ? { folder: input.folder } : {}),
      },
      serviceDepsFor(context, deps),
    )
  }

  if (account.source === 'mailbox' && input.uid !== undefined) {
    const mailbox = await useMailbox(context, account.id)
    const endpoints = await openMailboxEndpoints(
      context.prisma,
      mailbox,
      context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
    )
    const parts = await readMailboxMessageParts(
      endpoints,
      {
        ...(input.folder ? { folder: input.folder } : {}),
        uid: input.uid,
        uidValidity: input.uidValidity ?? null,
        indexes: [input.attachmentIndex],
        maxBytes: FETCHED_FILE_MAX_BYTES,
      },
      mailboxDialOptions(),
    )
    const file = parts?.[0]
    if (file?.status === 'too_large') {
      throw new Error(`That attachment is larger than ${FETCHED_FILE_MAX_BYTES} bytes.`)
    }
    if (file?.status !== 'read') {
      throw new Error('That email attachment could not be found on the mailbox message.')
    }
    return {
      content: file.content,
      filename: file.filename || `attachment-${input.attachmentIndex + 1}`,
      contentType: file.contentType,
    }
  }

  throw new Error('Provide messageId inside the thread (or uid for a mailbox message).')
}

export const canonicalMailPath = (
  source: ConnectedMailSource,
  accountId: string,
  threadRef: string,
  folder?: string,
): string => reviewUrlForMailPresentation({ source, accountId, threadId: threadRef, mode: 'thread', folder })

export const normalizeMime = (value: string): string =>
  value.split(';')[0]!.trim().toLowerCase()
