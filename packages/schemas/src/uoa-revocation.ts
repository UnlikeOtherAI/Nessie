import { z } from 'zod'

const reference = z.string().min(1).max(512)

/** Authenticated UOA events invalidate authority; they never import a directory. */
export const UoaRevocationEventSchema = z.object({
  id: reference,
  schema_version: z.literal(1),
  revision: z.number().int().nonnegative().safe(),
  occurred_at: z.string().datetime(),
  scope: z.enum(['user', 'organisation', 'product_org', 'team', 'connection']),
  client_domain: reference,
  org_id: reference.optional(),
  team_id: reference.optional(),
  user_id: reference.optional(),
  connection_id: reference.optional(),
}).strict().superRefine((event, context) => {
  const required = event.scope === 'user' ? ['user_id'] as const
    : event.scope === 'team' ? ['org_id', 'team_id'] as const
      : event.scope === 'connection' ? ['org_id', 'connection_id'] as const
        : ['org_id'] as const
  for (const key of required) {
    if (!event[key]) context.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Scope is incomplete' })
  }
  const forbidden = event.scope === 'user' ? ['org_id', 'team_id', 'connection_id'] as const
    : event.scope === 'connection' ? ['team_id'] as const
      : event.scope === 'team' ? ['connection_id'] as const
        : ['team_id', 'connection_id'] as const
  for (const key of forbidden) {
    if (event[key]) context.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Scope is contradictory' })
  }
})
export type UoaRevocationEvent = z.infer<typeof UoaRevocationEventSchema>

export const UoaRevocationDeliverySchema = z.object({
  version: z.literal(1), audience: reference, event: UoaRevocationEventSchema,
}).strict()

export const UoaRevocationFeedSchema = z.object({
  ok: z.literal(true), version: z.literal(1),
  events: z.array(UoaRevocationEventSchema).max(200),
  next_cursor: z.string().min(1).max(4096), has_more: z.boolean(),
}).strict()
