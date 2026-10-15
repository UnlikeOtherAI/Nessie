import { z } from 'zod'

import { AuthorizedActionContextSchema } from './access-context.js'
import { CommsContactAssignInputSchema } from './comms-contacts.js'

const Uuid = z.string().uuid()

/** Worker-to-API request. The model cannot supply the actor, team, or request id. */
export const CommsContactAgentOperationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('identity_lookup'),
    identityId: Uuid.optional(), query: z.string().trim().min(1).max(200).optional() })
    .strict(),
  z.object({ operation: z.literal('crm_search'), kind: z.enum(['person', 'business', 'location']),
    query: z.string().trim().min(1).max(200) }).strict(),
  z.object({ operation: z.literal('assign'), contactId: Uuid, identityId: Uuid,
    assignment: CommsContactAssignInputSchema }).strict(),
  z.object({ operation: z.literal('affiliation_prepare'),
    provider: z.enum(['deepcrm', 'hubspot']), personId: z.string().min(1).max(200),
    businessId: z.string().min(1).max(200) }).strict(),
  z.object({ operation: z.literal('affiliation_create'),
    provider: z.enum(['deepcrm', 'hubspot']), personId: z.string().min(1).max(200),
    businessId: z.string().min(1).max(200), authorityVersion: z.string().min(1),
    schemaVersion: z.string().min(1), title: z.string().trim().min(1).max(200).optional() }).strict(),
  z.object({ operation: z.literal('affiliation_confirm'),
    provider: z.enum(['deepcrm', 'hubspot']), continuation: z.string().min(1).max(100_000) }).strict(),
]).superRefine((value, context) => {
  if (value.operation === 'identity_lookup' && !value.identityId && !value.query) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide an identityId or query.' })
  }
})
export type CommsContactAgentOperation = z.infer<typeof CommsContactAgentOperationSchema>

export const CommsContactAgentRequestSchema = z.object({
  agentId: Uuid,
  runId: Uuid,
  actorContext: AuthorizedActionContextSchema,
  action: CommsContactAgentOperationSchema,
}).strict()
export type CommsContactAgentRequest = z.infer<typeof CommsContactAgentRequestSchema>

export const COMMS_CONTACT_AGENT_INTERNAL_PATH = '/api/internal/comms/contact-identity'
