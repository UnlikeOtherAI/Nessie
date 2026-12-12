import { z } from 'zod'

import { PaginationMetaSchema } from '@nessie/executor-protocol/api'
import { ClientLanguageTagSchema } from './comms-translation.js'
import { UiLanguageSchema } from './identity.js'
import { OutreachMergeValuesSchema } from './outreach-merge.js'

export * from './outreach-merge.js'

/**
 * Clients › Outreach: the contract between the admin, the API, the worker and
 * the agent tools (docs/standards/outreach.md).
 *
 * A batch is one message to one audience on one Clients channel, approved once
 * by a person and delivered as one ordinary Clients conversation message per
 * recipient. The people are the CRM's: a recipient row is the delivery record
 * of who it was sent to, never a contact.
 */

export const OUTREACH_CHANNELS = ['sms', 'email', 'whatsapp'] as const
export const OutreachChannelSchema = z.enum(OUTREACH_CHANNELS)
export type OutreachChannel = z.infer<typeof OutreachChannelSchema>

/** The compliance switch: marketing honours consent, service only the hard stops. */
export const OUTREACH_PURPOSES = ['marketing', 'service'] as const
export const OutreachPurposeSchema = z.enum(OUTREACH_PURPOSES)
export type OutreachPurpose = z.infer<typeof OutreachPurposeSchema>

export const OUTREACH_BATCH_STATUSES = [
  'draft', 'proposed', 'approved', 'sending', 'paused', 'sent', 'cancelled', 'rejected',
] as const
export const OutreachBatchStatusSchema = z.enum(OUTREACH_BATCH_STATUSES)
export type OutreachBatchStatus = z.infer<typeof OutreachBatchStatusSchema>

export const OUTREACH_RECIPIENT_STATES = ['pending', 'sending', 'sent', 'unknown', 'failed', 'skipped'] as const
export const OutreachRecipientStateSchema = z.enum(OUTREACH_RECIPIENT_STATES)
export type OutreachRecipientState = z.infer<typeof OutreachRecipientStateSchema>

/**
 * Why a recipient row was settled without a send. The audience pass counts
 * the same reasons without writing a row (`OutreachSkippedSchema`); these are
 * the ones found later, at admission or as the row was claimed.
 */
export const OUTREACH_SKIP_REASONS = [
  'opted_out', 'declined', 'not_confirmed', 'no_address', 'duplicate', 'restricted', 'too_recent',
  'no_approved_template', 'missing_field', 'suppressed', 'cancelled',
] as const
export const OutreachSkipReasonSchema = z.enum(OUTREACH_SKIP_REASONS)
export type OutreachSkipReason = z.infer<typeof OutreachSkipReasonSchema>

/**
 * Why sending stopped. `providerLimit` and `senderUnavailable` resume by
 * themselves when `until` passes; `credits` and `authorization` wait for a
 * person to press Resume.
 */
export const OUTREACH_PAUSE_REASONS = ['providerLimit', 'senderUnavailable', 'credits', 'authorization'] as const
export const OutreachPauseReasonSchema = z.enum(OUTREACH_PAUSE_REASONS)
export type OutreachPauseReason = z.infer<typeof OutreachPauseReasonSchema>

/** Messages per minute per batch; email batches do not share the newsletter's budget. */
export const OUTREACH_PACING = { email: 20, sms: 20, whatsapp: 60 } as const satisfies Record<OutreachChannel, number>

export const OUTREACH_LIMITS = {
  /** A claim older than this belongs to a worker that is gone; inside the queue's five-minute lock. */
  staleClaimMs: 4 * 60_000,
  /** How long a batch whose sender refused waits before it is looked at again. */
  senderRetryMs: 10 * 60_000,
  /** An address an outreach message reached this recently is not sent another. */
  recentGuardMs: 24 * 60 * 60_000,
  defaultMaxRecipientsPerBatch: 500,
  maxRecipientsPerBatchCeiling: 10_000,
  nameCharacters: 120,
  subjectCharacters: 200,
  smsBodyCharacters: 1_600,
  emailBodyCharacters: 20_000,
  whatsappBodyCharacters: 1_024,
  optOutLineCharacters: 160,
  audienceItems: 10_000,
  batchFields: 20,
} as const

