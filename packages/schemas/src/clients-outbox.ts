import { z } from 'zod'

export const CLIENTS_OUTBOX_TOOL_ID = 'clients_outbox'
export const OutboxViewSchema = z.enum(['to_review', 'with_agent', 'sent', 'skipped'])
export const OutboxChannelSchema = z.enum(['email', 'sms', 'whatsapp'])
export const OutboxMessageSchema = z.object({
  body: z.string().trim().min(1).max(50_000), subject: z.string().trim().max(998).optional(),
}).strict()

// Evidence is a reference, never executable markup or a copied document.
export const OutboxEvidenceSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(['conversation', 'dashboard', 'document', 'file', 'link', 'record', 'research']),
  title: z.string().trim().min(1).max(300), detail: z.string().max(500).optional(),
  href: z.string().max(2048).refine(value => {
    if (value.startsWith('/') && !value.startsWith('//') && !/[\\\s]/u.test(value)) return true
    try { return ['https:', 'http:'].includes(new URL(value).protocol) } catch { return false }
  }, 'Use a Nessie path or an HTTP(S) URL'),
  external: z.boolean().optional(), available: z.boolean().optional(),
  resourceId: z.string().uuid().optional(),
}).strict()
export const OutboxFindingSchema = z.object({
  evidenceId: z.string().max(100).optional(), text: z.string().trim().min(1).max(2000),
}).strict()
export const OutboxRecipientSchema = z.object({
  address: z.string().trim().min(1).max(320), name: z.string().trim().min(1).max(200),
  business: z.string().max(200).optional(), role: z.string().max(200).optional(),
}).strict()
export const OutboxPreparedItemSchema = z.object({
  // Stable within the request. Replaying a tool call cannot create another recipient.
  key: z.string().trim().min(1).max(100), endpointId: z.string().uuid(),
  recipient: OutboxRecipientSchema, message: OutboxMessageSchema,
  reason: z.string().trim().min(1).max(5000), findings: z.array(OutboxFindingSchema).max(50),
  evidence: z.array(OutboxEvidenceSchema).max(50),
}).strict().superRefine((item, ctx) => {
  const ids = new Set(item.evidence.map(entry => entry.id))
  if (ids.size !== item.evidence.length || item.findings.some(f => f.evidenceId && !ids.has(f.evidenceId))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Evidence IDs must be unique and findings must name them' })
  }
})
export const OutboxRevisionSchema = z.object({ expectedRevision: z.number().int().nonnegative() }).strict()
export const OutboxEditSchema = OutboxRevisionSchema.extend({ message: OutboxMessageSchema }).strict()
export const OutboxSendBackSchema = OutboxRevisionSchema.extend({
  note: z.string().trim().min(1).max(5000), everyWaiting: z.boolean().default(false),
}).strict()
export const OutboxRewriteItemSchema = z.object({
  itemId: z.string().uuid(), expectedRevision: z.number().int().nonnegative(),
  message: OutboxMessageSchema, reason: z.string().trim().min(1).max(5000),
  findings: z.array(OutboxFindingSchema).max(50), evidence: z.array(OutboxEvidenceSchema).max(50),
}).strict()
export const ClientsOutboxInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('prepare'), title: z.string().trim().min(1).max(200),
    requestId: z.string().uuid().optional(), items: z.array(OutboxPreparedItemSchema).min(1).max(100) }).strict(),
  z.object({ action: z.literal('read'), requestId: z.string().uuid(), cursor: z.string().uuid().optional() }).strict(),
  z.object({ action: z.literal('rewrite'), items: z.array(OutboxRewriteItemSchema).min(1).max(100)
    .refine(items => new Set(items.map(item => item.itemId)).size === items.length, 'Use each item once') }).strict(),
])

const Decision = z.object({ at: z.string().datetime(), by: z.string() })
export const OutboxItemSchema = z.object({
  id: z.string().uuid(), requestId: z.string().uuid(), revision: z.number().int().nonnegative(),
  requestWaiting: z.number().int().nonnegative(),
  channel: OutboxChannelSchema, status: OutboxViewSchema,
  recipient: OutboxRecipientSchema.extend({ seed: z.string() }),
  agent: z.object({ id: z.string(), name: z.string() }), from: z.string(), preparedAt: z.string().datetime(),
  reason: z.string(), findings: z.array(OutboxFindingSchema), evidence: z.array(OutboxEvidenceSchema),
  message: OutboxMessageSchema, agentMessage: OutboxMessageSchema,
  sentBack: Decision.extend({ note: z.string() }).optional(),
  sent: Decision.extend({ conversationHref: z.string().optional() }).optional(), skipped: Decision.optional(),
  permissions: z.object({ canReview: z.boolean(), canSend: z.boolean() }),
  delivery: z.object({ state: z.enum(['sending', 'delivery_unknown', 'failed']),
    code: z.string().nullable(), conversationHref: z.string().optional() }).optional(),
  rewriteFailed: z.boolean(),
})
export const OutboxRequestSchema = z.object({ id: z.string().uuid(), title: z.string(), agentName: z.string(),
  waiting: z.number().int().nonnegative() })
export const OutboxSummarySchema = z.object({
  counts: z.object({ to_review: z.number(), with_agent: z.number(), sent: z.number(), skipped: z.number() }),
  requests: z.array(OutboxRequestSchema),
})
export const OutboxPageSchema = z.object({ items: z.array(OutboxItemSchema),
  requests: z.array(OutboxRequestSchema), nextCursor: z.string().uuid().nullable(),
  total: z.number(), hasAny: z.boolean() })
export const OutboxListQuerySchema = z.object({
  view: OutboxViewSchema.default('to_review'), request: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(), cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict()

export type OutboxItemRecord = z.infer<typeof OutboxItemSchema>
export type OutboxPreparedItem = z.infer<typeof OutboxPreparedItemSchema>
