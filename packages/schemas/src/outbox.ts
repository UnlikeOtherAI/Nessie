import { z } from 'zod'
import { ConnectedMailComposeInputSchema } from './connected-mail.js'
import { SalesStageCountSchema } from './sales-lifecycle.js'
import { CommsLifecycleStageSchema } from './customer-comms.js'

/**
 * Clients › Outbox: the contract between the admin, the API, the worker and
 * the agent tools (docs/standards/clients-outbox.md).
 *
 * An Outbox item is one message an agent prepared for one person and did not
 * send, because it was asked to prepare rather than send. It waits until a
 * person sends it — now or at a time they choose — sends it back to the agent
 * with a note, or skips it. Sending goes through the channel's own
 * first-message sender, so a sent item is an ordinary Clients conversation.
 */

/**
 * The channels an item can leave by: the ones with a person's first-message
 * sender. WhatsApp joins when a one-to-one WhatsApp sender exists.
 */
export const OUTBOX_CHANNELS = ['email', 'sms', 'apple_business'] as const
export const OutboxChannelSchema = z.enum(OUTBOX_CHANNELS)
export type OutboxChannel = z.infer<typeof OutboxChannelSchema>

/**
 * Where an item is in its life. `to_review` waits for a person; `scheduled`
 * was answered with a time and leaves then; `with_agent` was sent back with a
 * note and is being rewritten; `sending` is between a claim and the sender's
 * answer; `sent` left through the channel; `skipped` will not be sent.
 */
export const OUTBOX_ITEM_STATUSES = ['to_review', 'scheduled', 'with_agent', 'sending', 'sent', 'skipped'] as const
export const OutboxItemStatusSchema = z.enum(OUTBOX_ITEM_STATUSES)
export type OutboxItemStatus = z.infer<typeof OutboxItemStatusSchema>

/** The lists a person works through. A message being sent is shown with the sent ones. */
export const OUTBOX_UNSENT_VIEWS = ['to_review', 'scheduled', 'with_agent'] as const
export const OUTBOX_VIEWS = [...OUTBOX_UNSENT_VIEWS, 'sent', 'skipped'] as const
export const OutboxViewSchema = z.enum(OUTBOX_VIEWS)
export type OutboxView = z.infer<typeof OutboxViewSchema>

export const outboxViewOfStatus = (status: OutboxItemStatus): OutboxView =>
  status === 'sending' ? 'sent' : status

export const outboxStatusesOfView = (view: OutboxView): OutboxItemStatus[] =>
  view === 'sent' ? ['sending', 'sent'] : [view]

/**
 * Why the last attempt to send did not leave. The item is back in To review
 * (or still scheduled while a retry is due) and says so in a sentence.
 */
export const OUTBOX_FAILURES = [
  /** The team's prepaid text credits ran out. */
  'credits',
  /** The address or number cannot be sent to. */
  'address',
  /** The number already has a conversation somebody else is handling. */
  'held',
  /** The channel cannot send right now: disconnected, not configured, or refusing. */
  'sender',
  /** The person who scheduled it may no longer send from the channel. */
  'authorization',
  /** The provider refused the message. */
  'rejected',
  /** Sending was cut off before the sender answered; nothing left. */
  'interrupted',
  /** A picture or linked document became unavailable. */
  'media',
] as const
export const OutboxFailureSchema = z.enum(OUTBOX_FAILURES)
export type OutboxFailure = z.infer<typeof OutboxFailureSchema>

export const OUTBOX_LIMITS = {
  titleCharacters: 160,
  nameCharacters: 120,
  roleCharacters: 80,
  businessCharacters: 160,
  addressCharacters: 320,
  addressListCharacters: 16_100,
  reasonCharacters: 4_000,
  findings: 12,
  findingCharacters: 400,
  evidence: 12,
  evidenceTitleCharacters: 200,
  evidenceDetailCharacters: 200,
  hrefCharacters: 2_000,
  subjectCharacters: 200,
  smsBodyCharacters: 1_600,
  emailBodyCharacters: 20_000,
  noteCharacters: 2_000,
  /** Messages one prepare call may add. */
  itemsPerPrepare: 25,
  /** Messages one request may hold. */
  itemsPerRequest: 1_000,
  /** Items one list read returns, oldest work first. */
  listItems: 500,
  /** The furthest ahead a send can be scheduled. */
  scheduleAheadMs: 90 * 24 * 60 * 60_000,
  /** A claim older than this belongs to a process that is gone. */
  staleClaimMs: 4 * 60_000,
  /** How long a scheduled send whose sender could not be asked waits before trying again. */
  scheduleRetryMs: 5 * 60_000,
  /** How long after its time a scheduled send keeps retrying before it returns to To review. */
  scheduleGiveUpMs: 60 * 60_000,
} as const