export const OUTREACH_BODY_LIMITS: Record<OutreachChannel, number> = {
  email: OUTREACH_LIMITS.emailBodyCharacters,
  sms: OUTREACH_LIMITS.smsBodyCharacters,
  whatsapp: OUTREACH_LIMITS.whatsappBodyCharacters,
}

/** A CRM record by reference, under the CRM the team uses. */
export const OutreachRecordRefSchema = z.object({
  authorityId: z.string().uuid(),
  providerRecordId: z.string().trim().min(1).max(200),
}).strict()
export type OutreachRecordRef = z.infer<typeof OutreachRecordRefSchema>

/** Somebody the batch names directly by number or email, with their own merge values. */
export const OutreachAddressItemSchema = z.object({
  to: z.string().trim().min(3).max(320),
  name: z.string().trim().max(200).optional(),
  fields: OutreachMergeValuesSchema.optional(),
}).strict()
export type OutreachAddressItem = z.infer<typeof OutreachAddressItemSchema>

/** Who a batch goes to, as it was asked for; the recipient rows are who it reaches. */
export const OutreachAudienceDefinitionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list'), listId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('records'),
    refs: z.array(OutreachRecordRefSchema).min(1).max(OUTREACH_LIMITS.audienceItems) }).strict(),
  z.object({ kind: z.literal('addresses'),
    items: z.array(OutreachAddressItemSchema).min(1).max(OUTREACH_LIMITS.audienceItems) }).strict(),
])
export type OutreachAudienceDefinition = z.infer<typeof OutreachAudienceDefinitionSchema>

const count = z.number().int().nonnegative().default(0)

/** The people the audience pass did not make recipients, and why. */
export const OutreachSkippedSchema = z.object({
  /** STOP on this number, or a provider opt-out. */
  optedOut: count,
  /** Marketing to somebody whose CRM consent is declined. */
  declined: count,
  /** Marketing to somebody whose consent the CRM has not confirmed. */
  notConfirmed: count,
  noAddress: count,
  duplicate: count,
  /** The CRM would not show the record to the person reading the audience. */
  restricted: count,
  /** An outreach message reached the address in the last 24 hours. */
  tooRecent: count,
  /** WhatsApp, and their language has no approved template. */
  noApprovedTemplate: count,
  /** The message names a field their row has no value for. */
  missingField: count,
  /** The address unsubscribed from the team's email, or its mail bounced for good. */
  suppressed: count,
}).strict()
export type OutreachSkipped = z.infer<typeof OutreachSkippedSchema>

export const emptyOutreachSkipped = (): OutreachSkipped => ({ declined: 0, duplicate: 0, missingField: 0,
  noAddress: 0, noApprovedTemplate: 0, notConfirmed: 0, optedOut: 0, restricted: 0, suppressed: 0, tooRecent: 0 })

/** How far the audience has been worked out; the caller asks again until `state` is `ready`. */
export const OutreachAudienceSchema = z.object({
  looked: z.number().int().nonnegative(),
  recipients: z.number().int().nonnegative(),
  skipped: OutreachSkippedSchema,
  state: z.enum(['none', 'resolving', 'ready']),
  total: z.number().int().nonnegative(),
}).strict()
export type OutreachAudience = z.infer<typeof OutreachAudienceSchema>

