import { z } from 'zod'
import { TaskIdSchema, UserIdSchema } from '@nessie/executor-protocol/ids'
import { TicketWorkStatusSchema } from './ticket-work.js'

/** Public attribution for a private worker; never an agent or work reference. */
export const DelegatedTicketOwnerSchema = z.object({
  userId: UserIdSchema,
  name: z.string().nullable(),
}).strict()
export type DelegatedTicketOwner = z.infer<typeof DelegatedTicketOwnerSchema>

export const DelegatedTicketWorkSchema = z.object({
  owner: DelegatedTicketOwnerSchema,
  status: TicketWorkStatusSchema,
}).strict()
export type DelegatedTicketWork = z.infer<typeof DelegatedTicketWorkSchema>

export const DelegatedTicketCardSchema = DelegatedTicketWorkSchema.extend({ taskId: TaskIdSchema }).strict()
export type DelegatedTicketCard = z.infer<typeof DelegatedTicketCardSchema>
