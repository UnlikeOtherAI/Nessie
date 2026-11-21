import { z } from 'zod'

/** Id-only: the recipient must fetch mail through the normal owner/team ACL. */
export const MailChangedEventSchema = z.object({
  accessEnded: z.literal(true).optional(),
  accountId: z.string().uuid(),
  source: z.enum(['mailbox', 'gmail', 'microsoft']),
}).strict()

export const MailSyncSettingsSchema = z.object({
  pollIntervalMinutes: z.number().int().min(1).max(1440).nullable(),
  defaultPollIntervalMinutes: z.literal(10),
  canManage: z.boolean(),
}).strict()

export const SetMailSyncSettingsSchema = z.object({
  pollIntervalMinutes: z.number().int().min(1).max(1440).nullable(),
}).strict()
export type MailSyncSettings = z.infer<typeof MailSyncSettingsSchema>
