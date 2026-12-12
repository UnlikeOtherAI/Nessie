import { z } from 'zod'

/** Id-only: the recipient must fetch mail through the normal owner/team ACL. */
export const MailChangedEventSchema = z.object({
  accessEnded: z.literal(true).optional(),
  accountId: z.string().uuid(),
  source: z.enum(['mailbox', 'gmail', 'microsoft']),
}).strict()

export const MailAccountUpdatedEventSchema = z.object({
  accountId: z.string().uuid(),
  source: z.enum(['mailbox', 'gmail', 'microsoft']),
  unreadCount: z.number().int().nonnegative().optional(),
  status: z.enum(['ok', 'degraded', 'needs_reauthorization']).optional(),
}).strict()
export type MailAccountUpdatedEvent = z.infer<typeof MailAccountUpdatedEventSchema>

export const MailSendSettledEventSchema = z.object({
  actionId: z.string().uuid(),
  accountId: z.string().uuid(),
  source: z.enum(['mailbox', 'gmail', 'microsoft']),
  status: z.enum(['sent', 'cancelled', 'failed', 'delivery_unknown']),
}).strict()
export type MailSendSettledEvent = z.infer<typeof MailSendSettledEventSchema>

export const MailSyncSettingsSchema = z.object({
  pollIntervalMinutes: z.number().int().min(1).max(1440).nullable(),
  defaultPollIntervalMinutes: z.literal(10),
  canManage: z.boolean(),
}).strict()

export const SetMailSyncSettingsSchema = z.object({
  pollIntervalMinutes: z.number().int().min(1).max(1440).nullable(),
}).strict()
export type MailSyncSettings = z.infer<typeof MailSyncSettingsSchema>
