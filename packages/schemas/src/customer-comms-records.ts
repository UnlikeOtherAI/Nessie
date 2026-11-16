import { z } from 'zod'

import { ClientTaskReferenceSchema } from './client-tasks.js'
import { CommsEndpointProviderSchema } from './comms-provider.js'

/**
 * What a customer's run may record about its own conversation
 * (docs/standards/clients-records.md). The run that reads a customer's words
 * holds no acting tool: it fills one closed form, `clients_record`, and code
 * checks and applies it. The conversation, the customer and the record are the
 * run's read token's, never the form's.
 *
 * Every shape the tool, the applier, the screening job, the approval effect,
 * the routes and the admin share lives here, so no two of them restate a bound.
 */

/** The customer run's one form. */
export const CLIENTS_RECORD_TOOL_ID = 'clients_record'
/** The weekly review's read of what customer runs recorded. */
export const CLIENTS_OUTCOMES_READ_TOOL_ID = 'clients_outcomes_read'

/** `won`: the customer agreed to buy, booked or ordered in this conversation. */
export const CommsRecordOutcomeSchema = z.enum([
  'interested', 'not_now', 'not_a_fit', 'wants_a_call', 'won', 'complaint', 'spam', 'other',
])
export type CommsRecordOutcome = z.infer<typeof CommsRecordOutcomeSchema>

/** Why an agent alerts the team without stopping its replies. */
export const CommsRecordNotifySchema = z.enum(['hot_lead', 'complaint', 'needs_review'])
export type CommsRecordNotify = z.infer<typeof CommsRecordNotifySchema>

/** Mirrors the Prisma enum `CommsRecordKind`. */
export const CommsRecordKindSchema = z.enum(['outcome', 'note', 'return_at', 'notify', 'stage', 'follow_up'])
export type CommsRecordKind = z.infer<typeof CommsRecordKindSchema>

/** The two kinds a person applies by pressing Approve, as themself. */
export const COMMS_RECORD_APPROVAL_KINDS: readonly CommsRecordKind[] = ['stage', 'follow_up']

/**
 * Mirrors the Prisma enum `CommsRecordStatus`. `applied` is final for the
 * kinds code applies at once; `return_at` is `scheduled` until its wake
 * `woke` or was `dropped`; `stage` and `follow_up` wait in `awaiting_approval`
 * until a person's Approve `applied` them, Cancel `declined` them, the card
 * `expired`, or applying them `failed`.
 */
export const CommsRecordStatusSchema = z.enum([
  'applied', 'scheduled', 'woke', 'dropped', 'awaiting_approval', 'declined', 'expired', 'failed',
])
export type CommsRecordStatus = z.infer<typeof CommsRecordStatusSchema>

export const COMMS_RECORD_BOUNDS = {
  noteCharacters: 500,
  titleCharacters: 120,
  stageCharacters: 80,
  /** `return_at` lies at least this far ahead… */
  returnMinMinutes: 5,
  /** …and at most this far. */
  returnMaxDays: 30,
  /** A next step is due within a year. */
  followUpMaxDays: 366,
} as const

/**
 * How often each kind may be recorded: per customer address in 24 hours and
 * per channel in an hour, counted under the channel's lock. The alert and
 * approval kinds are the tightest, since each reaches a person.
 */
export const COMMS_RECORD_RATE_LIMITS: Readonly<Record<CommsRecordKind, {
  perCustomerPerDay: number; perEndpointPerHour: number
}>> = {
  outcome: { perCustomerPerDay: 10, perEndpointPerHour: 200 },
  note: { perCustomerPerDay: 10, perEndpointPerHour: 200 },
  return_at: { perCustomerPerDay: 3, perEndpointPerHour: 60 },
  notify: { perCustomerPerDay: 3, perEndpointPerHour: 20 },
  stage: { perCustomerPerDay: 3, perEndpointPerHour: 20 },
  follow_up: { perCustomerPerDay: 3, perEndpointPerHour: 20 },
}

const codePoints = (value: string): number => [...value].length
const ANY_CONTROL = /\p{Cc}/u
/** Control characters other than a line break never belong in recorded text. */
const controlOtherThanNewline = (value: string): boolean =>
  [...value].some((symbol) => symbol !== '\n' && ANY_CONTROL.test(symbol))

const noteText = z.string().trim().min(1)
  .refine((value) => codePoints(value) <= COMMS_RECORD_BOUNDS.noteCharacters,
    `At most ${COMMS_RECORD_BOUNDS.noteCharacters} characters`)
  .refine((value) => !controlOtherThanNewline(value), 'No control characters')
