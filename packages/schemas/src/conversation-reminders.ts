import { z } from 'zod'

export const ConversationReminderSchema = z.object({
  id: z.string().uuid(),
  agentId: z.string().uuid(),
  dueAt: z.coerce.date(),
  note: z.string(),
})

export const ConversationReminderListSchema = z.object({
  reminders: z.array(ConversationReminderSchema),
  nextCursor: z.string().uuid().nullable(),
})

export type ConversationReminder = z.infer<typeof ConversationReminderSchema>
