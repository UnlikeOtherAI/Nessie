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

const composeFields = {
  mailboxId: mailboxIdSchema,
  to: recipients,
  cc: optionalRecipients,
  bcc: optionalRecipients,
  subject: z.string().max(500),
  body: z.string().max(100_000),
  format: z.enum(['markdown', 'plain', 'rich']).default('markdown'),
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

export const mailComposeTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_mail_draft_create',
    title: 'Create a mail draft',
    effect: 'write',
    description:
      'Create a persistent Gmail or Microsoft 365 draft (supporting Markdown formatting, replyAll, documentIds, '
      + 'staged attachmentIds, and forwarded attachmentRefs) returning draftId and canonical reviewUrl.',
    inputSchema: composeFields,
    run: (context, input) => withMailOp(context, 'write', ['mail_write'], async mail => {
      if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Mail drafting is unavailable.' }
      const grants = await mail.grants()
      const grant = grants.find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      if (grant.canCompose === false) {
        return { code: 'CAPABILITY_UNSUPPORTED', error: 'This mailbox does not allow composing drafts.' }
      }
      const prepared = await resolveComposeInputs(mail, grant, grants, input)
      if ('refusal' in prepared) return prepared.refusal
      try {
        const created = await mail.run(grant, signal => mail.actions!.createDraft(grant, prepared.payload, signal))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        return created
      } catch (error) {
        return { code: mailFailureCode(error), error: 'Mail draft could not be created.' }
      }
    }),
  },
  {
    name: 'nessie_mail_draft_update',
    title: 'Update a mail draft',
    effect: 'write',
    description: 'Update an editable Gmail or Microsoft 365 draft.',
    inputSchema: {
      ...composeFields,
      draftId: z.string().uuid(),
      retainedAttachmentFingerprints: z.array(z.string().min(1).max(1000)).max(10).optional(),
    },
    run: (context, input) => withMailOp(context, 'write', ['mail_write'], async mail => {
      if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Mail drafting is unavailable.' }
      const grants = await mail.grants()
      const grant = grants.find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      const prepared = await resolveComposeInputs(mail, grant, grants, input)
      if ('refusal' in prepared) return prepared.refusal
      try {
        const updated = await mail.run(grant, signal =>
          mail.actions!.updateDraft(grant, input.draftId as string, prepared.payload, signal))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        return updated
      } catch (error) {
        return { code: mailFailureCode(error), error: 'Mail draft could not be updated.' }
      }
    }),
  },
  {
    name: 'nessie_mail_draft_list',
    title: 'List mail drafts',
    effect: 'read',
    description: 'List pending drafts and held sends prepared by you or paired programs on selected mailboxes.',
    inputSchema: { mailboxId: mailboxIdSchema.optional() },
    run: (context, input) => withMailOp(context, 'list', ['mail_read'], async mail => {
      if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Draft listing is unavailable.' }
      const remaining = await mail.releaseGrants()
      if (!remaining) return MAIL_UNAVAILABLE
      if (typeof input.mailboxId === 'string' && !remaining.some(row => row.grantId === input.mailboxId)) {
        return MAIL_UNAVAILABLE
      }
      return { drafts: await mail.actions.listDrafts(remaining, input.mailboxId as string | undefined) }
    }),
  },
  {
    name: 'nessie_mail_draft_get',
    title: 'Read a mail draft',
    effect: 'read',
    description: 'Inspect one pending draft prepared on a selected Gmail or Microsoft 365 mailbox.',
    inputSchema: { mailboxId: mailboxIdSchema, draftId: z.string().uuid() },
    run: (context, input) => withMailOp(context, 'read', ['mail_read'], async mail => {
      if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Draft inspection is unavailable.' }
      const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
      try {
        const result = await mail.run(grant, signal => mail.actions!.getDraft(grant, input.draftId as string, signal))
        const remaining = await mail.releaseGrants()
        if (!remaining?.some(row => row.grantId === grant.grantId)) return MAIL_UNAVAILABLE
        return result
      } catch (error) {
        return { code: mailFailureCode(error), error: 'Mail draft could not be read.' }
      }
    }),
  },
  {
    name: 'nessie_mail_draft_discard',
    title: 'Discard a mail draft',
    effect: 'delete',
    description: 'Discard an un-sent Gmail or Microsoft 365 draft.',
    inputSchema: { mailboxId: mailboxIdSchema, draftId: z.string().uuid() },
    run: (context, input) => withMailOp(context, 'delete', ['mail_write'], async mail => {
      if (!mail.actions) return { code: 'CAPABILITY_UNSUPPORTED', error: 'Draft deletion is unavailable.' }
      const grant = (await mail.grants()).find(row => row.grantId === input.mailboxId)
      if (!grant) return MAIL_UNAVAILABLE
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
    }),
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
      mailboxId: mailboxIdSchema,
      draftId: z.string().uuid().optional(),
      expectedFingerprint: z.string().min(1).max(200).optional(),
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
    },
    run: (context, input) => withMailOp(context, 'send', ['mail_send'], async mail => {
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