export const outboxBodyLimit = (channel: OutboxChannel): number =>
  channel === 'email' ? OUTBOX_LIMITS.emailBodyCharacters : channel === 'apple_business' ? 3000 : OUTBOX_LIMITS.smsBodyCharacters

export const OUTBOX_EVIDENCE_KINDS = [
  'conversation', 'dashboard', 'document', 'file', 'link', 'record', 'research',
] as const
export const OutboxEvidenceKindSchema = z.enum(OUTBOX_EVIDENCE_KINDS)
export type OutboxEvidenceKind = z.infer<typeof OutboxEvidenceKindSchema>

/** A path inside Nessie (`/documents/…`) or a public https address. Nothing else opens. */
const isEvidenceHref = (value: string): boolean => {
  if (value.startsWith('/')) return !value.startsWith('//')
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * One thing the agent looked at, as a reference to where it lives. Nothing is
 * copied into the Outbox; the page it opens applies its own access.
 */
export const OutboxEvidenceSchema = z.object({
  id: z.string().trim().min(1).max(40),
  kind: OutboxEvidenceKindSchema,
  title: z.string().trim().min(1).max(OUTBOX_LIMITS.evidenceTitleCharacters),
  detail: z.string().trim().max(OUTBOX_LIMITS.evidenceDetailCharacters).optional(),
  href: z.string().trim().min(1).max(OUTBOX_LIMITS.hrefCharacters)
    .refine(isEvidenceHref, 'A Nessie path starting with / or an https address'),
}).strict()
export type OutboxEvidence = z.infer<typeof OutboxEvidenceSchema>

export const outboxEvidenceExternal = (evidence: Pick<OutboxEvidence, 'href'>): boolean =>
  !evidence.href.startsWith('/')

/** One fact the agent relied on, pointing at the evidence it came from when it has one. */
export const OutboxFindingSchema = z.object({
  text: z.string().trim().min(1).max(OUTBOX_LIMITS.findingCharacters),
  evidenceId: z.string().trim().min(1).max(40).optional(),
}).strict()
export type OutboxFinding = z.infer<typeof OutboxFindingSchema>

/** Recipient fields are kept as typed until the reviewer sends or schedules. */
export const OutboxMessageSchema = z.object({
  trackOpens: z.boolean().optional(),
  subject: z.string().max(OUTBOX_LIMITS.subjectCharacters).optional(),
  body: z.string().max(OUTBOX_LIMITS.emailBodyCharacters),
  senderEndpointId: z.string().uuid().optional(),
  to: z.string().max(OUTBOX_LIMITS.addressListCharacters).optional(),
  cc: z.string().max(OUTBOX_LIMITS.addressListCharacters).optional(),
}).strict()
/** Prepare one reply to the reviewed inbound message on the selected stream. */
export const OutboxFollowupInputSchema = z.object({
  streamId: z.string().uuid(),
  inReplyToMessageId: z.string().uuid(),
  expectedRevision: z.number().int().positive(),
  expectedSendFenceRevision: z.number().int().positive(),
  message: OutboxMessageSchema.pick({ body: true, subject: true }),
  idempotencyKey: z.string().uuid(),
}).strict()
export type OutboxFollowupInput = z.infer<typeof OutboxFollowupInputSchema>

export type OutboxMessage = z.infer<typeof OutboxMessageSchema>

export const parseOutboxEmailAddresses = (value: string, field: 'to' | 'cc') => {
  const addresses = value.split(/[,;]/u).map((address) => address.trim()).filter(Boolean)
  return ConnectedMailComposeInputSchema.shape[field].safeParse(addresses)
}

/** A person named on an item, by the people directory at read time; null when it cannot say. */
const PersonMarkSchema = z.object({ at: z.string().datetime(), by: z.string().nullable() }).strict()

export const OutboxTrackingSettingsSchema = z.object({ enabled: z.boolean(), canManage: z.boolean() }).strict()

export const OUTBOX_BOUNCE_REASONS = ['failed', 'failed_address', 'failed_temporary', 'failed_full', 'failed_policy'] as const
export const OutboxDeliveryReportSchema = z.enum([...OUTBOX_BOUNCE_REASONS,
  'delayed', 'delivered', 'relayed', 'expanded', 'delivery_unknown'])
export const OutboxDeliveryFilterSchema = z.enum([
  'bounced', 'sent', ...OutboxDeliveryReportSchema.options, 'loaded', 'pending', 'off',
])
export type OutboxDeliveryFilter = z.infer<typeof OutboxDeliveryFilterSchema>

export const OutboxItemSchema = z.object({
  staleFollowupConversationId: z.string().uuid().optional(),
  trackingDisabledBy: z.enum(['team', 'server']).optional(),
  trackingAllowed: z.boolean().optional(),
  pixelIssued: z.boolean().optional(),
  firstOpenedAt: z.string().datetime().optional(),
  deliveryReport: OutboxDeliveryReportSchema.optional(),
  id: z.string().uuid(),
  requestId: z.string().uuid().nullable(),
  /** What the person asked for: "Pubs within ten miles". */
  requestTitle: z.string().nullable(),
  endpointId: z.string().uuid(),
  channel: OutboxChannelSchema,
  status: OutboxItemStatusSchema,
  revision: z.number().int().nonnegative(),
  contentVersion: z.number().int().positive().optional(),
  /** Whether the signed-in reader has viewed the current content version of this item. */
  seen: z.boolean().optional(),
  lifecycle: z.string().optional(),
  lifecycleStage: CommsLifecycleStageSchema.optional(),
  recipient: z.object({
    address: z.string(),
    business: z.string().optional(),
    name: z.string(),
    role: z.string().optional(),
    /** Keeps one person's generated face the same as in the Inbox. */
    seed: z.string(),
  }).strict(),
  agent: z.object({ id: z.string().uuid(), name: z.string() }).strict().nullable(),
  /** The team's account it leaves from: an address, or a number and its name. */
  from: z.string(),
  /** Who can read that account: only its owner, or the whole team; absent for channels set up before audiences. */
  fromAudience: z.enum(['personal', 'team']).optional(),
  preparedAt: z.string().datetime(),
  reason: z.string(),
  findings: z.array(OutboxFindingSchema),
  evidence: z.array(OutboxEvidenceSchema),
  /** The message as it will be sent, including a person's edits. */
  message: OutboxMessageSchema,
  /** The agent's own latest version. */
  agentMessage: OutboxMessageSchema.nullable(),
  /** When the agent suggested it should go, if it did. */
  suggestedSendAt: z.string().datetime().optional(),
  /** The agent rewrote it after a note; the note is `sentBack`. */
  rewritten: z.boolean(),
  sentBack: PersonMarkSchema.extend({ note: z.string() }).strict().optional(),
  scheduled: PersonMarkSchema.optional(),
  sent: PersonMarkSchema.extend({ conversationId: z.string().uuid().nullable(),
    messageId: z.string().uuid().nullable().optional() }).strict().optional(),
  skipped: PersonMarkSchema.optional(),
  failure: z.object({ at: z.string().datetime(), code: OutboxFailureSchema }).strict().optional(),
  /** Whether the reader may send or schedule it from its channel now. */
  canSend: z.boolean(),
  /**
   * Whether the reader may change it without sending it: edit, skip, send it
   * back, take it back, cancel its schedule or restore it. A reader with
   * neither only reads.
   */
  canChange: z.boolean(),
}).strict()
export type OutboxItem = z.infer<typeof OutboxItemSchema>

const count = z.number().int().nonnegative()
/** How many items each list holds for this reader. */
export const OutboxViewCountsSchema = z.object({
  to_review: count, scheduled: count, with_agent: count, sent: count, skipped: count,
}).strict()
export type OutboxViewCounts = z.infer<typeof OutboxViewCountsSchema>

export const OutboxItemListSchema = z.object({
  items: z.array(OutboxItemSchema),
  nextCursor: z.string().nullable().optional(),
  /** More items are in this list than one read returns. */
  truncated: z.boolean(),
}).strict()
export type OutboxItemList = z.infer<typeof OutboxItemListSchema>

/** What a person asked an agent for: "Introduce Rush to pubs within ten miles". */
export const OutboxRequestSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  agent: z.object({ id: z.string().uuid(), name: z.string() }).strict(),
  createdAt: z.string().datetime(),
  /** How many of the request's items this reader can see in each list. */
  counts: OutboxViewCountsSchema,
}).strict()
export type OutboxRequest = z.infer<typeof OutboxRequestSchema>

