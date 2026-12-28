import { z } from 'zod'
import { ClientTasksAgentActionSchema } from './client-tasks.js'
import { CodeReviewsAgentOperationSchema } from './code-review-tools.js'
import { ClientsManagementOperationSchema } from './clients-management.js'

import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import { CommsContactAssignInputSchema } from './comms-contacts.js'
import { ClientCalendarDateSchema } from './clients-opening-hours.js'
import { CommsCrmSuggestionDecisionInputSchema } from './comms-crm-suggestions.js'

const Uuid = z.string().uuid()

/** Worker-to-API request. The model cannot supply the actor, team, or request id. */
export const CommsContactAgentOperationSchema = z.discriminatedUnion('operation', [
  ClientsManagementOperationSchema,
  CodeReviewsAgentOperationSchema,
  ...ClientTasksAgentActionSchema.options,
  z.object({ operation: z.literal('identity_lookup'),
    identityId: Uuid.optional(), query: z.string().trim().min(1).max(200).optional() })
    .strict(),
  z.object({ operation: z.literal('crm_search'), kind: z.enum(['person', 'business', 'location']),
    query: z.string().trim().min(1).max(200) }).strict(),
  z.object({ operation: z.literal('assign'), contactId: Uuid, identityId: Uuid,
    assignment: CommsContactAssignInputSchema }).strict(),
  z.object({ operation: z.literal('affiliation_prepare'),
    provider: z.enum(['deepcrm', 'hubspot']), personId: z.string().min(1).max(200),
    businessId: z.string().min(1).max(200), locationId: z.string().min(1).max(200).optional() }).strict(),
  z.object({ operation: z.literal('affiliation_create'),
    provider: z.enum(['deepcrm', 'hubspot']), personId: z.string().min(1).max(200),
    businessId: z.string().min(1).max(200), authorityVersion: z.string().min(1),
    schemaVersion: z.string().min(1), name: z.string().trim().min(1).max(200).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    role: z.string().trim().min(1).max(200).optional(), locationId: z.string().min(1).max(200).optional(),
    startDate: ClientCalendarDateSchema.optional(), endDate: ClientCalendarDateSchema.optional() }).strict(),
  z.object({ operation: z.literal('affiliation_confirm'),
    provider: z.enum(['deepcrm', 'hubspot']), continuation: z.string().min(1).max(100_000) }).strict(),
  z.object({ operation: z.literal('suggestions_list'), conversationId: Uuid }).strict(),
  z.object({ operation: z.literal('suggestion_decide'), suggestionId: Uuid,
    decision: CommsCrmSuggestionDecisionInputSchema }).strict(),
  z.object({ operation: z.literal('suggestion_confirm'), suggestionId: Uuid,
    continuation: z.string().min(1).max(100_000) }).strict(),
]).superRefine((value, context) => {
  if (value.operation === 'identity_lookup' && !value.identityId && !value.query) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide an identityId or query.' })
  }
  if (value.operation === 'affiliation_create' && value.startDate && value.endDate
    && value.startDate > value.endDate) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'End date must follow start date.' })
  }
})
export type CommsContactAgentOperation = z.infer<typeof CommsContactAgentOperationSchema>

export const CommsContactAgentRequestSchema = z.object({
  agentId: Uuid,
  runId: Uuid,
  toolCallId: z.string().min(1).max(200).optional(),
  actorContext: AuthorizedActionContextSchema,
  action: CommsContactAgentOperationSchema,
}).strict()
export type CommsContactAgentRequest = z.infer<typeof CommsContactAgentRequestSchema>

export const COMMS_CONTACT_AGENT_INTERNAL_PATH = '/api/internal/comms/contact-identity'
