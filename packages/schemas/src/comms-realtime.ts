import { z } from 'zod'

/** Content-free invalidation; the reader obtains messages through current endpoint/team permissions. */
export const CommsUpdatedEventSchema = z.object({
  endpointId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
}).strict()
export type CommsUpdatedEvent = z.infer<typeof CommsUpdatedEventSchema>

/** Team-scoped cache invalidation. Contact content is fetched through normal read permissions. */
export const CommsContactsUpdatedEventSchema = z.object({}).strict()
export type CommsContactsUpdatedEvent = z.infer<typeof CommsContactsUpdatedEventSchema>

/** Content-free Outbox change hint; clients re-read authorized items and counts over HTTP. */
export const CommsOutboxUpdatedEventSchema = z.object({
  itemId: z.string().uuid().optional(),
  action: z.enum([
    'changed', 'prepared', 'rewritten', 'scheduled', 'seen', 'send_all', 'sending', 'sent', 'skipped', 'with_agent',
  ]).optional(),
}).strict()
export type CommsOutboxUpdatedEvent = z.infer<typeof CommsOutboxUpdatedEventSchema>