/** What the card and the review dialog say it will cost; the charge itself is per message. */
export const OutreachEstimateSchema = z.object({
  recipients: z.number().int().nonnegative(),
  /** SMS segments across every recipient; null for email and WhatsApp. */
  segments: z.number().int().nonnegative().nullable(),
  /** The customer price of the segments; null when no quote was available or nothing is charged. */
  credits: z.number().nonnegative().nullable(),
  currency: z.string().min(1).max(12).nullable(),
  /** Languages translated for this batch, charged to the team's AI credits. */
  translations: z.number().int().nonnegative(),
  byCountry: z.array(z.object({
    country: z.string().min(2).max(3),
    recipients: z.number().int().nonnegative(),
    segments: z.number().int().nonnegative(),
    credits: z.number().nonnegative().nullable(),
  }).strict()),
}).strict()
export type OutreachEstimate = z.infer<typeof OutreachEstimateSchema>

/** One language's text as the approver sees it, merge fields unmerged. */
export const OutreachRenderingSchema = z.object({
  language: ClientLanguageTagSchema,
  subject: z.string().nullable(),
  body: z.string(),
  /** Whether it was made from the batch as it stands; a stale rendering is made again before Send. */
  current: z.boolean(),
}).strict()
export type OutreachRendering = z.infer<typeof OutreachRenderingSchema>

export const OutreachBatchCountsSchema = z.object({
  recipients: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** Handed to the provider and no answer came back: never sent again. */
  unknown: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  replied: z.number().int().nonnegative(),
}).strict()
export type OutreachBatchCounts = z.infer<typeof OutreachBatchCountsSchema>

export const OutreachBatchSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  channel: OutreachChannelSchema,
  purpose: OutreachPurposeSchema,
  status: OutreachBatchStatusSchema,
  /** Null when the channel left the team. */
  endpoint: z.object({ address: z.string(), id: z.string().uuid(), label: z.string() }).strict().nullable(),
  templateId: z.string().uuid().nullable(),
  sourceLanguage: ClientLanguageTagSchema,
  translate: z.boolean(),
  revision: z.number().int().nonnegative(),
  scheduledFor: z.string().datetime().nullable(),
  counts: OutreachBatchCountsSchema,
  paused: z.object({ reason: OutreachPauseReasonSchema, until: z.string().datetime().nullable() }).strict().nullable(),
  cancelRequested: z.boolean(),
  proposedByAgentId: z.string().uuid().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  sentAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
}).strict()
export type OutreachBatchSummary = z.infer<typeof OutreachBatchSummarySchema>

export const OutreachBatchSchema = OutreachBatchSummarySchema.extend({
  subject: z.string().nullable(),
  body: z.string(),
  fields: OutreachMergeValuesSchema,
  audience: OutreachAudienceDefinitionSchema,
  audienceProgress: OutreachAudienceSchema,
  renderings: z.array(OutreachRenderingSchema),
  estimate: OutreachEstimateSchema.nullable(),
  approvalId: z.string().uuid().nullable(),
}).strict()
export type OutreachBatch = z.infer<typeof OutreachBatchSchema>

const NameSchema = z.string().trim().min(1).max(OUTREACH_LIMITS.nameCharacters)
const SubjectSchema = z.string().trim().max(OUTREACH_LIMITS.subjectCharacters)
const BodySchema = z.string().max(OUTREACH_LIMITS.emailBodyCharacters)
const FieldsSchema = OutreachMergeValuesSchema.refine((fields) =>
  Object.keys(fields).length <= OUTREACH_LIMITS.batchFields, 'Too many fields.')

/** A person's new batch, a draft until they review and send it. One of `templateId` and `body`. */
export const OutreachBatchCreateSchema = z.object({
  name: NameSchema,
  endpointId: z.string().uuid(),
  purpose: OutreachPurposeSchema,
  templateId: z.string().uuid().optional(),
  subject: SubjectSchema.optional(),
  body: BodySchema.optional(),
  sourceLanguage: ClientLanguageTagSchema.optional(),
  translate: z.boolean().optional(),
  audience: OutreachAudienceDefinitionSchema,
  fields: FieldsSchema.optional(),
  scheduledFor: z.string().datetime().optional(),
}).strict().refine((input) => Boolean(input.templateId) !== Boolean(input.body?.trim()),
  'Give a template or a message, not both.')
