import { EmailAttachmentIdsSchema } from '@nessie/schemas'
import { SEND_GRANT_DURATIONS } from '@nessie/team-admin'
import { z } from 'zod'

/** Every draft route keys on a UUID; an unvalidated ID reaches Prisma as P2023. */
export const DraftIdParamsSchema = z.object({ id: z.string().uuid() }).strict()

export const DraftUpdateSchema = z.object({
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  retainedAttachmentFingerprints: z.array(z.string().min(1).max(1000)).max(10).optional(),
  to: z.array(z.string()).min(1).max(50),
  cc: z.array(z.string()).max(50).optional(),
  bcc: z.array(z.string()).max(50).optional(),
  subject: z.string().max(500),
  body: z.string().max(100_000),
}).strict()

export const SendSchema = z.object({
  /** The fingerprint shown in the card, so a changed draft is refused. */
  expectedFingerprint: z.string().optional(),
  /** Skip the undo hold only when the person explicitly says send now. */
  immediate: z.boolean().optional(),
}).strict()

export const GrantSchema = z.object({
  connectionId: z.string().uuid(),
  agentId: z.string().uuid(),
  duration: z.enum(SEND_GRANT_DURATIONS),
  mode: z.enum(['always', 'judged']).optional(),
  boundary: z.string().max(4000).optional(),
}).strict().refine(
  (value) => value.mode !== 'judged' || (value.boundary ?? '').trim().length > 0,
  { message: 'Deciding for you needs a note saying what you are happy with.' },
)

export const FromApprovalSchema = z.object({
  approvalId: z.string().uuid(),
  duration: z.enum(SEND_GRANT_DURATIONS),
  mode: z.enum(['always', 'judged']).optional(),
  boundary: z.string().max(4000).optional(),
}).strict().refine(
  (value) => value.mode !== 'judged' || (value.boundary ?? '').trim().length > 0,
  { message: 'Deciding for you needs a note saying what you are happy with.' },
)

export const FrozenGmailApprovalSchema = z.object({
  args: z.object({
    connectionId: z.string().uuid(),
    draftId: z.string().uuid(),
    expectedFingerprint: z.string().min(1),
    reviewed: z.object({
      bcc: z.array(z.string()), body: z.string(), cc: z.array(z.string()),
      subject: z.string(), to: z.array(z.string()),
    }).strict(),
  }).strict(),
}).passthrough()
