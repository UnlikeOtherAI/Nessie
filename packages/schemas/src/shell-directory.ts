import { TeamDirectoryRecordSchema } from './team-directory.js'
import { z } from 'zod'
import { AgentMenuRecordSchema } from './saved-product-reads.js'
import { AgentRecordSchema, ChannelRecordSchema, ProjectRecordSchema } from './team-records.js'
import { FavoriteRecordSchema } from './directory-records.js'
import { PersonalAssistantStateResponseSchema } from './personal-assistant-state.js'

/** Display identity only; never instructions, tools or model configuration. */
export const AgentIdentityRecordSchema = AgentMenuRecordSchema.extend({
  visibility: AgentRecordSchema.shape.visibility,
  ownerUserId: AgentRecordSchema.shape.ownerUserId,
  homeChannelId: AgentRecordSchema.shape.homeChannelId,
  retired: z.boolean().default(false),
})
export type AgentIdentityRecord = z.infer<typeof AgentIdentityRecordSchema>

export const ShellDirectorySchema = z.object({
  channels: ChannelRecordSchema.array(),
  projects: ProjectRecordSchema.array(),
  teams: TeamDirectoryRecordSchema.array(),
  favorites: FavoriteRecordSchema.array(),
  personalAssistant: PersonalAssistantStateResponseSchema.nullable(),
  agentIdentities: AgentIdentityRecordSchema.array(),
})
