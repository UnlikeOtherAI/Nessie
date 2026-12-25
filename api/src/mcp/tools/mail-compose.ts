import { EmailRecipientSchema } from '@nessie/schemas'
import { z } from 'zod'

import type { GrantedMailbox, McpMailComposePayload, McpMailRuntime } from '../mail-runtime.js'
import type { McpToolDefinition } from '../tool-context.js'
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
      + 'discard takes mailboxId and draftId and uses the delete runner.',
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
          return {
            code: mailFailureCode(error),
            error: parsedAction === 'create' ? 'Mail draft could not be created.' : 'Mail draft could not be updated.',
          }
        }
      })
    },
  },
  {
    name: 'nessie_mail_send',
    title: 'Send mail with undo hold',
    effect: 'write',
    openWorld: true,
    description:
      'Send either a prepared draftId or a direct compose payload through Nessie’s universal 15-second Undo Send '
      + 'hold across Gmail, Microsoft 365, and IMAP/SMTP. Returns actionId, sendAfter, and undoUrl.',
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
        try {
          const sent = await mail.run(grant, signal => mail.actions!.send(grant, {
            draftId: input.draftId as string,
            expectedFingerprint: input.expectedFingerprint as string | undefined,
          }, signal))
          const remaining = await mail.releaseGrants()
          if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
          return sent
        } catch (error) {
          return { code: mailFailureCode(error), error: 'Mail could not be queued for sending.' }
        }
      }
      if (!Array.isArray(input.to) || input.to.length === 0 || typeof input.subject !== 'string'
        || typeof input.body !== 'string') {
        return { code: 'VALIDATION_ERROR', error: 'Provide either draftId or to, subject, and body.' }
      }
      const prepared = await resolveComposeInputs(mail, grant, grants, input)
      if ('refusal' in prepared) return prepared.refusal
      try {
        const sent = await mail.run(grant, signal => mail.actions!.send(grant, prepared.payload, signal))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        return sent
      } catch (error) {
        return { code: mailFailureCode(error), error: 'Mail could not be queued for sending.' }
      }
    }),
  },
  {
    name: 'nessie_mail_send_undo',
    title: 'Undo a held mail send',
    effect: 'write',
    description: 'Cancel a held send (actionId from nessie_mail_send) inside the 15-second Undo Send window.',
    inputSchema: { mailboxId: mailboxIdSchema, actionId: z.string().uuid() },
    run: (context, input) => {
      const needsDocs = Array.isArray(input.documentIds) && input.documentIds.length > 0
      const scopes = needsDocs ? (['mail_send', 'documents_read'] as const) : (['mail_send'] as const)
      return withMailOp(context, 'send', scopes, async mail => {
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