export type OutreachBatchCreate = z.infer<typeof OutreachBatchCreateSchema>

/** A draft's own fields; any change to the wording or the audience starts its review over. */
export const OutreachBatchUpdateSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  name: NameSchema.optional(),
  purpose: OutreachPurposeSchema.optional(),
  templateId: z.string().uuid().nullable().optional(),
  subject: SubjectSchema.nullable().optional(),
  body: BodySchema.optional(),
  sourceLanguage: ClientLanguageTagSchema.optional(),
  translate: z.boolean().optional(),
  audience: OutreachAudienceDefinitionSchema.optional(),
  fields: FieldsSchema.optional(),
  scheduledFor: z.string().datetime().nullable().optional(),
}).strict().refine((patch) => Object.keys(patch).length > 1, 'Nothing to change.')
export type OutreachBatchUpdate = z.infer<typeof OutreachBatchUpdateSchema>

/** Review: work out the audience as the caller, a slice a request, then render and price it. */
export const OutreachBatchReviewSchema = z.object({
  /** Start over: the list or its people changed since the last look. */
  restart: z.boolean().optional(),
}).strict()
export type OutreachBatchReview = z.infer<typeof OutreachBatchReviewSchema>

/** A person's own Send of the batch they reviewed, at the revision they saw. */
export const OutreachBatchSendSchema = z.object({ expectedRevision: z.number().int().nonnegative() }).strict()
export type OutreachBatchSend = z.infer<typeof OutreachBatchSendSchema>

export const OutreachBatchCancelSchema = z.object({}).strict()
export const OutreachBatchResumeSchema = z.object({}).strict()

