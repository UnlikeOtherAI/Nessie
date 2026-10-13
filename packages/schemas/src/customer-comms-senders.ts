import { z } from 'zod'
import { CommsConversationDetailSchema, CommsMessageSchema } from './customer-comms.js'

export const CommsSenderMessageSchema = CommsMessageSchema.extend({ conversationId: z.string().uuid() })
export const CommsSenderDetailSchema = z.object({
  identityId: z.string().uuid(),
  emailCount: z.number().int().nonnegative(),
  sources: z.array(CommsConversationDetailSchema.shape.conversation),
  messages: z.array(CommsSenderMessageSchema),
  nextCursor: z.string().optional(),
  replyTargets: z.array(z.object({ endpointId: z.string().uuid(),
    agent: z.object({ id: z.string().uuid(), name: z.string() }) })),
  activities: z.array(z.object({ threadId: z.string().uuid(), channelId: z.string().uuid() })),
})
export type CommsSenderDetail = z.infer<typeof CommsSenderDetailSchema>
export type CommsSenderMessage = z.infer<typeof CommsSenderMessageSchema>
export const CommsSenderRequestSchema = z.object({
  content: z.string().trim().min(1).max(10_000),
  clientMessageId: z.string().uuid(),
  selection: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('all') }).strict(),
    z.object({ kind: z.literal('selected'), messageIds: z.array(z.string().uuid()).min(1).max(200)
      .refine((ids) => new Set(ids).size === ids.length) }).strict(),
  ]),
  endpointId: z.string().uuid().optional(),
  agentEndpointId: z.string().uuid().optional(),
}).strict()
export const ClientsEmailReferenceSchema = z.object({
  conversationId: z.string().uuid(), streamId: z.string().uuid(), messageId: z.string().uuid(),
})
export const ClientsEmailRequestSchema = z.object({
  identityId: z.string().uuid(), agentEndpointId: z.string().uuid(), selectionKind: z.enum(['all', 'selected']), references: z.array(ClientsEmailReferenceSchema).min(1).max(200),
})
export type ClientsEmailRequest = z.infer<typeof ClientsEmailRequestSchema>
