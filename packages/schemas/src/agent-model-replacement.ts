import { z } from 'zod'

/** Server-authored recovery binding, never accepted by card_post or presented. */
export const AgentModelReplacementSchema = z.object({
  schemaVersion: z.literal(1),
  subscriptionId: z.string().uuid(),
  epoch: z.number().int().nonnegative(),
  ownerUserId: z.string().uuid(),
  provider: z.string().min(1),
  model: z.string().min(1),
}).strict()
export type AgentModelReplacement = z.infer<typeof AgentModelReplacementSchema>
