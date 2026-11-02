import { z } from 'zod'
/** Trusted exact-arrival reply work drains alone; captured ownership never makes it interactive. */
export const EMAIL_TRIGGER_REPLY_PURPOSE = 'email.trigger.reply'
import { ScheduledTriggerLaunchOriginSchema } from './lifecycle.js'
import { EmailTriggerAccountRefSchema } from './email-trigger-setup.js'

export const EmailTriggerAccountReferenceSchema = EmailTriggerAccountRefSchema

export const EmailTriggerReplyRequestSchema = z.object({
  senderAccount: EmailTriggerAccountReferenceSchema,
  projectId: z.string().uuid().optional(),
}).strict()

export const EmailTriggerReplyInputSchema = z.object({
  text: z.string().min(1).max(100_000),
  message: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('mailbox'), uid: z.number().int().positive(),
      uidValidity: z.number().int().positive(), folder: z.string().min(1).max(200) }).strict(),
    z.object({ kind: z.literal('provider'), messageId: z.string().min(1).max(512),
      threadId: z.string().min(1).max(512) }).strict(),
  ]),
}).strict()

/** Server-resolved references and review terms; never accepted as model-authored consent. */
export const EmailTriggerReplyScopeSchema = z.object({
  version: z.literal(1), agentId: z.string().uuid(),
  account: EmailTriggerAccountReferenceSchema,
  accountAddress: z.string().email(), accountRevision: z.number().int().nonnegative().nullable(),
  accountDefinitionHash: z.string().regex(/^[a-f0-9]{64}$/),
  senderAccount: EmailTriggerAccountReferenceSchema,
  senderAddress: z.string().email(), senderRevision: z.number().int().nonnegative().nullable(),
  senderDefinitionHash: z.string().regex(/^[a-f0-9]{64}$/),
  targetChannelId: z.string().uuid(), targetThreadId: z.string().uuid(),
  instructions: z.string().min(1), watchDefinitionHash: z.string().regex(/^[a-f0-9]{64}$/),
  launchOrigin: ScheduledTriggerLaunchOriginSchema,
  projectId: z.string().uuid().optional(),
}).strict()

export type EmailTriggerAccountReference = z.infer<typeof EmailTriggerAccountReferenceSchema>
export type EmailTriggerReplyScope = z.infer<typeof EmailTriggerReplyScopeSchema>

export const EmailTriggerReplyConsentRecordSchema = z.object({
  id: z.string().uuid(), triggerId: z.string().uuid(),
  state: z.enum(['pending', 'active', 'expired', 'revoked', 'unavailable']),
  scope: EmailTriggerReplyScopeSchema.omit({ launchOrigin: true, accountRevision: true, senderRevision: true,
    watchDefinitionHash: true, accountDefinitionHash: true, senderDefinitionHash: true }),
  expiresAt: z.string().nullable(),
  accountName: z.string(), senderName: z.string(), projectName: z.string().nullable(),
})
export const EmailTriggerReplyConsentViewSchema = z.object({
  requests: z.array(EmailTriggerReplyConsentRecordSchema), canApprove: z.boolean(),
})
