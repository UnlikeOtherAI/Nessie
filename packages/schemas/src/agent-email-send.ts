import { z } from 'zod'

const EmailTextSchema = z.string().min(1).max(100_000).refine(value => value.trim().length > 0)

export const RequestedHostedEmailArgsSchema = z.object({
  to: z.array(z.string()).optional(), cc: z.array(z.string()).optional(), bcc: z.array(z.string()).optional(),
  subject: z.string().optional(), text: EmailTextSchema,
}).strict()

/** Never accepted from model arguments; only the authorizer or external bridge constructs this binding. */
export const HostedEmailSourceBindingSchema = z.object({
    scope: z.enum(['agent_send', 'external_draft']), requireAdmission: z.boolean(),
    version: z.literal(1), mailboxId: z.string().uuid(), conversationId: z.string().uuid().nullable(),
    principalUserId: z.string().uuid(), sourceMessageId: z.string().uuid().nullable(),
    sources: z.array(z.object({ id: z.string().uuid(), version: z.string(), hash: z.string() }).strict()).max(200),
}).strict()

export const FrozenHostedEmailBindingSchema = HostedEmailSourceBindingSchema.extend({
  originalArgs: RequestedHostedEmailArgsSchema,
}).strict()
export const FrozenHostedEmailArgsSchema = z.object({
  to: z.array(z.string().email()).min(1), cc: z.array(z.string().email()), bcc: z.array(z.string().email()),
  subject: z.string().min(1), text: EmailTextSchema,
  frozenEmailSend: FrozenHostedEmailBindingSchema,
}).strict()
export type FrozenHostedEmailArgs = z.infer<typeof FrozenHostedEmailArgsSchema>

