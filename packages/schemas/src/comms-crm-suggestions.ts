import { z } from 'zod'
import { CommsContactJobOriginSchema } from './comms-contact-jobs.js'

/** A review proposal, never a second CRM profile. The source message is its evidence. */
export const CommsCrmSuggestionSchema = z.object({
  id: z.string().uuid(),
  messageId: z.string().uuid(),
  kind: z.enum(['person', 'business', 'location', 'contact_point']),
  displayName: z.string(),
  companyName: z.string().nullable(),
  businessRecordId: z.string().nullable(),
  targetKind: z.enum(['person', 'business']).nullable().optional(),
  targetRecordId: z.string().nullable().optional(),
  targetDisplayName: z.string().nullable().optional(),
  sourceKind: z.enum(['message', 'cc']),
  sourceText: z.string().nullable(),
  values: z.record(z.unknown()),
  status: z.enum(['open', 'created', 'cancelled', 'unknown']),
  canAct: z.boolean(),
  canCancel: z.boolean(),
  actionReason: z.enum(['crm_not_configured', 'no_access', 'needs_name',
    'needs_target', 'unsupported', 'outcome_unknown', 'confirmation_pending', 'crm_changed',
    'identity_lookup_unavailable', 'identity_in_progress']).nullable(),
  canAlways: z.boolean(),
  autoCreateEnabled: z.boolean(),
  createdAutomatically: z.boolean(),
  confirmation: z.object({ message: z.string(), continuation: z.string() }).strict().optional(),
}).strict()
export type CommsCrmSuggestion = z.infer<typeof CommsCrmSuggestionSchema>

export const CommsCrmSuggestionListResponseSchema = z.object({
  suggestions: z.array(CommsCrmSuggestionSchema),
  reviewStatus: z.enum(['pending', 'done', 'deferred']),
}).strict()
export type CommsCrmSuggestionListResponse = z.infer<typeof CommsCrmSuggestionListResponseSchema>

export const CommsCrmSuggestionDecisionInputSchema = z.object({
  action: z.enum(['create', 'cancel', 'always']),
  name: z.string().trim().min(1).max(200).optional(),
  target: z.object({ kind: z.enum(['person', 'business']),
    provider: z.enum(['deepcrm', 'hubspot']), objectId: z.string().trim().min(1).max(200),
    recordId: z.string().trim().min(1).max(200) }).strict().optional(),
}).strict()
export const CommsCrmSuggestionConfirmInputSchema = z.object({
  continuation: z.string().min(1).max(100_000),
  confirmed: z.literal(true),
}).strict()
export const CommsCrmSuggestionReconcileInputSchema = z.object({
  recordId: z.string().trim().min(1).max(200),
}).strict()
export const CommsCrmSuggestionRetryInputSchema = z.object({
  messageId: z.string().uuid().optional(),
}).strict()
export const CommsCrmSuggestionDecisionResponseSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('done'), suggestion: CommsCrmSuggestionSchema }).strict(),
  z.object({ state: z.literal('confirmation'), suggestion: CommsCrmSuggestionSchema,
    message: z.string(), continuation: z.string() }).strict(),
])

export const COMMS_CRM_SUGGESTION_REVIEW_TOPIC = 'comms.crm-suggestion.review'
export const CommsCrmSuggestionReviewJobPayloadSchema = z.object({
  messageId: z.string().uuid(),
  origin: CommsContactJobOriginSchema.optional(),
  knownCard: z.object({
    displayName: z.string().max(300).nullable(),
    values: z.record(z.unknown()),
    redactedKeys: z.array(z.string()).max(200),
  }).strict().optional(),
  knownBusinessCard: z.object({
    displayName: z.string().max(300).nullable(), values: z.record(z.unknown()),
    redactedKeys: z.array(z.string()).max(200),
  }).strict().optional(),
  companyName: z.string().max(200).nullable().optional(),
  businessRecordId: z.string().max(200).nullable().optional(),
  contextProvided: z.boolean().optional(),
  reviewGeneration: z.string().uuid().optional(),
  force: z.boolean().optional(),
}).strict()