/** The Clients menu's Outbox section: each list's size and the requests with messages waiting. */
export const OutboxSummarySchema = z.object({
  lifecycleReady: z.boolean().optional(),
  lifecycleUnavailable: z.boolean().optional(),
  lifecycle: z.array(SalesStageCountSchema).optional(),
  inboxLifecycle: z.array(SalesStageCountSchema).optional(),
  counts: OutboxViewCountsSchema,
  requests: z.array(z.object({
    id: z.string().uuid(), title: z.string(), agentName: z.string(), waiting: count,
  }).strict()),
}).strict()
export type OutboxSummary = z.infer<typeof OutboxSummarySchema>

export const OutboxListQuerySchema = z.object({
  contactId: z.string().uuid().optional(),
  cursor: z.string().min(1).max(1024).optional(),
  delivery: OutboxDeliveryFilterSchema.optional(),
  lifecycle: z.string().min(1).max(64).optional(),
  unsent: z.literal('true').optional(),
  mine: z.literal('true').optional(),
  view: OutboxViewSchema.optional(),
  request: z.string().uuid().optional(),
  /** The doorway from a conversation: the item it was sent from. */
  conversationId: z.string().uuid().optional(),
}).strict()
export type OutboxListQuery = z.infer<typeof OutboxListQuerySchema>

