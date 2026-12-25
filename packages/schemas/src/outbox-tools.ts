import { z } from 'zod'

import { SalesStageSchema } from './sales-lifecycle.js'
import { OUTBOX_LIMITS, OutboxEvidenceSchema, OutboxFindingSchema, OutboxViewSchema } from './outbox.js'

/**
 * The agent tools that fill and refill the Outbox
 * (docs/standards/clients-outbox.md → "Agent tools"). Preparing sends nothing:
 * every message waits for a person. A send tool such as `clients_text` or
 * `clients_reply` is the other path, for when the person asked to send.
 */

export const CLIENTS_MESSAGE_PREPARE_TOOL_ID = 'clients_message_prepare'
export const CLIENTS_MESSAGE_REVISE_TOOL_ID = 'clients_message_revise'
export const CLIENTS_OUTBOX_READ_TOOL_ID = 'clients_outbox_read'

const text = (max: number) => z.string().trim().min(1).max(max)

export const OutboxPreparedMessageSchema = z.object({
  intentId: text(128).optional(),
  inReplyToMessageId: z.string().uuid().optional(),
  replacesItemId: z.string().uuid().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  to: z.object({
    /** An email address, or a mobile number in international form. */
    address: text(OUTBOX_LIMITS.addressCharacters),
    name: text(OUTBOX_LIMITS.nameCharacters),
    business: text(OUTBOX_LIMITS.businessCharacters).optional(),
    role: text(OUTBOX_LIMITS.roleCharacters).optional(),
  }).strict(),
  /** Email only. */
  subject: z.string().trim().max(OUTBOX_LIMITS.subjectCharacters).optional(),
  body: text(OUTBOX_LIMITS.emailBodyCharacters),
  /** Why this person, and why now, in the agent's own words. */
  reason: text(OUTBOX_LIMITS.reasonCharacters),
  findings: z.array(OutboxFindingSchema).max(OUTBOX_LIMITS.findings).optional(),
  evidence: z.array(OutboxEvidenceSchema).max(OUTBOX_LIMITS.evidence).optional(),
  /** When the agent suggests it should go; the reviewer decides. */
  sendAt: z.string().datetime({ offset: true }).optional(),
}).strict().refine(m => Boolean(m.replacesItemId) === (m.expectedRevision !== undefined)
  && !(m.replacesItemId && (m.intentId || m.inReplyToMessageId)),
  'Replacing a draft needs replacesItemId and expectedRevision and keeps its original intent')
export type OutboxPreparedMessage = z.infer<typeof OutboxPreparedMessageSchema>

export const ClientsMessagePrepareInputSchema = z.object({
  /** The SMS or email channel the messages would leave from; needed when the agent is on several. */
  planningToken: text(128).optional(),
  firstContactOnly: z.boolean().optional(),
  idempotencyKey: text(128).optional(),
  endpointId: z.string().uuid().optional(),
  privateFrom: z.string().trim().email().max(OUTBOX_LIMITS.addressCharacters).optional(),
  /** A request this agent already started, to add to it. */
  requestId: z.string().uuid().optional(),
  /** What the person asked for, in a few words, when starting a request: "Pubs within ten miles". */
  request: text(OUTBOX_LIMITS.titleCharacters).optional(),
  messages: z.array(OutboxPreparedMessageSchema).min(1).max(OUTBOX_LIMITS.itemsPerPrepare),
}).strict().refine((input) => Boolean(input.requestId) !== Boolean(input.request),
  { message: 'Give either request (to start one) or requestId (to add to one), not both', path: ['request'] })
  .refine(input => !input.messages.some(m => m.replacesItemId) || Boolean(input.requestId),
    'Replace within the original requestId')
  .refine(input => !input.firstContactOnly || !input.messages.some(m => m.inReplyToMessageId || m.replacesItemId),
    'Use firstContactOnly for new emails, without replies or replacements')
  .refine(input => !(input.requestId && input.planningToken), 'Use planningToken only when starting a request')
export type ClientsMessagePrepareInput = z.infer<typeof ClientsMessagePrepareInputSchema>

export const OutboxRevisionSchema = z.object({
  itemId: z.string().uuid().optional(),
  replacesItemId: z.string().uuid().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  subject: z.string().trim().max(OUTBOX_LIMITS.subjectCharacters).optional(),
  body: text(OUTBOX_LIMITS.emailBodyCharacters),
  /** The reason, when the note changed why this person is written to. */
  reason: text(OUTBOX_LIMITS.reasonCharacters).optional(),
}).strict().refine(m => (Boolean(m.itemId) || Boolean(m.replacesItemId))
  && (!m.itemId || !m.replacesItemId || m.itemId === m.replacesItemId)
  && (!m.replacesItemId || m.expectedRevision !== undefined), 'Give itemId, or replacesItemId and expectedRevision')
  .transform(m => ({ ...m, itemId: m.replacesItemId ?? m.itemId! }))
export type OutboxRevision = z.infer<typeof OutboxRevisionSchema>

export const ClientsMessageReviseInputSchema = z.object({
  idempotencyKey: text(128).optional(),
  messages: z.array(OutboxRevisionSchema).min(1).max(OUTBOX_LIMITS.itemsPerPrepare),
}).strict()
export type ClientsMessageReviseInput = z.infer<typeof ClientsMessageReviseInputSchema>

/** The most items one agent read returns. */
export const CLIENTS_OUTBOX_READ_MAX = 100

/**
 * What an agent reads of the Outbox: one list, on the channels it was added
 * to and the requests it made, optionally one request's or one
 * conversation's, inside a window on the list's own time.
 */
export const ClientsOutboxReadInputSchema = z.object({
  /** The list; messages sent back to the agent by default. */
  lifecycle: SalesStageSchema.shape.key.optional(),
  itemId: z.string().uuid().optional(),
  history: z.boolean().optional(),
  beforeVersion: z.number().int().positive().max(2147483647).optional(),
  version: z.number().int().positive().max(2147483647).optional(),
  view: OutboxViewSchema.optional(),
  requestId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
  since: z.string().datetime({ offset: true }).optional(),
  until: z.string().datetime({ offset: true }).optional(),
  /** The `nextCursor` a previous read of the same list returned. */
  cursor: z.string().max(1024).optional(),
  limit: z.number().int().min(1).max(CLIENTS_OUTBOX_READ_MAX).optional(),
}).strict().refine(input => input.itemId
  ? !(input.view || input.requestId || input.conversationId || input.lifecycle || input.since || input.until
    || input.cursor || input.limit || (input.beforeVersion && !input.history) || (input.version && input.history))
  : !(input.version || input.history || input.beforeVersion), 'Read a queue, one item, or its history')
export type ClientsOutboxReadInput = z.infer<typeof ClientsOutboxReadInputSchema>

/**
 * What a person writes when they send messages back to the agent with a
 * note: a real message in the request's conversation, under its card. The
 * metadata is server-written and carries ids only.
 */
export const OutboxSendBackMessageMetadataSchema = z.object({
  outboxSendBack: z.object({
    schemaVersion: z.literal(1),
    requestId: z.string().uuid(),
    itemIds: z.array(z.string().uuid()).min(1),
  }).strict(),
}).strict()
export type OutboxSendBackMessageMetadata = z.infer<typeof OutboxSendBackMessageMetadataSchema>
