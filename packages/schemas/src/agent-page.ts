import { AgentStorePublicationSchema } from './agent-store-publish.js'
import { z } from 'zod'
import { AgentAvailabilityProjectionSchema } from '@nessie/executor-protocol'
import { AgentRecordSchema } from './team-records.js'
import { AgentDocumentsResponseSchema, AgentStatusResponseSchema } from './agent-activity.js'
import { AgentAttentionResponseSchema } from './agent-activity.js'
import { AgentMailboxRecordSchema } from './agent-email.js'
import { AgentModelFundingSchema } from './agent-model-funding.js'
import { CompositeRefusalSchema, validateCompositeOutcomes } from './composite.js'

export const AgentPublicationStandingSchema = AgentStorePublicationSchema.pick({
  publishable: true, notPublishableReason: true,
})

export const agentPageMemberSchemas = {
  documents: AgentDocumentsResponseSchema, attention: AgentAttentionResponseSchema,
  status: AgentStatusResponseSchema, availability: AgentAvailabilityProjectionSchema,
  mailbox: AgentMailboxRecordSchema, publicationStanding: AgentPublicationStandingSchema,
  funding: AgentModelFundingSchema,
} as const
export type AgentPageMembers = { [Key in keyof typeof agentPageMemberSchemas]:
  z.infer<typeof agentPageMemberSchemas[Key]> }
export const agentPageOptionalMembers = Object.keys(agentPageMemberSchemas) as (keyof AgentPageMembers)[]

export const AgentPageSchema = z.object({
  record: AgentRecordSchema,
  documents: AgentDocumentsResponseSchema.optional(), attention: AgentAttentionResponseSchema.optional(),
  status: AgentStatusResponseSchema.optional(), availability: AgentAvailabilityProjectionSchema.optional(),
  mailbox: AgentMailboxRecordSchema.optional(), publicationStanding: AgentPublicationStandingSchema.optional(),
  funding: AgentModelFundingSchema.optional(),
  refusals: z.object({ documents: CompositeRefusalSchema.optional(), attention: CompositeRefusalSchema.optional(),
    status: CompositeRefusalSchema.optional(), availability: CompositeRefusalSchema.optional(),
    mailbox: CompositeRefusalSchema.optional(), publicationStanding: CompositeRefusalSchema.optional(),
    funding: CompositeRefusalSchema.optional() }).strict().optional(),
}).superRefine((value, context) => validateCompositeOutcomes(value, agentPageOptionalMembers, context))
export type AgentPage = z.infer<typeof AgentPageSchema>

export const AgentPageLiveSchema = z.object({
  status: AgentStatusResponseSchema.optional(), availability: AgentAvailabilityProjectionSchema.optional(),
  refusals: z.object({ status: CompositeRefusalSchema.optional(),
    availability: CompositeRefusalSchema.optional() }).strict().optional(),
}).superRefine((value, context) => validateCompositeOutcomes(value, ['status', 'availability'], context))
