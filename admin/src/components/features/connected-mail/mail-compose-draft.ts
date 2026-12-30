import {
  ConnectedMailComposeInputSchema,
  ConnectedMailForwardedAttachmentSchema,
  ConnectedMailSourceSchema,
  mailReplyRecipients,
  MailUndeliverableDomainSchema,
  type ConnectedMailForwardedAttachment,
  type ConnectedMailMessage,
  type ConnectedMailSource,
  type MailReplyMode,
  type MailComposeCardRecord,
} from '@nessie/schemas'
import type { MailAddress } from '../../../facades/mail/hooks'
import type { StagedAttachment } from '../channels/useComposerAttachments'

export type AttachedDocumentRef = {
  id: string
  spaceId: string
  title: string
}

export type ForwardedMailAttachmentDraft = ConnectedMailForwardedAttachment & {
  filename: string
  sizeBytes: number
}

export const providerDraftFiles = (
  files: { filename: string; sizeBytes: number; fingerprint?: string }[],
): StagedAttachment[] =>
  files.flatMap((file) => file.fingerprint ? [{ clientId: `gmail:${file.fingerprint}`, filename: file.filename,
    sizeBytes: file.sizeBytes, emailFileFingerprint: file.fingerprint, pct: 100, status: 'done' as const }] : [])

export type MailComposeDraft = {
  attachedDocuments?: AttachedDocumentRef[]
  attachments?: StagedAttachment[]
  bcc: string
  body: string
  cc: string
  forwardedAttachments?: ForwardedMailAttachmentDraft[]
  /** Durable action identity for a provider draft created by this composer. */
  gmailDraftId?: string
  /** After Undo, the provider owns both the text and the attachments. */
  gmailUndoDraftId?: string
  /** Universal held-send state across Gmail, Microsoft 365, and SMTP/IMAP. */
  heldSend?: { actionId: string; draftId?: string; sendAfter: string; source: ConnectedMailSource }
  /** Persisted before a create/send so a reload can replay the same action. */
  requestId?: string
  /** Content-free SMTP action identity for an unconfirmed-delivery recovery. */
  mailboxSendActionId?: string
  /** A browser transport failure after dispatch began; only acknowledgement clears it. */
  mailboxSendNeedsCheck?: boolean
  /** Gmail's held-send identity survives reloads until Undo or dispatch. */
  gmailHeldSend?: { draftId: string; sendAfter: string }
  /** This email's company-signature choice; absent means the mailbox's setting. */
  includeSignature?: boolean
  subject: string
  to: string
}

export const emptyDraft: MailComposeDraft = { bcc: '', body: '', cc: '', subject: '', to: '' }
export const initialMailReplyDraft = (
  message: ConnectedMailMessage, ownAddress: string, mode: MailReplyMode,
): MailComposeDraft => {
  const planned = mailReplyRecipients(message, ownAddress, mode)
  return { ...emptyDraft, to: planned.to.join(', '), cc: planned.cc.join(', '),
    subject: /^Re:/iu.test(message.subject) ? message.subject : `Re: ${message.subject}` }
}
export const initialMailForwardDraft = (
  message: ConnectedMailMessage,
  address: MailAddress,
): MailComposeDraft => {
  const quoteText = message.bodyFormat === 'text'
    ? message.body
    : message.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  const quoted = [
    '',
    '---------- Forwarded message ---------',
    `From: ${message.from ?? ''}`,
    `Date: ${message.receivedAt ?? ''}`,
    `Subject: ${message.subject}`,
    `To: ${message.to.join(', ')}`,
    '',
    quoteText,
  ].join('\n')
  return {
    ...emptyDraft,
    body: quoted,
    forwardedAttachments: message.attachments.map((file, attachmentIndex) => ({
      accountId: address.accountId,
      attachmentIndex,
      filename: file.filename,
      ...(address.folder ? { folder: address.folder } : {}),
      messageId: message.id,
      sizeBytes: file.sizeBytes,
      source: address.source,
      threadId: message.threadId,
    })),
    subject: /^Fwd:/iu.test(message.subject) ? message.subject : `Fwd: ${message.subject}`,
  }
}
const sameMessageId = (left: string, right: string): boolean =>
  left.replace(/[<>\s]/gu, '').toLowerCase() === right.replace(/[<>\s]/gu, '').toLowerCase()

export const mailComposeReplyHeaders = (
  message?: ConnectedMailMessage, frozen?: Pick<MailComposeCardRecord, 'inReplyTo' | 'threadId'>,
): { inReplyTo?: string; providerThreadId?: string; references?: string[] } => {
  const inReplyTo = frozen?.inReplyTo ?? message?.messageId ?? undefined
  // The whole chain, spelled as its senders spelled it: other mail systems compare these exactly.
  const chain = message?.replyReferences ?? []
  return {
    inReplyTo,
    providerThreadId: frozen?.threadId ?? message?.threadId,
    // Only the answered message's own: a card's frozen original may not be the message on screen.
    ...(inReplyTo && chain.some((id) => sameMessageId(id, inReplyTo)) ? { references: chain } : {}),
  }
}
export const recipients = (value: string): string[] => value.split(',').map((part) => part.trim()).filter(Boolean)