export const OutreachBatchListQuerySchema = z.object({
  status: OutreachBatchStatusSchema.optional(),
  /** The batches that opened or carried a message in this conversation: its header's "Sent in" chip. */
  conversationId: z.string().uuid().optional(),
  /** The batches that reached this CRM record, under the CRM the team uses: its record page. */
  recordId: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict()
export type OutreachBatchListQuery = z.infer<typeof OutreachBatchListQuerySchema>

export const OutreachBatchPageSchema = z.object({
  meta: PaginationMetaSchema,
  rows: z.array(OutreachBatchSummarySchema),
}).strict()
export type OutreachBatchPage = z.infer<typeof OutreachBatchPageSchema>

export const OutreachRecipientSchema = z.object({
  id: z.string().uuid(),
  address: z.string(),
  name: z.string(),
  language: ClientLanguageTagSchema,
  state: OutreachRecipientStateSchema,
  skipReason: OutreachSkipReasonSchema.nullable(),
  /** A provider's refusal code, or an outreach failure code; the admin words each. */
  failure: z.string().nullable(),
  sentAt: z.string().datetime().nullable(),
  conversationId: z.string().uuid().nullable(),
  messageId: z.string().uuid().nullable(),
  record: OutreachRecordRefSchema.nullable(),
  contactId: z.string().uuid().nullable(),
}).strict()
export type OutreachRecipient = z.infer<typeof OutreachRecipientSchema>

export const OutreachRecipientQuerySchema = z.object({
  state: OutreachRecipientStateSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(200).optional(),
}).strict()
export type OutreachRecipientQuery = z.infer<typeof OutreachRecipientQuerySchema>

export const OutreachRecipientPageSchema = z.object({
  meta: PaginationMetaSchema,
  rows: z.array(OutreachRecipientSchema),
}).strict()
export type OutreachRecipientPage = z.infer<typeof OutreachRecipientPageSchema>

/** What every batch of a team shares. */
export const OutreachSettingsSchema = z.object({
  maxRecipientsPerBatch: z.number().int().min(1).max(OUTREACH_LIMITS.maxRecipientsPerBatchCeiling),
  /** Language tag → the team's own opt-out line; a language without one uses Nessie's. */
  smsOptOutLine: z.record(ClientLanguageTagSchema,
    z.string().trim().min(1).max(OUTREACH_LIMITS.optOutLineCharacters)),
}).strict()
export type OutreachSettings = z.infer<typeof OutreachSettingsSchema>

export const OutreachSettingsUpdateSchema = OutreachSettingsSchema.partial()
  .refine((patch) => Object.keys(patch).length > 0, 'Nothing to change.')
export type OutreachSettingsUpdate = z.infer<typeof OutreachSettingsUpdateSchema>

/** The codes a refusal carries; the admin and the agent tools map each to their own words. */
export const OUTREACH_ERROR_CODES = [
  'OUTREACH_BATCH_NOT_FOUND',
  'OUTREACH_NOT_EDITABLE',
  'OUTREACH_REVISION_CONFLICT',
  'OUTREACH_CHANNEL_UNSUPPORTED',
  'OUTREACH_SENDER_UNAVAILABLE',
  'OUTREACH_TEMPLATE_NOT_FOUND',
  /** A WhatsApp batch is sent as an approved template, never as free text. */
  'OUTREACH_TEMPLATE_REQUIRED',
  'OUTREACH_TEMPLATE_NAME_TAKEN',
  'OUTREACH_VARIANT_NOT_FOUND',
  'OUTREACH_VARIANT_NOT_SUBMITTABLE',
  /** This deployment has no WhatsApp provider set up, so nothing can be submitted for approval. */
  'OUTREACH_WHATSAPP_UNAVAILABLE',
  /** The provider would not take the template; the variant stays a draft. */
  'OUTREACH_WHATSAPP_SUBMIT_FAILED',
  'OUTREACH_BODY_TOO_LONG',
  /** A `{{…}}` that is not a field key, or a key the template does not declare. */
  'OUTREACH_MERGE_FIELD_INVALID',
  /** A translation dropped or invented a merge field; nothing was stored. */
  'OUTREACH_TRANSLATION_FIELDS_CHANGED',
  /** The batch asks to translate and the team has no translation set up. */
  'OUTREACH_TRANSLATION_UNAVAILABLE',
  'OUTREACH_AUDIENCE_NOT_READY',
  'OUTREACH_AUDIENCE_TOO_LARGE',
  'OUTREACH_NOBODY_TO_SEND_TO',
  /** The text a person would approve was not made from the batch as it stands. */
  'OUTREACH_RENDERING_STALE',
  'OUTREACH_SCHEDULE_IN_PAST',
  'OUTREACH_NOT_SENDABLE',
  'OUTREACH_NOT_CANCELLABLE',
  'OUTREACH_NOT_RESUMABLE',
  /** The person's sign-in could not authorize this send. */
  'OUTREACH_NOT_AUTHORIZED',
] as const
export type OutreachErrorCode = (typeof OUTREACH_ERROR_CODES)[number]

/** The worker job that sends a batch's next minute (docs/standards/outreach.md → "Delivery"). */
export const OUTREACH_SEND_TOPIC = 'outreach.send'
export const OutreachSendJobSchema = z.object({
  batchId: z.string().uuid(),
  authorityEpochId: z.string().uuid(),
}).strict()
export type OutreachSendJob = z.infer<typeof OutreachSendJobSchema>

/**
 * The `clients.batch.send` approval's context: the batch its Send admits, in
 * the team it belongs to. The effect admits it as the person who pressed.
 */
export const OutreachBatchApprovalContextSchema = z.object({
  batchId: z.string().uuid(),
  teamId: z.string().uuid(),
  reviewedRevision: z.number().int().positive().optional(),
})
export type OutreachBatchApprovalContext = z.infer<typeof OutreachBatchApprovalContextSchema>

/** What the batch list and a single batch answer with. */
export const OutreachBatchResponseSchema = z.object({ batch: OutreachBatchSchema }).strict()

/** The language the card and the review dialog are worded in. */
export const OutreachPreviewRequestSchema = z.object({ language: UiLanguageSchema }).strict()
