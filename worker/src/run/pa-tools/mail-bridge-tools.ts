import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import {
  mailboxDialOptions,
  parseCalendarInvite,
  readMailboxMessageParts,
} from '@nessie/agent-mail'
import { listEvents, respondToEvent, type FetchLike as GoogleFetchLike } from '@nessie/comms-google'
import {
  listMicrosoftEvents,
  respondToMicrosoftEvent,
  type FetchLike as MicrosoftFetchLike,
} from '@nessie/comms-microsoft'
import { attributionFromActorContext, safeFetch, type FileService } from '@nessie/runtime'
import {
  type ConnectedMailAccountRecord,
  type ConnectedMailCalendarInvite,
  type ConnectedMailSource,
} from '@nessie/schemas'
import { FINANCE_RECEIPT_MAX_BYTES, FinanceReceiptMimeSchema } from '@nessie/schemas/finance-cash'
import {
  checkPolicy,
  createProjectTask,
  createProjectTaskAssignmentAttention,
  linkTaskAttachments,
  listConnectedMailAccounts,
  openMailboxEndpoints,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  sendConnectedMailboxMail,
  type Actor,
  type ConnectedMailDeps,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { FETCHED_FILE_MAX_BYTES, fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { calendarCredentialFor } from './calendar-credential.js'
import { recordPrivateMailRead } from './mail-presentation-access.js'
import { readFullImapMessage } from './mailbox-tools.js'
import { useMailbox } from './mailbox-tool-access.js'
import { ticketEventAuthorFor } from './ticket-comments.js'
import { assertProjectWriteDestination, projectFor, result } from './ticket-context.js'
import { ticketLineFor } from './ticket-display.js'
import { parentReadableFor } from './ticket-hierarchy-lines.js'
import { throwTaskCreateRefusal } from './ticket-refusals.js'

export type MailBridgeDependencies = {
  fetch?: MicrosoftFetchLike | GoogleFetchLike
  files?: FileService
}

export const CONFIRM_SHARED_PROJECT_ERROR = 'CONFIRM_SHARED_PROJECT_REQUIRED'
export const CONFIRM_SHARED_FINANCE_ERROR = 'CONFIRM_SHARED_FINANCE_REQUIRED'

const SourceSchema = z.enum(['gmail', 'mailbox', 'microsoft'])

const ThreadLocatorFields = {
  source: SourceSchema,
  accountId: z.string().uuid().optional(),
  threadId: z.string().trim().min(1).max(500).optional(),
  uid: z.number().int().positive().optional(),
  folder: z.string().trim().min(1).max(200).optional(),
} as const

const validateThreadLocator = (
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

const CreateTicketInputSchema = z.object({
  ...ThreadLocatorFields,
  projectId: z.string().uuid(),
  title: z.string().trim().min(1).max(240).optional(),
  description: z.string().trim().min(1).max(40_000).optional(),
  includeAttachments: z.boolean().optional(),
  confirmSharedProject: z.boolean().optional(),
}).strict().superRefine(validateThreadLocator)

const SendToFinanceInputSchema = z.object({
  ...ThreadLocatorFields,
  messageId: z.string().trim().min(1).max(500).optional(),
  attachmentIndex: z.number().int().min(0).max(99),
  note: z.string().trim().min(1).max(1_000).optional(),
  confirmSharedFinance: z.boolean().optional(),
}).strict().superRefine((input, ctx) => {
  validateThreadLocator(input, ctx)
  if (input.threadId && !input.messageId && !(input.source === 'mailbox' && input.uid !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      message: 'Provide messageId inside the thread (or uid for a mailbox message) alongside attachmentIndex.',
    })
  }
})

const CalendarRsvpInputSchema = z.object({
  ...ThreadLocatorFields,
  messageId: z.string().trim().min(1).max(500).optional(),
  inviteUid: z.string().trim().min(1).max(500).optional(),
  response: z.enum(['accept', 'tentative', 'decline']),
}).strict().superRefine(validateThreadLocator)

type BridgeMessageAttachment = {
  index: number
  partId?: string
  filename: string
  contentType: string
  sizeBytes: number
}

type BridgeMessageSummary = {
  id: string
  subject: string
  from: string
  date: string
  text: string
  uid?: number
  uidValidity?: number
  inReplyTo?: string | null
  calendarInvite?: ConnectedMailCalendarInvite
  attachments: BridgeMessageAttachment[]
}

const serviceDepsFor = (
  context: BuiltinToolRuntimeContext,
  deps: MailBridgeDependencies = {},
): ConnectedMailDeps => ({
  encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
  fetchImpl: (deps.fetch ?? safeFetch) as unknown as ConnectedMailDeps['fetchImpl'],
})

const mailActorFor = (
  context: BuiltinToolRuntimeContext,
  member: { organizationId: string; teamId: string; userId: string },
): Actor => ({
  organizationId: member.organizationId,
  teamId: member.teamId,
  userId: member.userId,
  gmailAgentId: context.agentId,
})

const resolveBridgeAccount = async (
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

const readBridgeMessages = async (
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
        date: message.date,
        text: message.text,
        inReplyTo: message.inReplyTo,
        ...(message.calendarInvite ? { calendarInvite: message.calendarInvite } : {}),
        attachments: message.attachments.map((file, idx) => ({
          index: typeof file.index === 'number' ? file.index : idx,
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

const readBridgeAttachmentBytes = async (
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
    if (!file) {
      throw new Error('That email attachment could not be found on the mailbox message.')
    }
    return {
      content: file.bytes,
      filename: file.filename,
      contentType: file.contentType,
    }
  }

  throw new Error('Provide messageId inside the thread (or uid for a mailbox message).')
}

const canonicalMailPath = (
  source: ConnectedMailSource,
  accountId: string,
  threadRef: string,
  folder?: string,
): string => {
  const base = `/channels/inbox/mail/${source}/${encodeURIComponent(accountId)}/${encodeURIComponent(threadRef)}`
  return folder ? `${base}?folder=${encodeURIComponent(folder)}` : base
}

const RECEIPT_MAGIC_PREFIX: Record<'application/pdf' | 'image/png' | 'image/jpeg', Buffer> = {
  'application/pdf': Buffer.from('255044462d', 'hex'),
  'image/png': Buffer.from('89504e470d0a1a0a', 'hex'),
  'image/jpeg': Buffer.from('ffd8ff', 'hex'),
}

const normalizeMime = (value: string): string =>
  value.split(';')[0]!.trim().toLowerCase()

const toMicrosoftRsvpResponse = (response: 'accept' | 'tentative' | 'decline') =>
  response === 'accept' ? 'accepted' : response === 'decline' ? 'declined' : 'tentative'

const IMIP_PARTSTAT: Record<'accept' | 'tentative' | 'decline', string> = {
  accept: 'ACCEPTED',
  tentative: 'TENTATIVE',
  decline: 'DECLINED',
}

const formatIcsTimestamp = (date: Date): string =>
  date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

const extractEmailAddress = (raw: string | undefined): string | null => {
  if (!raw) return null
  const bracketed = raw.match(/<([^>\s]+@[^>\s]+)>/)
  if (bracketed?.[1]) return bracketed[1].trim()
  const bare = raw.match(/([^\s<>"']+@[^\s<>"']+)/)
  return bare?.[1]?.trim() ?? null
}

/** Create a team project ticket from an entitled email thread across Gmail, M365, or SMTP/IMAP. */
export const runMailCreateTicketTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: MailBridgeDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = CreateTicketInputSchema.parse(input)
  const member = await resolveActingMember(context)
  const actor = mailActorFor(context, member)
  const account = await resolveBridgeAccount(context, actor, args)

  await projectFor(context, member, args.projectId)
  const isPersonalMail = account.scope === 'personal'
  if (isPersonalMail) {
    recordPrivateMailRead(context, member.userId)
  }
  if (isPersonalMail && !args.confirmSharedProject) {
    throw new Error(
      `${CONFIRM_SHARED_PROJECT_ERROR}: Creating a project ticket copies information from a personal `
      + 'email account into a shared project. Ask the person to confirm, then call mail_create_ticket '
      + 'again with confirmSharedProject: true.',
    )
  }
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId,
    projectId: args.projectId,
    taskUserIds: [],
  })

  const { threadRef, messages } = await readBridgeMessages(context, actor, account, args, deps)
  const latest = messages.at(-1)
  if (!latest) {
    throw new Error('The email thread has no readable messages.')
  }

  const doorwayPath = canonicalMailPath(account.source, account.id, threadRef, args.folder)
  const title = (args.title?.trim() || latest.subject?.trim() || 'Email follow-up').slice(0, 240)
  const bodySnippet = latest.text.trim().slice(0, 12_000)
  const detailParts = [
    args.description?.trim() || bodySnippet || null,
    `Source email (${latest.from} · ${latest.date}): [Open thread in Mail](${doorwayPath})`,
  ].filter((part): part is string => Boolean(part))
  const detail = detailParts.join('\n\n')

  const created = await createProjectTask(context.prisma, {
    rosterDeps: { assuranceResolver: context.uoaAssuranceResolver },
    projectId: args.projectId,
    title,
    detail,
    actorContext: member.actorContext,
    organizationId: member.organizationId,
    teamId: member.teamId,
    createdByUserId: member.userId,
    parentReadable: parentReadableFor(context, member),
    assignmentAttention: createProjectTaskAssignmentAttention,
    ...ticketEventAuthorFor(context),
    ...(context.modelClient
      ? {
          embedding: {
            model: context.modelClient.embeddingModel,
            ...(member.actorContext.actionContext.uoaIdentity
              ? { origin: { userId: member.userId, uoaIdentity: member.actorContext.actionContext.uoaIdentity } }
              : {}),
          },
        }
      : {}),
  })
  if ('error' in created) return throwTaskCreateRefusal(created)

  let linkedAttachmentCount = 0
  if (args.includeAttachments && latest.attachments.length > 0) {
    const fileService = deps.files ?? fileServiceFor(context.prisma)
    const attribution = attributionFromActorContext(context.actorContext)
    const attachmentIds: string[] = []
    let totalBytes = 0
    for (const attachmentMeta of latest.attachments) {
      if (attachmentIds.length >= 10) break
      const loaded = await readBridgeAttachmentBytes(context, actor, account, {
        threadId: args.threadId,
        uid: latest.uid ?? args.uid,
        uidValidity: latest.uidValidity,
        messageId: latest.id,
        attachmentIndex: attachmentMeta.index,
        folder: args.folder,
      }, deps)
      totalBytes += loaded.content.byteLength
      if (totalBytes > FETCHED_FILE_MAX_BYTES) {
        throw new Error(
          `Attachments copied from email into a ticket cannot exceed ${FETCHED_FILE_MAX_BYTES} bytes (25 MiB) in total.`,
        )
      }
      const stored = await fileService.store({
        attribution,
        body: Readable.from([loaded.content]),
        filename: loaded.filename || attachmentMeta.filename,
        mime: loaded.contentType || attachmentMeta.contentType || 'application/octet-stream',
        organizationId: member.organizationId,
        uploaderId: member.userId,
      })
      attachmentIds.push(stored.attachment.id)
    }
    if (attachmentIds.length > 0) {
      const linked = await linkTaskAttachments(
        context.prisma,
        {
          organizationId: member.organizationId,
          teamId: member.teamId,
          userId: member.userId,
          isOrganizationAdmin: member.isOrganizationAdmin,
          ...ticketEventAuthorFor(context),
        },
        { taskId: created.id, attachmentIds },
      )
      if ('attachments' in linked) {
        linkedAttachmentCount = linked.attachments.length
      }
    }
  }

  return result(
    'mail_create_ticket',
    `source=${account.source} projectId=${args.projectId} title="${title}"`,
    `Created ticket (${linkedAttachmentCount} attachment${linkedAttachmentCount === 1 ? '' : 's'} linked)\n`
    + `${await ticketLineFor(context, member, created)}\nSource: [Open thread in Mail](${doorwayPath})`,
  )
}

/** Submit a PDF, JPEG, or PNG attachment (<=5 MiB) from an entitled email into Finance cash receipts. */
export const runMailSendToFinanceTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: MailBridgeDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = SendToFinanceInputSchema.parse(input)
  const member = await resolveActingMember(context)

  const humanPolicy = await checkPolicy(context.prisma, member.actorContext, 'finance_cash', 'create')
  if (!humanPolicy.allowed) {
    throw new Error('Your role in this team does not permit creating Finance cash receipts.')
  }
  if (context.actorContext.actor.actorType === 'agent') {
    const agentPolicy = await checkPolicy(context.prisma, context.actorContext, 'finance_cash', 'create')
    if (!agentPolicy.allowed) {
      throw new Error('This agent is not permitted to submit Finance cash receipts in this team.')
    }
  }

  const actor = mailActorFor(context, member)
  const account = await resolveBridgeAccount(context, actor, args)
  const isPersonalMail = account.scope === 'personal'
  if (isPersonalMail) {
    recordPrivateMailRead(context, member.userId)
  }
  if (isPersonalMail && !args.confirmSharedFinance) {
    throw new Error(
      `${CONFIRM_SHARED_FINANCE_ERROR}: Submitting a receipt to Finance copies an email attachment `
      + 'from a personal mailbox into shared team Finance records. Ask the person to confirm, then '
      + 'call mail_send_to_finance again with confirmSharedFinance: true.',
    )
  }

  const loaded = await readBridgeAttachmentBytes(context, actor, account, {
    threadId: args.threadId,
    uid: args.uid,
    messageId: args.messageId ?? (args.uid !== undefined ? String(args.uid) : undefined),
    attachmentIndex: args.attachmentIndex,
    folder: args.folder,
  }, deps)

  if (loaded.content.byteLength === 0 || loaded.content.byteLength > FINANCE_RECEIPT_MAX_BYTES) {
    throw new Error(
      `Finance receipt files must be non-empty and at most ${FINANCE_RECEIPT_MAX_BYTES} bytes (5 MiB). `
      + `This attachment is ${loaded.content.byteLength} bytes.`,
    )
  }

  const mimeParsed = FinanceReceiptMimeSchema.safeParse(normalizeMime(loaded.contentType))
  if (!mimeParsed.success) {
    throw new Error(
      `Unsupported Finance receipt file type "${loaded.contentType}". Only PDF, JPEG, and PNG receipts are supported.`,
    )
  }
  const magic = RECEIPT_MAGIC_PREFIX[mimeParsed.data]
  if (!loaded.content.subarray(0, magic.length).equals(magic)) {
    throw new Error(`Attachment contents do not match the declared ${mimeParsed.data} file type.`)
  }

  const originalSha256 = createHash('sha256').update(loaded.content).digest('hex')
  const book = await context.prisma.financeCashBook.upsert({
    where: {
      organizationId_teamId: {
        organizationId: member.organizationId,
        teamId: member.teamId,
      },
    },
    create: {
      organizationId: member.organizationId,
      teamId: member.teamId,
    },
    update: {},
    select: { id: true, currency: true },
  })

  const duplicate = await context.prisma.financeCashReceipt.findFirst({
    where: {
      bookId: book.id,
      originalSha256,
      voidedAt: null,
    },
    select: { id: true, label: true },
  })
  if (duplicate) {
    throw new Error(
      `This attachment matches existing Finance receipt "${duplicate.label}" (/finance/cash/receipts/${duplicate.id}).`,
    )
  }

  const fileService = deps.files ?? fileServiceFor(context.prisma)
  const safeFilename = (loaded.filename || 'receipt').replace(/[\\/\u0000-\u001f\u007f]/g, '_').slice(0, 240)
  const stored = await fileService.store({
    attribution: attributionFromActorContext(context.actorContext),
    body: Readable.from([loaded.content]),
    filename: safeFilename,
    mime: mimeParsed.data,
    organizationId: member.organizationId,
    uploaderId: member.userId,
  })

  const now = new Date()
  const issuedOn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const receipt = await context.prisma.financeCashReceipt.create({
    data: {
      bookId: book.id,
      label: (args.note?.trim() || safeFilename).slice(0, 240),
      issuedOn,
      currency: book.currency ?? 'USD',
      amount: '0.00',
      filename: safeFilename,
      mime: mimeParsed.data,
      originalSha256,
      storedSha256: stored.contentDigest ?? originalSha256,
      originalAttachmentId: stored.attachment.id,
      changes: {
        create: {
          kind: 'saved',
          revision: 1,
          actorId: member.userId,
        },
      },
    },
    select: { id: true, label: true },
  })

  const receiptPath = `/finance/cash/receipts/${encodeURIComponent(receipt.id)}`
  return {
    inputSummary: `source=${account.source} attachmentIndex=${args.attachmentIndex}`,
    outputPreview: JSON.stringify({
      receiptId: receipt.id,
      label: receipt.label,
      filename: safeFilename,
      mime: mimeParsed.data,
      sizeBytes: loaded.content.byteLength,
      path: receiptPath,
    }),
    toolName: 'mail_send_to_finance',
  }
}

/** Respond accept/tentative/decline to an .ics calendar invite inside an email, with conflict preview. */
export const runMailCalendarRsvpTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: MailBridgeDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = CalendarRsvpInputSchema.parse(input)
  const member = await resolveActingMember(context)
  const actor = mailActorFor(context, member)
  const account = await resolveBridgeAccount(context, actor, args)

  const { threadRef, messages } = await readBridgeMessages(context, actor, account, args, deps)
  const targetMessage = args.messageId
    ? messages.find((message) => message.id === args.messageId)
    : [...messages].reverse().find((message) => Boolean(message.calendarInvite))
  const invite = targetMessage?.calendarInvite
    ?? (args.inviteUid
      ? messages.find((message) => message.calendarInvite?.uid === args.inviteUid)?.calendarInvite
      : undefined)

  if (!invite) {
    throw new Error('No calendar invitation (.ics) was found on that email message.')
  }
  if (args.inviteUid && invite.uid !== args.inviteUid) {
    throw new Error(`Calendar invitation uid ${args.inviteUid} was not found on the message.`)
  }

  const startMs = Date.parse(invite.startsAt)
  const endMs = invite.endsAt ? Date.parse(invite.endsAt) : startMs + 60 * 60 * 1000
  const windowMin = new Date(startMs).toISOString()
  const windowMax = new Date(Number.isFinite(endMs) ? endMs : startMs + 60 * 60 * 1000).toISOString()

  let conflicts: Array<{ id: string; title: string; start: string; end: string }> = []
  let dispatchedVia: 'microsoft' | 'google' | 'imip' | null = null
  const fetchImpl = (deps.fetch ?? safeFetch) as unknown as MicrosoftFetchLike & GoogleFetchLike

  if (account.source === 'microsoft' || account.source === 'gmail') {
    let writeCredential: Awaited<ReturnType<typeof calendarCredentialFor>> | null = null
    try {
      writeCredential = await calendarCredentialFor(context, 'calendar.write', member.userId)
    } catch {
      writeCredential = null
    }

    if (writeCredential) {
      const token = writeCredential.credential.accessToken
      if (writeCredential.provider === 'microsoft') {
        const nearby = await listMicrosoftEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
        conflicts = nearby
          .filter((event) => !event.free && event.status !== 'cancelled' && event.uid !== invite.uid)
          .map((event) => ({ id: event.id, title: event.title, start: event.start, end: event.end }))
        const targetEvent = nearby.find((event) => event.uid === invite.uid)
        if (targetEvent) {
          await respondToMicrosoftEvent(fetchImpl, token, {
            eventId: targetEvent.id,
            response: toMicrosoftRsvpResponse(args.response),
          })
          dispatchedVia = 'microsoft'
        }
      } else {
        const nearby = await listEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
        conflicts = nearby
          .filter((event) => !event.free && event.status !== 'cancelled' && event.uid !== invite.uid)
          .map((event) => ({ id: event.id, title: event.title, start: event.start, end: event.end }))
        const targetEvent = nearby.find((event) => event.uid === invite.uid)
        if (targetEvent) {
          await respondToEvent(fetchImpl, token, {
            eventId: targetEvent.id,
            response: toMicrosoftRsvpResponse(args.response),
            selfEmail: writeCredential.externalUserId,
          })
          dispatchedVia = 'google'
        }
      }
    }
  } else {
    try {
      const readCredential = await calendarCredentialFor(context, 'calendar.read', member.userId)
      const token = readCredential.credential.accessToken
      const nearby = readCredential.provider === 'microsoft'
        ? await listMicrosoftEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
        : await listEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
      conflicts = nearby
        .filter((event) => !event.free && event.status !== 'cancelled' && event.uid !== invite.uid)
        .map((event) => ({ id: event.id, title: event.title, start: event.start, end: event.end }))
    } catch {
      // Conflict check is optional when only a standalone SMTP/IMAP mailbox is connected.
    }
  }

  if (!dispatchedVia && account.source === 'mailbox') {
    const organizerEmail = extractEmailAddress(invite.organizer) ?? extractEmailAddress(targetMessage?.from)
    if (!organizerEmail) {
      throw new Error('This invitation has no organizer email address to send an iMIP RSVP reply to.')
    }
    const icsReply = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//UnlikeOtherAI//Nessie//EN',
      'METHOD:REPLY',
      'BEGIN:VEVENT',
      `UID:${invite.uid}`,
      `DTSTAMP:${formatIcsTimestamp(new Date())}`,
      `ATTENDEE;PARTSTAT=${IMIP_PARTSTAT[args.response]}:mailto:${account.address}`,
      `SUMMARY:${invite.summary.replace(/[\r\n]/g, ' ')}`,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
    const parsedCheck = parseCalendarInvite(icsReply, account.address)
    if (!parsedCheck) {
      throw new Error('Failed to build a valid iMIP calendar reply.')
    }
    await sendConnectedMailboxMail(
      context.prisma,
      actor,
      account.id,
      {
        idempotencyKey: randomUUID(),
        to: [organizerEmail],
        subject: `${args.response === 'accept' ? 'Accepted' : args.response === 'decline' ? 'Declined' : 'Tentative'}: ${invite.summary}`,
        body: `RSVP: ${IMIP_PARTSTAT[args.response]} for ${invite.summary}`,
        ...(args.folder ? { folder: args.folder } : {}),
        ...(targetMessage?.inReplyTo ? { inReplyTo: targetMessage.inReplyTo } : {}),
      },
      serviceDepsFor(context, deps),
      undefined,
      [{
        filename: 'invite.ics',
        contentType: 'text/calendar; charset=utf-8; method=REPLY',
        content: Buffer.from(icsReply, 'utf8'),
      }],
    )
    dispatchedVia = 'imip'
  }

  if (!dispatchedVia) {
    throw new Error(
      `Could not match event UID ${invite.uid} on the connected calendar. Open the thread in Mail to respond.`,
    )
  }

  return {
    inputSummary: `source=${account.source} response=${args.response} uid=${invite.uid}`,
    outputPreview: JSON.stringify({
      source: account.source,
      accountId: account.id,
      threadRef,
      inviteUid: invite.uid,
      summary: invite.summary,
      startsAt: invite.startsAt,
      endsAt: invite.endsAt,
      response: args.response,
      dispatchedVia,
      conflicts,
    }),
    toolName: 'mail_calendar_rsvp',
  }
}
