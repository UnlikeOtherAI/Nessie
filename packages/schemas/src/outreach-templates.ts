import { z } from 'zod'

import { ClientLanguageTagSchema } from './comms-translation.js'
import { OutreachMergeFieldSchema, OutreachMergeValuesSchema } from './outreach-merge.js'
import {
  OUTREACH_BODY_LIMITS,
  OUTREACH_LIMITS,
  OutreachBatchStatusSchema,
  OutreachChannelSchema,
  OutreachPurposeSchema,
  type OutreachAudienceDefinition,
} from './outreach.js'

/**
 * Message templates and the agent tools over batches (docs/standards/outreach.md
 * → "Templates"). A template is the team's: every member reads it, channel
 * managers and organisation owners and admins write it.
 */

/** A WhatsApp variant's standing with the provider; SMS and email variants are `not_required`. */
export const OUTREACH_APPROVAL_STATES = [
  'not_required', 'draft', 'submitted', 'approved', 'rejected', 'paused', 'disabled',
] as const
export const OutreachApprovalStateSchema = z.enum(OUTREACH_APPROVAL_STATES)
export type OutreachApprovalState = z.infer<typeof OutreachApprovalStateSchema>

export const OUTREACH_PROVIDER_CATEGORIES = ['utility', 'marketing', 'authentication'] as const
export const OutreachProviderCategorySchema = z.enum(OUTREACH_PROVIDER_CATEGORIES)
export type OutreachProviderCategory = z.infer<typeof OutreachProviderCategorySchema>

export const MessageTemplateVariantSchema = z.object({
  id: z.string().uuid(),
  channel: OutreachChannelSchema,
  language: ClientLanguageTagSchema,
  subject: z.string().nullable(),
  body: z.string(),
  revision: z.number().int().positive(),
  approvalState: OutreachApprovalStateSchema,
  providerTemplateId: z.string().nullable(),
  providerCategory: OutreachProviderCategorySchema.nullable(),
  parameterOrder: z.array(z.string()),
  submittedAt: z.string().datetime().nullable(),
  decidedAt: z.string().datetime().nullable(),
  rejectionReason: z.string().nullable(),
  updatedAt: z.string().datetime(),
}).strict()
export type MessageTemplateVariant = z.infer<typeof MessageTemplateVariantSchema>

/** The newest wording per channel and language, plus the older approved wording still sending. */
export const currentTemplateVariants = <T extends {
  approvalState: string; channel: string; language: string; revision: number
}>(rows: readonly T[]): T[] => {
  const newest = new Set<string>()
  const approved = new Set<string>()
  const shown: T[] = []
  for (const row of [...rows].sort((left, right) => right.revision - left.revision)) {
    const key = `${row.channel}:${row.language}`
    if (!newest.has(key)) {
      newest.add(key)
      shown.push(row)
      if (row.approvalState === 'approved') approved.add(key)
    } else if (row.approvalState === 'approved' && !approved.has(key)) {
      approved.add(key)
      shown.push(row)
    }
  }
  return shown.sort((left, right) => left.channel.localeCompare(right.channel)
    || left.language.localeCompare(right.language) || right.revision - left.revision)
}

export const MessageTemplateSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  purpose: OutreachPurposeSchema,
  mergeFields: z.array(OutreachMergeFieldSchema),
  defaultLanguage: ClientLanguageTagSchema,
  archivedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  /** The newest revision of each channel × language, and an older approved one still sending. */
  variants: z.array(MessageTemplateVariantSchema),
}).strict()
export type MessageTemplate = z.infer<typeof MessageTemplateSchema>

const MergeFieldsSchema = z.array(OutreachMergeFieldSchema).max(OUTREACH_LIMITS.batchFields)
  .refine((fields) => new Set(fields.map((field) => field.key)).size === fields.length, 'Field keys must be unique.')

/** One wording; its length is checked against the channel's limit, and only email has a subject. */
export const MessageTemplateVariantWriteSchema = z.object({
  channel: OutreachChannelSchema,
  language: ClientLanguageTagSchema,
  subject: z.string().trim().min(1).max(OUTREACH_LIMITS.subjectCharacters).optional(),
  body: z.string().trim().min(1).max(OUTREACH_LIMITS.emailBodyCharacters),
}).strict().superRefine((variant, ctx) => {
  if (variant.body.length > OUTREACH_BODY_LIMITS[variant.channel]) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['body'],
      message: `At most ${OUTREACH_BODY_LIMITS[variant.channel]} characters.` })
  }
  if ((variant.channel === 'email') !== (variant.subject !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['subject'],
      message: variant.channel === 'email' ? 'An email needs a subject.' : 'Only an email has a subject.' })
  }
})
export type MessageTemplateVariantWrite = z.infer<typeof MessageTemplateVariantWriteSchema>

const TemplateNameSchema = z.string().trim().min(1).max(OUTREACH_LIMITS.nameCharacters)

export const MessageTemplateCreateSchema = z.object({
  name: TemplateNameSchema,
  purpose: OutreachPurposeSchema,
  mergeFields: MergeFieldsSchema.optional(),
  defaultLanguage: ClientLanguageTagSchema,
  variants: z.array(MessageTemplateVariantWriteSchema).max(60).optional(),
}).strict()
export type MessageTemplateCreate = z.infer<typeof MessageTemplateCreateSchema>

