import { EmailAttachmentError } from '@nessie/runtime'
import { EmailRecipientSchema } from '@nessie/schemas'
import { ClientsDispatchRequired } from '@nessie/team-admin'
import { z } from 'zod'

import type { GrantedMailbox, McpMailComposePayload, McpMailRuntime } from '../mail-runtime.js'
import type { McpToolDefinition } from '../tool-context.js'
import { sendEnrolledMail } from './mail-clients.js'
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

const composeFailure = (error: unknown, fallback: string) => {
  if (error instanceof ClientsDispatchRequired) {
    return { code: 'CLIENTS_CHANNEL_CHANGED',
      error: 'Channel enrolment changed. Check nessie_clients_channel_list and retry with the same idempotencyKey.' }
  }
  if (error instanceof EmailAttachmentError) {
    return { code: error.code, error: error.code === 'ATTACHMENTS_TOO_LARGE'
      ? 'Attachments exceed 25 MiB combined. Remove files or reduce their size.'
      : 'Choose up to 10 distinct, readable files in the sending team. Files from other teams cannot be attached.' }
  }
  const code = mailFailureCode(error)
  return { code, error: code === 'too_large' ? 'The encoded message exceeds the mailbox limit. Reduce the files.' : fallback }
}

const recipients = z.array(EmailRecipientSchema).min(1).max(50)
const optionalRecipients = z.array(EmailRecipientSchema).max(50).optional()

const forwardedAttachmentInput = z.object({
  mailboxId: mailboxIdSchema,
  attachmentRef: z.string().min(1).max(4000),
}).strict()

const optionalComposeFields = {
  mailboxId: mailboxIdSchema,
  to: recipients.optional(),
  cc: optionalRecipients,
  bcc: optionalRecipients,
  subject: z.string().max(500).optional(),
  body: z.string().max(100_000).optional(),
  format: z.enum(['markdown', 'plain', 'rich']).optional(),
  replyToThreadRef: z.string().min(1).max(8000).optional(),
  replyToFolder: folderSchema,
  replyAll: z.boolean().optional(),
  inReplyTo: z.string().max(1000).optional(),
  includeSignature: z.boolean().optional(),
  idempotencyKey: z.string().uuid().optional(),
  attachmentIds: z.array(z.string().uuid()).max(10).optional(),
  documentIds: z.array(z.string().uuid()).max(10).optional(),
  forwardedAttachments: z.array(forwardedAttachmentInput).max(10).optional(),
}

const resolveComposeInputs = async (
  mail: McpMailRuntime,
  grant: GrantedMailbox,
  grants: readonly GrantedMailbox[],
  args: Record<string, unknown>,
): Promise<{ refusal: object } | { payload: McpMailComposePayload }> => {
  let providerThreadId: string | undefined
  if (typeof args.replyToThreadRef === 'string') {
    const folder = normalizeFolderForGrant(grant, args.replyToFolder as string | undefined)
    const thread = resolveSealedThread(mail, grant, folder, args.replyToThreadRef)
    if (!thread.ok) return { refusal: thread.refusal }
    providerThreadId = thread.threadId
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
      to: args.to as string[],
      cc: args.cc as string[] | undefined,
      bcc: args.bcc as string[] | undefined,
      subject: args.subject as string,
      body: args.body as string,
      format: (args.format as 'markdown' | 'plain' | 'rich' | undefined) ?? 'markdown',
      replyAll: args.replyAll as boolean | undefined,
      inReplyTo: args.inReplyTo as string | undefined,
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
      + 'create/update take to, subject, body and optional attachments/reply metadata (update also takes draftId); '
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
        if (!Array.isArray(input.to) || input.to.length === 0 || typeof input.subject !== 'string'
          || typeof input.body !== 'string') {
          return { code: 'VALIDATION_ERROR', error: 'Provide to, subject, and body.' }
        }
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
          return result
        } catch (error) {
          return composeFailure(error, parsedAction === 'create'
            ? 'Mail draft could not be created.' : 'Mail draft could not be updated.')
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
      'Send a draft or compose directly. Clients-managed shared mailboxes require clients_send and dispatch '
      + 'through Clients immediately without Undo Send. Reuse idempotencyKey on retries. Other mailboxes hold '
      + 'for 15 seconds. Supports '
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
            return sent
          } catch (error) {
            return composeFailure(error, 'Mail could not be queued for sending.')
          }
        }
        if (!Array.isArray(input.to) || input.to.length === 0 || typeof input.subject !== 'string'
          || typeof input.body !== 'string') {
          return { code: 'VALIDATION_ERROR', error: 'Provide either draftId or to, subject, and body.' }
        }
        const prepared = await resolveComposeInputs(mail, grant, grants, input)
        if ('refusal' in prepared) return prepared.refusal
        try {
          const sent = await mail.run(grant, async signal => {
            if (grant.source === 'mailbox' && grant.scope === 'shared' && mail.channelFor) {
              const channel = await mail.channelFor(grant)
              if (channel) return sendEnrolledMail(context, mail, grant, channel, prepared.payload)
            }
            return mail.actions!.send(grant, prepared.payload, signal)
          })
          const remaining = await mail.releaseGrants()
          if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
          return sent
        } catch (error) {
          return composeFailure(error, 'Mail could not be queued for sending.')
        }
      })
    },
  },
  {
    name: 'nessie_mail_send_undo',
    title: 'Undo a held mail send',
    effect: 'write',
    description: 'Cancel a held send (actionId from nessie_mail_send) inside the 15-second Undo Send window.',
    inputSchema: { mailboxId: mailboxIdSchema, actionId: z.string().uuid() },
    run: (context, input) => withMailOp(context, 'send', ['mail_send'], async mail => {
      if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Undo Send is unavailable.' }
      const remaining = await mail.releaseGrants()
      const grant = remaining?.find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      try {
        return await mail.actions.undoSend(grant, input.actionId as string)
      } catch (error) {
        return { code: mailFailureCode(error), error: 'Mail has already been sent and can no longer be undone.' }
      }
    }),
  },
]