const oneLine = (max: number) => z.string().trim().min(1)
  .refine((value) => codePoints(value) <= max, `At most ${max} characters`)
  .refine((value) => !ANY_CONTROL.test(value), 'One line, without control characters')
const DateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), 'A real calendar date')

/** What one entry holds, as stored in `CommsRecordEntry.value`; the kind is its column. */
export const CommsRecordValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('outcome'), outcome: CommsRecordOutcomeSchema }).strict(),
  z.object({ kind: z.literal('note'), text: noteText }).strict(),
  z.object({ kind: z.literal('return_at'), at: z.string().datetime({ offset: true }) }).strict(),
  z.object({ kind: z.literal('notify'), reason: CommsRecordNotifySchema }).strict(),
  z.object({ kind: z.literal('stage'), stage: oneLine(COMMS_RECORD_BOUNDS.stageCharacters) }).strict(),
  z.object({
    kind: z.literal('follow_up'),
    assigneeUserId: z.string().uuid(),
    dueDate: DateOnlySchema,
    title: oneLine(COMMS_RECORD_BOUNDS.titleCharacters),
  }).strict(),
])
export type CommsRecordValue = z.output<typeof CommsRecordValueSchema>

/**
 * `clients_record`'s arguments: the current replyToken and one entry. Nothing
 * names a conversation, a customer, a record or an address: those come from
 * the token and the stream.
 */
export const ClientsRecordInputSchema = z.object({
  replyToken: z.string().min(1).max(1000),
  entry: CommsRecordValueSchema,
}).strict()
export type ClientsRecordInput = z.output<typeof ClientsRecordInputSchema>

/**
 * A `return_at` time that is acceptable `now`: at least five minutes and at
 * most thirty days ahead. Null when it is outside the window.
 */
export const commsRecordReturnAt = (at: string, now: Date): Date | null => {
  const time = new Date(at)
  const delta = time.getTime() - now.getTime()
  return delta >= COMMS_RECORD_BOUNDS.returnMinMinutes * 60_000
    && delta <= COMMS_RECORD_BOUNDS.returnMaxDays * 24 * 60 * 60_000 ? time : null
}

/** A follow-up due date that is today or later (UTC) and within a year. */
export const commsRecordDueDateAcceptable = (dueDate: string, now: Date): boolean => {
  const due = Date.parse(`${dueDate}T23:59:59.999Z`)
  return due >= now.getTime() && due <= now.getTime() + COMMS_RECORD_BOUNDS.followUpMaxDays * 24 * 60 * 60_000
}

// --- Screening ---------------------------------------------------------------

/** One job per stored inbound customer message. */
export const COMMS_MESSAGE_SCREENING_TOPIC = 'comms.message.screening'
export const CommsMessageScreeningJobSchema = z.object({ messageId: z.string().uuid() }).strict()
export type CommsMessageScreeningJob = z.infer<typeof CommsMessageScreeningJobSchema>

/** Mirrors the Prisma enum `CommsScreeningVerdict`. */
export const CommsScreeningVerdictSchema = z.enum([
  'ordinary', 'instruction_to_agent', 'exfiltration', 'credential_phishing', 'link_lure', 'uncertain',
])
export type CommsScreeningVerdict = z.infer<typeof CommsScreeningVerdictSchema>

/** `ordinary` counts only at this probability or above. */
export const COMMS_SCREENING_ORDINARY_PROBABILITY = 0.99
/** Bumped whenever the question or the detectors change. */
export const COMMS_SCREENING_RUBRIC_VERSION = 1

export type CommsScreeningRow = {
  state: string
  verdict: CommsScreeningVerdict | null
  probability: number | null
}

/**
 * Whether a message was screened and found ordinary with enough confidence.
 * Only this answer lets a `stage` or `follow_up` entry be written; it never
 * releases anything else.
 */
export const commsScreeningClear = (row: CommsScreeningRow | null | undefined): boolean =>
  row?.state === 'done' && row.verdict === 'ordinary'
    && row.probability !== null && row.probability >= COMMS_SCREENING_ORDINARY_PROBABILITY

/**
 * Whether a finished screening found anything but a confident `ordinary`.
 * Pending and unavailable screenings are not flagged; they are not clear
 * either (`commsScreeningClear`), so an automatic reply that answers one is
 * a draft and `stage` and `follow_up` are refused.
 */
export const commsScreeningFlagged = (row: CommsScreeningRow | null | undefined): boolean =>
  row?.state === 'done' && !commsScreeningClear(row)

/** Why a screening ended `unavailable` without asking: no automatic reply could follow, or the day's cap. */
export const COMMS_SCREENING_SKIPPED_REASONS = ['skipped_no_automatic_reply', 'skipped_daily_cap'] as const

