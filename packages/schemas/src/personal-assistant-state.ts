import { z } from 'zod'

import { ChannelIdSchema, ThreadIdSchema } from '@nessie/executor-protocol/ids'
import { PersonalAssistantConfigSummarySchema } from './jobs.js'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { AgentRecordSchema, ChannelRecordSchema } from './team-records.js'

/**
 * A container thread as the API names it: which room it is in and its title.
 * Shared for the same reason as `PersonalAssistantStateResponseSchema` below.
 */
export const ThreadRecordSchema = z.object({
  id: ThreadIdSchema,
  channelId: ChannelIdSchema,
  title: z.string(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema.optional(),
})

/**
 * `GET /api/v1/messaging/personal-assistant`: the reader's assistant and its DM. Shared
 * because the admin validates the copy it saves for its next start against it
 * (`read-cache-policy.ts`) — the sidebar's Personal Assistant row and its
 * conversations hang off this agent.
 */
export const PersonalAssistantStateResponseSchema = z.object({
  agent: AgentRecordSchema.nullable(),
  channel: ChannelRecordSchema.nullable(),
  instance: z.null().optional(),
  thread: ThreadRecordSchema.nullable().optional(),
  configSummary: PersonalAssistantConfigSummarySchema.optional(),
})