const revision = z.number().int().nonnegative()

export const OutboxVersionHeaderSchema = z.object({
  version: z.number().int().positive(), savedAt: z.string().datetime().nullable(),
  authorName: z.string().nullable().optional(),
  authorKind: z.enum(['person', 'agent']).nullable(), authorId: z.string().uuid().nullable(),
}).strict()
export const OutboxVersionDetailSchema = OutboxVersionHeaderSchema.extend({
  subject: z.string().nullable(), body: z.string(), to: z.string(), cc: z.string().nullable(),
}).strict()
export const OutboxVersionPageSchema = z.object({ versions: z.array(OutboxVersionHeaderSchema),
  nextBefore: z.number().int().positive().nullable() }).strict()
export const OutboxItemUpdateSchema = z.object({ expectedRevision: revision, message: OutboxMessageSchema,
  editSession: z.string().uuid().optional(), idempotencyKey: z.string().uuid().optional() }).strict()
export const OutboxItemSendSchema = OutboxItemUpdateSchema.omit({ idempotencyKey: true })
export const OutboxItemScheduleSchema = OutboxItemSendSchema.extend({ sendAt: z.string().datetime() }).strict()
export const OutboxItemRevisionSchema = z.object({ expectedRevision: revision }).strict()
export const OutboxItemSendBackSchema = z.object({
  expectedRevision: revision,
  note: z.string().trim().min(1).max(OUTBOX_LIMITS.noteCharacters),
  /** Send the same note with the request's other messages waiting for review. */
  everyWaiting: z.boolean(),
}).strict()
export const OutboxSendAllInputSchema = z.object({
  view: z.enum(['to_review', 'scheduled']),
  /** Only the saved versions counted when the person opened the confirmation. */
  confirmed: z.array(OutboxItemRevisionSchema.extend({ id: z.string().uuid() }))
    .min(1).max(OUTBOX_LIMITS.listItems)
    .refine((items) => new Set(items.map(({ id }) => id)).size === items.length),
  mine: z.boolean().optional(),
  request: z.string().uuid().optional(),
  lifecycle: z.string().min(1).max(64).optional(),
  unsent: z.boolean().optional(),
}).strict()
export const OutboxSendAllResultSchema = z.object({
  queued: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  pacing: z.enum(['mailbox', 'relay', 'mixed']),
  estimatedSeconds: z.number().int().nonnegative(),
}).strict()
export const OutboxItemSeenResultSchema = z.object({
  id: z.string().uuid(),
  seen: z.literal(true),
  contentVersion: z.number().int().positive(),
}).strict()
export type OutboxItemUpdate = z.infer<typeof OutboxItemUpdateSchema>
export type OutboxItemSchedule = z.infer<typeof OutboxItemScheduleSchema>
export type OutboxItemSendBack = z.infer<typeof OutboxItemSendBackSchema>
export type OutboxSendAllInput = z.infer<typeof OutboxSendAllInputSchema>
export type OutboxSendAllResult = z.infer<typeof OutboxSendAllResultSchema>
export type OutboxItemSeenResult = z.infer<typeof OutboxItemSeenResultSchema>

