import { CompositeRefusalSchema, validateCompositeOutcomes } from './composite.js'
import { TeamDirectoryRecordSchema } from './team-directory.js'
import { z } from 'zod'
import { AgentMenuRecordSchema } from './saved-product-reads.js'
import { AgentRecordSchema, ChannelRecordSchema, ProjectRecordSchema } from './team-records.js'
import { IntegratedProductResponseSchema } from './integrations.js'
import { UserRecordSchema, FavoriteRecordSchema } from './directory-records.js'
import { PersonalAssistantStateResponseSchema } from './personal-assistant-state.js'

/** Display identity only; never instructions, tools or model configuration. */
export const AgentIdentityRecordSchema = AgentMenuRecordSchema.extend({
  visibility: AgentRecordSchema.shape.visibility,
  ownerUserId: AgentRecordSchema.shape.ownerUserId,
  homeChannelId: AgentRecordSchema.shape.homeChannelId,
  retired: z.boolean().default(false),
})
export type AgentIdentityRecord = z.infer<typeof AgentIdentityRecordSchema>

export const ShellDirectoryMembersSchema = z.object({
  people: UserRecordSchema.array(),
  products: IntegratedProductResponseSchema.array(),
  retiredAgentIds: z.string().uuid().array(),
  channels: ChannelRecordSchema.array(),
  projects: ProjectRecordSchema.array(),
  teams: TeamDirectoryRecordSchema.array(),
  favorites: FavoriteRecordSchema.array(),
  personalAssistant: PersonalAssistantStateResponseSchema.nullable(),
  agentIdentities: AgentIdentityRecordSchema.array(),
})

export const ShellDirectorySchema = ShellDirectoryMembersSchema.partial().extend({
  refusals: z.record(CompositeRefusalSchema),
}).superRefine((value, context) => validateCompositeOutcomes(value,
  Object.keys(ShellDirectoryMembersSchema.shape), context))