/** Build the raw compose/draft payload shared by autosave and send. */
export const buildMailComposePayload = ({
  attachmentIds,
  draft,
  replyHeaders,
  source,
  staged,
}: {
  attachmentIds: string[]
  draft: MailComposeDraft
  replyHeaders: ReturnType<typeof mailComposeReplyHeaders>
  source: ConnectedMailSource
  staged: ReadonlyArray<{ emailFileFingerprint?: string }>
}) => {
  const documentIds = draft.attachedDocuments?.map((doc) => doc.id) ?? []
  const forwarded = draft.forwardedAttachments?.map((item) => ({
    accountId: item.accountId,
    attachmentIndex: item.attachmentIndex,
    ...(item.folder ? { folder: item.folder } : {}),
    messageId: item.messageId,
    source: item.source,
    threadId: item.threadId,
  })) ?? []
  return {
    attachmentIds,
    ...(source === 'gmail' ? {
      retainedAttachmentFingerprints: staged
        .flatMap((file) => (file.emailFileFingerprint ? [file.emailFileFingerprint] : [])),
    } : {}),
    bcc: recipients(draft.bcc),
    body: draft.body,
    cc: recipients(draft.cc),
    ...(documentIds.length > 0 ? { documentIds } : {}),
    format: 'rich' as const,
    ...(forwarded.length > 0 ? { forwardedAttachments: forwarded } : {}),
    ...(typeof draft.includeSignature === 'boolean' ? { includeSignature: draft.includeSignature } : {}),
    ...replyHeaders,
    subject: draft.subject,
    to: recipients(draft.to),
  }
}
export type RecipientField = 'to' | 'cc' | 'bcc'
export type RecipientErrors = Partial<Record<RecipientField, string>>

const recipientFields: RecipientField[] = ['to', 'cc', 'bcc']
const isUuid = (value: unknown): value is string =>
  typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)

/** Client parsing deliberately reuses the API's envelope-address schema. */
export const validateMailComposeRecipients = (draft: MailComposeDraft): RecipientErrors => {
  const parsed = ConnectedMailComposeInputSchema.safeParse({
    bcc: recipients(draft.bcc), body: 'validation placeholder', cc: recipients(draft.cc),
    subject: '', to: recipients(draft.to),
  })
  if (parsed.success) return {}
  return parsed.error.issues.reduce<RecipientErrors>((errors, issue) => {
    const field = issue.path[0]
    if (typeof field === 'string' && recipientFields.includes(field as RecipientField) && !errors[field as RecipientField]) {
      errors[field as RecipientField] = issue.message
    }
    return errors
  }, {})
}

/** The fields that hold an address at a domain the server refused, each with the sentence that names it. */
export const undeliverableRecipientErrors = (
  draft: MailComposeDraft, details: unknown, message: (domains: string) => string,
): RecipientErrors => {
  const parsed = MailUndeliverableDomainSchema.array()
    .safeParse((details as { domains?: unknown } | null | undefined)?.domains)
  if (!parsed.success) return {}
  return Object.fromEntries(recipientFields.flatMap((field) => {
    const addresses = recipients(draft[field]).map((address) => address.toLowerCase())
    const refused = parsed.data.map(({ domain }) => domain)
      .filter((domain) => addresses.some((address) => address.endsWith(`@${domain}`)))
    return refused.length > 0 ? [[field, message(refused.join(', '))]] : []
  }))
}

const isValidDate = (value: string): boolean => Number.isFinite(Date.parse(value))
export const isFutureDate = (value: string): boolean => isValidDate(value) && Date.parse(value) > Date.now()

/** Whether the composer holds unsaved user edits that navigating away would drop. */
export const hasUnsavedMailComposeDraft = ({
  autosaveStatus,
  current,
  existingProviderDraft,
  hasActiveHold,
  hasEditedProviderDraft,
  initial,
  sentConfirmed,
  stagedFileCount,
}: {
  autosaveStatus: 'idle' | 'saving' | 'saved'
  current: MailComposeDraft
  existingProviderDraft: boolean
  hasActiveHold: boolean
  hasEditedProviderDraft: boolean
  initial: MailComposeDraft
  sentConfirmed: boolean
  stagedFileCount: number
}): boolean => {
  if (sentConfirmed || hasActiveHold) return false
  if (autosaveStatus === 'saved') return false
  if (existingProviderDraft && !hasEditedProviderDraft) return false
  const hasFieldChanges =
    current.to.trim() !== initial.to.trim()
    || current.cc.trim() !== initial.cc.trim()
    || current.bcc.trim() !== initial.bcc.trim()
    || current.subject.trim() !== initial.subject.trim()
    || current.body.trim() !== initial.body.trim()
  const hasAttachmentChanges =
    stagedFileCount > 0
    || (current.attachedDocuments?.length ?? 0) > (initial.attachedDocuments?.length ?? 0)
  return hasFieldChanges || hasAttachmentChanges
}
/** Only editable outbound fields are serializable. Reply history deliberately
 * stays in the live conversation beside this Flow, never in localStorage. */