export const OUTBOX_ERROR_CODES = [
  'OUTBOX_ITEM_NOT_FOUND',
  'OUTBOX_REQUEST_NOT_FOUND',
  'OUTBOX_REVISION_CONFLICT',
  /** The item is not in a state that allows this answer. */
  'OUTBOX_NOT_ANSWERABLE',
  /** The reader holds no responder or manager grant on the item's channel. */
  'OUTBOX_SENDER_UNAVAILABLE',
  /** The reader's sign-in could not authorize a send later on their behalf. */
  'OUTBOX_NOT_AUTHORIZED',
  'OUTBOX_RECIPIENTS_INVALID',
  'OUTBOX_CHANNEL_UNSUPPORTED',
  'OUTBOX_SUBJECT_REQUIRED',
  'OUTBOX_BODY_REQUIRED',
  'OUTBOX_BODY_TOO_LONG',
  'OUTBOX_SCHEDULE_IN_PAST',
  'OUTBOX_SCHEDULE_TOO_FAR',
  'OUTBOX_REQUEST_FULL',
  /** The sender refused; `details.failure` says why. Nothing left. */
  'OUTBOX_SEND_FAILED',
] as const
export type OutboxErrorCode = (typeof OUTBOX_ERROR_CODES)[number]

/** The worker job that sends one scheduled item when its time comes. */
export const OUTBOX_SEND_TOPIC = 'outbox.send'
export const OutboxSendJobSchema = z.object({
  itemId: z.string().uuid(),
  /** The scheduling act it belongs to; a reschedule or cancel makes an older job a no-op. */
  scheduleId: z.string().uuid(),
}).strict()
export type OutboxSendJob = z.infer<typeof OutboxSendJobSchema>

/**
 * The request card: a message that points at one Outbox request, posted once
 * in the conversation the request came from. Written only by the server; the
 * admin renders the request for the viewer from `GET …/outbox/requests/:id`.
 */
export const OutboxRequestRefMessageMetadataSchema = z.object({
  outboxRequestRef: z.object({ schemaVersion: z.literal(1), requestId: z.string().uuid() }).strict(),
}).strict()
export type OutboxRequestRefMessageMetadata = z.infer<typeof OutboxRequestRefMessageMetadataSchema>

export const readOutboxRequestRef = (metadata: unknown): string | null => {
  const parsed = OutboxRequestRefMessageMetadataSchema.shape.outboxRequestRef.safeParse(
    (metadata as { outboxRequestRef?: unknown } | null | undefined)?.outboxRequestRef)
  return parsed.success ? parsed.data.requestId : null
}

export const OUTBOX_PATH = '/comms/outbox'
export const outboxRequestPath = (requestId: string): string =>
  `${OUTBOX_PATH}?request=${encodeURIComponent(requestId)}`
