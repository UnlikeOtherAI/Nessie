import { z } from 'zod'

export const SyncInputSchema = z.object({ history: z.boolean() }).strict()
export const GrantInputSchema = z.object({
  role: z.enum(['responder', 'manager']),
}).strict()
export const RemoveGrantInputSchema = z.object({ remove: z.literal(true) }).strict()
export const MonitorInputSchema = z.object({ monitorUserId: z.string().uuid() }).strict()
export const ActivateInputSchema = z.object({
  priorSenderStoppedAt: z.string().datetime(),
  handoverReference: z.string().trim().min(8).max(500),
}).strict()
