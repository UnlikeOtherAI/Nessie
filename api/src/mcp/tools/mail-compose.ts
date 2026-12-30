import { randomUUID } from 'node:crypto'
import { EmailRecipientSchema } from '@nessie/schemas'
import { z } from 'zod'

import { planMailReply, type MailReplyPlan } from '../mail-reply.js'
import type { GrantedMailbox, McpMailComposePayload, McpMailRuntime } from '../mail-runtime.js'
import type { McpToolDefinition } from '../tool-context.js'
import { sendEnrolledMail } from './mail-clients.js'
import { composeFailure } from './mail-send-failure.js'
import {
  folderSchema,
  MAIL_UNAVAILABLE,
  mailboxIdSchema,
  mailFailureCode,
  normalizeFolderForGrant,
  resolveSealedAttachment,
  resolveSealedThread,
  withMailOp,
} from './mail-shared.js'

const imapDraftError = {
  code: 'unsupported',
  error: 'IMAP/SMTP has no saved drafts. Use nessie_mail_send with to, subject, body and optional attachmentIds or documentIds.',
}

const recipients = z.array(EmailRecipientSchema).min(1).max(50)
const optionalRecipients = z.array(EmailRecipientSchema).max(50).optional()

const forwardedAttachmentInput = z.object({
  mailboxId: mailboxIdSchema,
  attachmentRef: z.string().min(1).max(4000),
}).strict()

const optionalComposeFields = {
  mailboxId: mailboxIdSchema,
  to: recipients.optional().describe('Leave out in a reply: it goes where the email asks for replies.'),
  cc: optionalRecipients,
  bcc: optionalRecipients,
  subject: z.string().max(500).optional().describe('Leave out in a reply to keep its subject.'),
  body: z.string().max(100_000).optional(),
  format: z.enum(['markdown', 'plain', 'rich']).optional(),
  replyToThreadRef: z.string().min(1).max(8000).optional()
    .describe('To reply: `threadId` from nessie_mail_search.'),
  replyToFolder: folderSchema,
  replyAll: z.boolean().optional(),
  inReplyTo: z.string().min(1).max(1000).optional()
    .describe('With replyToThreadRef: `messageId` or `rfcMessageId` of the answered message, if not the newest.'),
  includeSignature: z.boolean().optional(),
  idempotencyKey: z.string().uuid().optional(),
  attachmentIds: z.array(z.string().uuid()).max(10).optional(),
  documentIds: z.array(z.string().uuid()).max(10).optional(),
  forwardedAttachments: z.array(forwardedAttachmentInput).max(10).optional(),
}

const isReply = (args: Record<string, unknown>): boolean => typeof args.replyToThreadRef === 'string'

/** A new email names its recipients and subject; a reply takes them from what it answers. */
const missingFields = (args: Record<string, unknown>, instead = ''): object | null => {
  if (typeof args.body === 'string' && (isReply(args)
    || (Array.isArray(args.to) && args.to.length > 0 && typeof args.subject === 'string'))) return null
  return { code: 'VALIDATION_ERROR',
    error: `Provide ${instead}to, subject, and body, or replyToThreadRef and body for a reply.` }
}

/** `inReplyTo` alone names a message nobody can look up, so its address and thread would be guesses. */
const REPLY_THREAD_REQUIRED = {
  code: 'REPLY_THREAD_REQUIRED',
  error: 'To reply, pass replyToThreadRef: the threadId from nessie_mail_search. Nessie then answers the address '
    + 'the email asks for, in its conversation. Nothing was sent.',
}
const lacksReplyThread = (args: Record<string, unknown>): boolean =>
  !isReply(args) && (typeof args.inReplyTo === 'string' || args.replyAll === true)

/** Read the answered email, so the reply goes where it asks and joins its thread. */
const planReply = async (
  mail: McpMailRuntime, grant: GrantedMailbox, args: Record<string, unknown>, threadId: string, folder?: string,
): Promise<{ refusal: object } | { plan: MailReplyPlan }> => {
  try {
    const conversation = await mail.run(grant, signal => mail.thread(grant, { threadId, folder }, signal))
    return planMailReply(conversation, grant.address, {
      inReplyTo: args.inReplyTo as string | undefined,
      replyAll: args.replyAll as boolean | undefined,
      to: args.to as string[] | undefined,
      cc: args.cc as string[] | undefined,
      subject: args.subject as string | undefined,
    })
  } catch (error) {
    const code = mailFailureCode(error)
    return { refusal: { code, error: code === 'busy'
      ? 'Another call is using this mailbox. Retry in a few seconds.'
      : 'The email to answer could not be read, so nothing was sent. Search this mailbox again and retry.' } }
  }
}

