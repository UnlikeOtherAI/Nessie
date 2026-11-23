import { z } from 'zod'

import { AgentIdSchema } from '@nessie/executor-protocol/ids'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

// A reaction as both realtime halves carry it: the thread stream
// (`realtime-sse.ts`) and the WebSocket (`realtime-ws.ts`). Kept apart from
// the stream's own events so the admin's start-up script, which parses every
// WebSocket event, does not carry the chat-streaming schemas with it.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

export const MessageReactionRecordSchema = z.object({
  id: NonEmptyStringSchema,
  messageId: NonEmptyStringSchema,
  agentId: NonEmptyStringSchema.nullish(),
  onBehalfOfUserId: z.string().uuid().nullish(),
  userId: z.string().uuid().nullish(),
  emoji: z.string(),
  createdAt: TimestampSchema,
})
export type MessageReactionRecord = z.infer<typeof MessageReactionRecordSchema>

export const MessageReactionEventSchema = z.object({
  messageId: NonEmptyStringSchema,
  agentId: AgentIdSchema.optional(),
  userId: z.string().uuid().optional(),
  onBehalfOfUserId: z.string().uuid().optional(),
  emoji: z.string(),
  // Older durable events have no mutation and require a fresh authorized read.
  mutation: z.object({
    operation: z.enum(['upsert', 'remove']),
    reaction: MessageReactionRecordSchema,
  }).optional(),
})
export type MessageReactionEvent = z.infer<typeof MessageReactionEventSchema>