export const MessageTemplateUpdateSchema = z.object({
  name: TemplateNameSchema,
  purpose: OutreachPurposeSchema,
  mergeFields: MergeFieldsSchema,
  defaultLanguage: ClientLanguageTagSchema,
  archived: z.boolean(),
}).strict().partial().refine((patch) => Object.keys(patch).length > 0, 'Nothing to change.')
export type MessageTemplateUpdate = z.infer<typeof MessageTemplateUpdateSchema>

export const MessageTemplateListQuerySchema = z.object({
  channel: OutreachChannelSchema.optional(),
  includeArchived: z.coerce.boolean().optional(),
}).strict()
export type MessageTemplateListQuery = z.infer<typeof MessageTemplateListQuerySchema>

/** Translate variant: a channel's wording in another language, made from the template's own wording. */
export const MessageTemplateVariantTranslateSchema = z.object({
  channel: OutreachChannelSchema,
  language: ClientLanguageTagSchema,
}).strict()
export type MessageTemplateVariantTranslate = z.infer<typeof MessageTemplateVariantTranslateSchema>

/**
 * Submit for approval: the category the provider is asked to approve the
 * variant under, and the WhatsApp channel whose business account holds it —
 * needed only when the team has more than one.
 */
export const OutreachWhatsAppSubmitSchema = z.object({
  category: OutreachProviderCategorySchema,
  endpointId: z.string().uuid().optional(),
}).strict()
export type OutreachWhatsAppSubmit = z.infer<typeof OutreachWhatsAppSubmitSchema>

export const MessageTemplateResponseSchema = z.object({ template: MessageTemplateSchema }).strict()
export const MessageTemplateVariantResponseSchema = z.object({ variant: MessageTemplateVariantSchema }).strict()
export const MessageTemplatesResponseSchema = z.object({ templates: z.array(MessageTemplateSchema) }).strict()

/** The agent tools (docs/plans/2026-11-03-outreach-batches-and-templates.md §5). */
export const CLIENTS_BATCH_PROPOSE_TOOL_ID = 'clients_batch_propose'
export const CLIENTS_TEMPLATE_LIST_TOOL_ID = 'clients_template_list'

/** Who an agent's batch goes to, as the agent names them. Record ids are under the team's current CRM. */
export const ClientsBatchAudienceSchema = z.union([
  z.object({ listId: z.string().uuid() }).strict(),
  z.object({ recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(OUTREACH_LIMITS.audienceItems) })
    .strict(),
  z.object({ recipients: z.array(z.object({
    to: z.string().trim().min(3).max(320),
    name: z.string().trim().max(200).optional(),
    fields: OutreachMergeValuesSchema.optional(),
  }).strict()).min(1).max(OUTREACH_LIMITS.audienceItems) }).strict(),
])
export type ClientsBatchAudience = z.infer<typeof ClientsBatchAudienceSchema>

export const ClientsBatchProposeInputSchema = z.object({
  /** The channel it goes out from; absent, the conversation's own channel. */
  endpointId: z.string().uuid().optional(),
  purpose: OutreachPurposeSchema,
  name: TemplateNameSchema,
  templateId: z.string().uuid().optional(),
  subject: z.string().trim().max(OUTREACH_LIMITS.subjectCharacters).optional(),
  body: z.string().max(OUTREACH_LIMITS.emailBodyCharacters).optional(),
  sourceLanguage: ClientLanguageTagSchema.optional(),
  translate: z.boolean().optional(),
  audience: ClientsBatchAudienceSchema,
  /** Merge values every recipient shares. */
  fields: OutreachMergeValuesSchema.optional(),
  scheduledFor: z.string().datetime().optional(),
}).strict().refine((input) => Boolean(input.templateId) !== Boolean(input.body?.trim()),
  'Give a template or a message, not both.')
export type ClientsBatchProposeInput = z.infer<typeof ClientsBatchProposeInputSchema>

export const ClientsBatchProposeResultSchema = z.object({
  batchId: z.string().uuid(),
  status: OutreachBatchStatusSchema,
  /** Null when no person was live to read the audience: the approval card reviews it before Send. */
  recipients: z.number().int().nonnegative().nullable(),
}).strict()
export type ClientsBatchProposeResult = z.infer<typeof ClientsBatchProposeResultSchema>

export const ClientsTemplateListInputSchema = z.object({
  channel: OutreachChannelSchema.optional(),
  language: ClientLanguageTagSchema.optional(),
}).strict()
export type ClientsTemplateListInput = z.infer<typeof ClientsTemplateListInputSchema>

/** The agent's audience as a batch's definition, under the CRM the team uses now. */
export const outreachAudienceFromTool = (
  audience: ClientsBatchAudience,
  crmAuthorityId: string | null,
): OutreachAudienceDefinition | null => {
  if ('listId' in audience) return { kind: 'list', listId: audience.listId }
  if ('recipients' in audience) return { items: audience.recipients, kind: 'addresses' }
  if (!crmAuthorityId) return null
  return { kind: 'records',
    refs: audience.recordIds.map((providerRecordId) => ({ authorityId: crmAuthorityId, providerRecordId })) }
}