const resolveComposeInputs = async (
  mail: McpMailRuntime,
  grant: GrantedMailbox,
  grants: readonly GrantedMailbox[],
  args: Record<string, unknown>,
  /** False where the reply belongs to Clients, which is about to say so. */
  reads = true,
): Promise<{ refusal: object } | { payload: McpMailComposePayload }> => {
  let providerThreadId: string | undefined
  let reply: MailReplyPlan | undefined
  if (typeof args.replyToThreadRef === 'string') {
    const folder = normalizeFolderForGrant(grant, args.replyToFolder as string | undefined)
    const thread = resolveSealedThread(mail, grant, folder, args.replyToThreadRef)
    if (!thread.ok) return { refusal: thread.refusal }
    providerThreadId = thread.threadId
    if (reads) {
      const planned = await planReply(mail, grant, args, thread.threadId, folder)
      if ('refusal' in planned) return planned
      reply = planned.plan
    }
  }
  const forwardedAttachments = []
  const list = (args.forwardedAttachments as Array<{ mailboxId: string; attachmentRef: string }> | undefined) ?? []
  for (const item of list) {
    const sourceGrant = grants.find(row => row.grantId === item.mailboxId)
    if (!sourceGrant) return { refusal: MAIL_UNAVAILABLE }
    const opened = resolveSealedAttachment(mail, sourceGrant, item.attachmentRef)
    if (!opened) return { refusal: { code: 'search_again', error: 'Read the mail thread again for attachmentRef.' } }
    forwardedAttachments.push({
      source: sourceGrant.source,
      accountId: sourceGrant.accountId,
      threadId: opened.threadId,
      messageId: opened.messageId,
      attachmentIndex: opened.attachmentIndex,
      ...(opened.folder ? { folder: opened.folder } : {}),
    })
  }
  return {
    payload: {
      to: reply?.to ?? args.to as string[] ?? [],
      cc: reply ? reply.cc : args.cc as string[] | undefined,
      bcc: args.bcc as string[] | undefined,
      subject: reply?.subject ?? args.subject as string ?? '',
      body: args.body as string,
      format: (args.format as 'markdown' | 'plain' | 'rich' | undefined) ?? 'markdown',
      replyAll: args.replyAll as boolean | undefined,
      // Microsoft 365 answers a message by its own id; the others by the two reply headers.
      inReplyTo: reply ? grant.source === 'microsoft' ? reply.messageId : reply.inReplyTo
        : args.inReplyTo as string | undefined,
      references: reply?.references,
      includeSignature: args.includeSignature as boolean | undefined,
      idempotencyKey: args.idempotencyKey as string | undefined,
      providerThreadId,
      attachmentIds: args.attachmentIds as string[] | undefined,
      documentIds: args.documentIds as string[] | undefined,
      ...(forwardedAttachments.length ? { forwardedAttachments } : {}),
      ...(Array.isArray(args.retainedAttachmentFingerprints)
        ? { retainedAttachmentFingerprints: args.retainedAttachmentFingerprints as string[] }
        : {}),
    },
  }
}

/** Accepting an email is not delivering it: name the call that says what became of it. */
const withNextStep = (sent: object, grant: GrantedMailbox): object => {
  if ('error' in sent) return sent
  const key = 'actionId' in sent ? 'actionId' : 'idempotencyKey'
  return { ...sent, mailboxId: grant.grantId,
    next: `Call nessie_mail_send_status with this mailboxId and ${key} for the outcome. It waits for a held email to `
      + 'leave, and later says whether it came back.' }
}

const DraftActionSchema = z.enum(['create', 'update', 'discard'])

