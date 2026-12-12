import { z } from 'zod'

/** Content-free invalidation; the reader obtains messages through current endpoint/team permissions. */
export const CommsUpdatedEventSchema = z.object({ endpointId: z.string().uuid(),
  conversationId: z.string().uuid() }).strict()
export type CommsUpdatedEvent = z.infer<typeof CommsUpdatedEventSchema>

/** Team-scoped cache invalidation. Contact content is fetched through normal read permissions. */
export const CommsContactsUpdatedEventSchema = z.object({}).strict()
export type CommsContactsUpdatedEvent = z.infer<typeof CommsContactsUpdatedEventSchema>