export const reviveMailComposeDraft = (stored: unknown): MailComposeDraft | null => {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null
  const record = stored as Record<string, unknown>
  const hasFields = ['bcc', 'body', 'cc', 'subject', 'to'].every((key) => typeof record[key] === 'string')
  if (isUuid(record.gmailUndoDraftId) && isUuid(record.requestId)) {
    return { ...emptyDraft, gmailUndoDraftId: record.gmailUndoDraftId, requestId: record.requestId }
  }
  const held = record.gmailHeldSend
  const gmailHeldSend = held && typeof held === 'object' && !Array.isArray(held)
    && isUuid((held as { draftId?: unknown }).draftId)
    && typeof (held as { sendAfter?: unknown }).sendAfter === 'string'
    && isValidDate((held as { sendAfter: string }).sendAfter)
    ? { draftId: (held as { draftId: string }).draftId, sendAfter: (held as { sendAfter: string }).sendAfter }
    : undefined
  const heldAny = record.heldSend
  const heldSend = heldAny && typeof heldAny === 'object' && !Array.isArray(heldAny)
    && isUuid((heldAny as { actionId?: unknown }).actionId)
    && typeof (heldAny as { sendAfter?: unknown }).sendAfter === 'string'
    && isValidDate((heldAny as { sendAfter: string }).sendAfter)
    && ConnectedMailSourceSchema.safeParse((heldAny as { source?: unknown }).source).success
    ? {
        actionId: (heldAny as { actionId: string }).actionId,
        ...(isUuid((heldAny as { draftId?: unknown }).draftId)
          ? { draftId: (heldAny as { draftId: string }).draftId }
          : {}),
        sendAfter: (heldAny as { sendAfter: string }).sendAfter,
        source: (heldAny as { source: ConnectedMailSource }).source,
      }
    : undefined
  return hasFields
    ? {
      ...(Array.isArray(record.attachedDocuments) ? {
        attachedDocuments: record.attachedDocuments.flatMap((entry): AttachedDocumentRef[] => {
          if (!entry || typeof entry !== 'object') return []
          const doc = entry as Partial<AttachedDocumentRef>
          if (!isUuid(doc.id) || typeof doc.spaceId !== 'string' || typeof doc.title !== 'string') return []
          return [{ id: doc.id, spaceId: doc.spaceId, title: doc.title }]
        }),
      } : {}),
      ...(Array.isArray(record.attachments) ? { attachments: record.attachments.flatMap((entry): StagedAttachment[] => {
        if (!entry || typeof entry !== 'object') return []
        const file = entry as Partial<StagedAttachment>
        if (!isUuid(file.attachmentId) || typeof file.clientId !== 'string' || typeof file.filename !== 'string'
          || typeof file.sizeBytes !== 'number') return []
        return [{ attachmentId: file.attachmentId, clientId: file.clientId, filename: file.filename,
          sizeBytes: file.sizeBytes, pct: 100, status: 'done' }]
      }) } : {}),
      bcc: String(record.bcc), body: String(record.body), cc: String(record.cc),
      ...(Array.isArray(record.forwardedAttachments) ? {
        forwardedAttachments: record.forwardedAttachments.flatMap((entry): ForwardedMailAttachmentDraft[] => {
          if (!entry || typeof entry !== 'object') return []
          const item = entry as Partial<ForwardedMailAttachmentDraft>
          const parsedBase = ConnectedMailForwardedAttachmentSchema.safeParse({
            accountId: item.accountId,
            attachmentIndex: item.attachmentIndex,
            ...(item.folder ? { folder: item.folder } : {}),
            messageId: item.messageId,
            source: item.source,
            threadId: item.threadId,
          })
          if (!parsedBase.success || typeof item.filename !== 'string' || typeof item.sizeBytes !== 'number') return []
          return [{ ...parsedBase.data, filename: item.filename, sizeBytes: item.sizeBytes }]
        }),
      } : {}),
      ...(isUuid(record.gmailDraftId) ? { gmailDraftId: record.gmailDraftId } : {}),
      ...(gmailHeldSend ? { gmailHeldSend } : {}),
      ...(heldSend ? { heldSend } : {}),
      ...(isUuid(record.mailboxSendActionId) ? { mailboxSendActionId: record.mailboxSendActionId } : {}),
      ...(record.mailboxSendNeedsCheck === true ? { mailboxSendNeedsCheck: true } : {}),
      ...(isUuid(record.requestId) ? { requestId: record.requestId } : {}),
      ...(typeof record.includeSignature === 'boolean' ? { includeSignature: record.includeSignature } : {}),
      subject: String(record.subject), to: String(record.to),
    }
    : null
}