export const mailComposeTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_mail_draft_get',
    title: 'List or read mail drafts',
    effect: 'read',
    description:
      'List pending drafts and held sends on selected mailboxes, or pass `mailboxId` and `draftId` to inspect '
      + 'one pending Gmail or Microsoft 365 draft.',
    inputSchema: {
      mailboxId: mailboxIdSchema.optional(),
      draftId: z.string().uuid().optional(),
    },
    run: (context, input) => {
      if (input.draftId !== undefined) {
        return withMailOp(context, 'read', ['mail_read'], async mail => {
          if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Draft inspection is unavailable.' }
          if (typeof input.mailboxId !== 'string') {
            return { code: 'VALIDATION_ERROR', error: 'Provide mailboxId alongside draftId.' }
          }
          const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
          if (!grant) return MAIL_UNAVAILABLE
          if (grant.source === 'mailbox') return imapDraftError
          try {
            const result = await mail.run(grant, signal =>
              mail.actions!.getDraft(grant, input.draftId as string, signal))
            const remaining = await mail.releaseGrants()
            if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
            return result
          } catch (error) {
            return { code: mailFailureCode(error), error: 'Mail draft could not be read.' }
          }
        })
      }
      return withMailOp(context, 'list', ['mail_read'], async mail => {
        if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Draft listing is unavailable.' }
        const remaining = await mail.releaseGrants()
        if (!remaining) return MAIL_UNAVAILABLE
        if (typeof input.mailboxId === 'string' && !remaining.some(row => row.grantId === input.mailboxId)) {
          return MAIL_UNAVAILABLE
        }
        if (remaining.some(row => row.grantId === input.mailboxId && row.source === 'mailbox')) return imapDraftError
        return { drafts: await mail.actions.listDrafts(remaining, input.mailboxId as string | undefined) }
      })
    },
  },
  {
    name: 'nessie_mail_draft_write',
    title: 'Create, update or discard a mail draft',
    effect: 'write',
    effectForInput: ({ action }) => action === 'discard' ? 'delete' : 'write',
    description:
      'Create, update or discard a persistent Gmail or Microsoft 365 draft (`action`: create, update or discard). '
      + 'create/update take to, subject and body, or replyToThreadRef and body for a reply, and optional '
      + 'attachments (update also takes draftId). '
      + 'For Microsoft 365, omit file lists to keep existing files or supply the full replacement list. '
      + 'IMAP has no drafts. Use nessie_mail_send directly. discard takes mailboxId and draftId.',
    inputSchema: {
      action: DraftActionSchema,
      ...optionalComposeFields,
      draftId: z.string().uuid().optional(),
      retainedAttachmentFingerprints: z.array(z.string().min(1).max(1000)).max(10).optional(),
    },
    run: (context, input) => {
      const action = DraftActionSchema.safeParse(input.action)
      const op = action.success && action.data === 'discard' ? 'delete' : 'write'
      const needsDocs = Array.isArray(input.documentIds) && input.documentIds.length > 0
      const scopes = needsDocs ? (['mail_write', 'documents_read'] as const) : (['mail_write'] as const)
      return withMailOp(context, op, scopes, async mail => {
        const parsedAction = DraftActionSchema.parse(input.action)
        if (!mail.actions) {
          return {
            code: 'CAPABILITY_UNSUPPORTED',
            error: parsedAction === 'discard' ? 'Draft deletion is unavailable.' : 'Mail drafting is unavailable.',
          }
        }
        const grants = await mail.grants()
        const grant = grants.find(row => row.grantId === input.mailboxId)
        if (!grant) return MAIL_UNAVAILABLE

        if (grant.source === 'mailbox') return imapDraftError
        if (parsedAction === 'discard') {
          if (typeof input.draftId !== 'string') {
            return { code: 'VALIDATION_ERROR', error: 'Provide draftId to discard a draft.' }
          }
          try {
            const result = await mail.run(
              grant,
              signal => mail.actions!.discardDraft(grant, input.draftId as string, signal),
            )
            const remaining = await mail.releaseGrants()
            if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
            return result
          } catch (error) {
            return { code: mailFailureCode(error), error: 'Mail draft could not be discarded.' }
          }
        }

        if (parsedAction === 'create' && grant.canCompose === false) {
          return { code: 'CAPABILITY_UNSUPPORTED', error: 'This mailbox does not allow composing drafts.' }
        }
        if (parsedAction === 'create' && lacksReplyThread(input)) return REPLY_THREAD_REQUIRED
        const missing = missingFields(input)
        if (missing) return missing
        if (parsedAction === 'update' && typeof input.draftId !== 'string') {
          return { code: 'VALIDATION_ERROR', error: 'Provide draftId to update a draft.' }
        }
        const prepared = await resolveComposeInputs(mail, grant, grants, input)
        if ('refusal' in prepared) return prepared.refusal
        try {
          const result = parsedAction === 'create'
            ? await mail.run(grant, signal => mail.actions!.createDraft(grant, prepared.payload, signal))
            : await mail.run(grant, signal =>
              mail.actions!.updateDraft(grant, input.draftId as string, prepared.payload, signal))
          const remaining = await mail.releaseGrants()
          if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
          return { ...result, to: prepared.payload.to, subject: prepared.payload.subject }
        } catch (error) {
          return composeFailure(error)
        }
      })
    },
  },
  {
    name: 'nessie_mail_send',
    title: 'Send mail',
    effect: 'write',
    openWorld: true,
    description:
      'Send a draft or compose directly. To reply, pass replyToThreadRef and body: the recipient, subject and '
      + 'conversation come from the email. The send is held 15 seconds for Undo; get the outcome with '
      + 'nessie_mail_send_status. Reuse idempotencyKey on retries. Clients-managed shared mailboxes require '
      + 'clients_send and dispatch through Clients immediately without Undo Send. Supports '
      + 'Gmail, Microsoft 365, and IMAP/SMTP (direct only). Direct sends accept attachmentIds '
      + 'from nessie_mail_file_upload and readable documentIds from this team only (10 files, 25 MiB total). '
      + 'Update a draft before sending to change its attachments.',
    inputSchema: {
      ...optionalComposeFields,
      draftId: z.string().uuid().optional(),
      expectedFingerprint: z.string().min(1).max(200).optional(),
    },
    run: (context, input) => {
      const needsDocs = Array.isArray(input.documentIds) && input.documentIds.length > 0
      const scopes = needsDocs ? (['mail_send', 'documents_read'] as const) : (['mail_send'] as const)
      return withMailOp(context, 'send', scopes, async mail => {
        if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Sending mail is unavailable.' }
        const grants = await mail.grants()
        const grant = grants.find(row => row.grantId === input.mailboxId)
        if (!grant) return MAIL_UNAVAILABLE
        if (grant.canSend === false) {
          return { code: 'CAPABILITY_UNSUPPORTED', error: 'This mailbox does not allow sending mail.' }
        }
        if (typeof input.draftId === 'string') {
          if (grant.source === 'mailbox') return imapDraftError
          const files = [input.attachmentIds, input.documentIds, input.forwardedAttachments]
          if (files.some(list => Array.isArray(list) && list.length)) {
            return { code: 'VALIDATION_ERROR', error: 'Add files with nessie_mail_draft_write before sending a draft.' }
          }
          try {
            const sent = await mail.run(grant, signal => mail.actions!.send(grant, {
              draftId: input.draftId as string,
              expectedFingerprint: input.expectedFingerprint as string | undefined,
            }, signal))
            const remaining = await mail.releaseGrants()
            if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
            return withNextStep(sent, grant)
          } catch (error) {
            return composeFailure(error)
          }
        }
        const channel = grant.source === 'mailbox' && grant.scope === 'shared' && mail.channelFor
          ? await mail.channelFor(grant) : null
        if (!channel && lacksReplyThread(input)) return REPLY_THREAD_REQUIRED
        const missing = missingFields(input, 'draftId, or ')
        if (missing) return missing
        const prepared = await resolveComposeInputs(mail, grant, grants, input, !channel)
        if ('refusal' in prepared) return prepared.refusal
        // Named in every answer, so a retry after a lost one can never send twice.
        const idempotencyKey = prepared.payload.idempotencyKey ?? randomUUID()
        try {
          const sent = await mail.run(grant, async signal => channel
            ? sendEnrolledMail(context, mail, grant, channel, prepared.payload)
            : { ...await mail.actions!.send(grant, { ...prepared.payload, idempotencyKey }, signal),
              idempotencyKey, to: prepared.payload.to, ...(prepared.payload.cc ? { cc: prepared.payload.cc } : {}),
              subject: prepared.payload.subject })
          const remaining = await mail.releaseGrants()
          if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
          return withNextStep(sent, grant)
        } catch (error) {
          return { ...composeFailure(error), ...(channel ? {} : { idempotencyKey }) }
        }
      })
    },
  },
]