/**
 * How many messages one channel screens in a UTC day. Past it, messages stay
 * unscreened, so automatic replies to them are drafts, and the channel's
 * people are told once that day.
 */
export const COMMS_SCREENING_DAILY_CAP_PER_CHANNEL = 300

/** How long the send gate waits for a screening still running before the reply becomes a draft. */
export const COMMS_SCREENING_SEND_WAIT_MS = 8_000

// --- Outcomes read -------------------------------------------------------------

export const COMMS_OUTCOMES_LIST_LIMIT = 100

/** `clients_outcomes_read`: counts by outcome, channel and period, or the entries behind one count. */
export const ClientsOutcomesReadInputSchema = z.object({
  view: z.enum(['counts', 'list']).default('counts'),
  /** Defaults to seven days before `until`. */
  since: z.string().datetime({ offset: true }).optional(),
  /** Defaults to now. */
  until: z.string().datetime({ offset: true }).optional(),
  period: z.enum(['day', 'week', 'total']).default('total'),
  endpointId: z.string().uuid().optional(),
  outcome: CommsRecordOutcomeSchema.optional(),
  limit: z.number().int().min(1).max(COMMS_OUTCOMES_LIST_LIMIT).default(50),
  cursor: z.string().max(200).optional(),
}).strict()
export type ClientsOutcomesReadInput = z.output<typeof ClientsOutcomesReadInputSchema>

// --- Conversation timeline ------------------------------------------------------

export const COMMS_CONVERSATION_RECORDS_LIMIT = 200

/**
 * One entry under the customer message it was recorded for, as the Inbox
 * draws it. A note's text is the note in the timeline itself, so it is not
 * repeated; a `stage` or `follow_up` entry carries its approval while it waits.
 */
/**
 * What a waiting or settled `stage` or `follow_up` entry applies to, read as
 * the viewer: the client record frozen when the agent proposed it, the
 * record's name and current stage when the viewer's CRM read them, and the
 * next step's assignee by name. A null name means it could not be read; the
 * Inbox then offers no Approve.
 */
export const CommsRecordProposalSchema = z.object({
  clientRecord: ClientTaskReferenceSchema.nullable(),
  clientLabel: z.string().nullable(),
  currentStage: z.string().nullable(),
  assigneeName: z.string().nullable(),
}).strict()
export type CommsRecordProposal = z.infer<typeof CommsRecordProposalSchema>

export const CommsConversationRecordSchema = z.object({
  id: z.string().uuid(),
  inboundMessageId: z.string().uuid(),
  kind: CommsRecordKindSchema,
  status: CommsRecordStatusSchema,
  value: CommsRecordValueSchema,
  agent: z.object({ id: z.string().uuid(), name: z.string() }).strict(),
  approvalId: z.string().uuid().nullable(),
  /** A structural code for a `failed` entry, never customer text. */
  failureReason: z.string().nullable(),
  /** Present on `stage` and `follow_up` entries. */
  proposal: CommsRecordProposalSchema.nullable(),
  /** Whether this reader may press Approve or Cancel: they answer or manage the channel. */
  canDecide: z.boolean(),
  createdAt: z.string().datetime(),
  settledAt: z.string().datetime().nullable(),
}).strict()
export type CommsConversationRecord = z.infer<typeof CommsConversationRecordSchema>

/** `GET /api/comms/conversations/:id/records`, oldest first, with the conversation's screening flags. */
export const CommsConversationRecordsSchema = z.object({
  records: z.array(CommsConversationRecordSchema).max(COMMS_CONVERSATION_RECORDS_LIMIT),
  /** Customer messages whose screening found something other than an ordinary message. */
  flaggedMessageIds: z.array(z.string().uuid()).max(COMMS_CONVERSATION_RECORDS_LIMIT),
}).strict()
export type CommsConversationRecords = z.infer<typeof CommsConversationRecordsSchema>

/**
 * The `clients.record.apply` approval's context: ids, the validated entry and
 * the client record it was proposed for, never customer text. The card is
 * drawn from the entry at read time, so no sentence about it is stored.
 */
export const CommsRecordApprovalContextSchema = z.object({
  clientsRecord: z.object({
    entryId: z.string().uuid(),
    kind: z.enum(['stage', 'follow_up']),
    endpointId: z.string().uuid(),
    endpointLabel: z.string(),
    provider: CommsEndpointProviderSchema,
    conversationId: z.string().uuid(),
    inboundMessageId: z.string().uuid(),
    value: CommsRecordValueSchema,
    clientRecord: ClientTaskReferenceSchema,
  }).strict(),
}).passthrough()
export type CommsRecordApprovalContext = z.infer<typeof CommsRecordApprovalContextSchema>
