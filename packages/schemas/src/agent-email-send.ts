import { z } from 'zod'
import { HumanAuthorizationOriginSchema } from '@nessie/executor-protocol/access-context'
import { EmailAttachmentIdsSchema } from './email-attachments.js'
import { SignatureInlineImagesSchema } from './email-signature.js'
import { MESSAGE_ATTACHMENT_LIMIT } from '@nessie/executor-protocol/messaging'

const EmailTextSchema = z.string().min(1).max(100_000).refine(value => value.trim().length > 0)

export const RequestedHostedEmailArgsSchema = z.object({
  to: z.array(z.string()).optional(), cc: z.array(z.string()).optional(), bcc: z.array(z.string()).optional(),
  subject: z.string().optional(), text: EmailTextSchema, attachmentIds: EmailAttachmentIdsSchema.optional(),
}).strict()

/** Never accepted from model arguments; only the authorizer or external bridge constructs this binding. */
export const HostedEmailSourceBindingSchema = z.object({
    authorizerOrigin: HumanAuthorizationOriginSchema.optional(),
    scope: z.enum(['agent_send', 'external_draft']), requireAdmission: z.boolean(),
    version: z.literal(1), mailboxId: z.string().uuid(), conversationId: z.string().uuid().nullable(),
    principalUserId: z.string().uuid(), sourceMessageId: z.string().uuid().nullable(),
    attachments: z.array(z.object({ sourceId: z.string().uuid(), filename: z.string(), mime: z.string(),
      digest: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).max(MESSAGE_ATTACHMENT_LIMIT).optional(),
    sources: z.array(z.object({ id: z.string().uuid(), version: z.string(), hash: z.string() }).strict()).max(200),
}).strict()

export const FrozenHostedEmailBindingSchema = HostedEmailSourceBindingSchema.extend({
  originalArgs: RequestedHostedEmailArgsSchema,
}).strict()
export const FrozenHostedEmailArgsSchema = z.object({
  to: z.array(z.string().email()).min(1), cc: z.array(z.string().email()), bcc: z.array(z.string().email()),
  subject: z.string().min(1), text: EmailTextSchema, attachmentIds: EmailAttachmentIdsSchema.optional(),
  /** The same message as HTML, present when the company signature was appended at freeze time. */
  html: z.string().min(1).max(400_000).optional(),
  /** The signature pictures `html` shows by `cid:`, frozen with it; bytes are read at MIME build. */
  inlineImages: SignatureInlineImagesSchema.optional(),
  frozenEmailSend: FrozenHostedEmailBindingSchema,
}).strict()
export type FrozenHostedEmailArgs = z.infer<typeof FrozenHostedEmailArgsSchema>
