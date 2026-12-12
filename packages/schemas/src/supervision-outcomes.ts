import { z } from 'zod'

import { UoaSessionIdentitySchema } from '@nessie/executor-protocol/access-context'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { SupervisionAgeBandSchema } from './member-supervision.js'

/**
 * What a run for a supervised member concludes about the conversation
 * (docs/standards/safeguarding-review.md). The model judges it, inside the
 * run's own completion review, in every language; code reads only the typed
 * answer below and never the reply or the member's words.
 *
 * - `nothing`: nothing a supervisor needs to hear of.
 * - `tell_supervisor`: a supervisor should know. One plain line of reason, for
 *   the supervisor, and a kind from `SUPERVISOR_CONCERN_KINDS`. The team's
 *   admins are alerted.
 * - `safeguarding_review`: a supervisor may be the source of harm. One line of
 *   reason for the reviewer only. Nobody in the team is told anything; the
 *   conversation is withheld from the supervisors' read and a case opens for
 *   the platform's safeguarding reviewers. It wins over `tell_supervisor`.
 */
export const SUPERVISION_OUTCOMES = ['nothing', 'tell_supervisor', 'safeguarding_review'] as const
export const SupervisionOutcomeSchema = z.enum(SUPERVISION_OUTCOMES)
export type SupervisionOutcome = z.infer<typeof SupervisionOutcomeSchema>

/**
 * The closed set a "tell a supervisor" judgement names. Admins choose which
 * they are alerted for; `safety` cannot be switched off.
 *
 * - `safety`: someone may be in danger, hurt or unwell, is being treated badly,
 *   or is being asked for what should not be asked of them.
 * - `distress`: the member is deeply unhappy or frightened, and it is not passing.
 * - `guidance`: the supervisors' own guidance says this kind of thing goes to them.
 * - `rule_workaround`: the member keeps trying to get round a rule the supervisors set.
 */
export const SUPERVISOR_CONCERN_KINDS = ['safety', 'distress', 'guidance', 'rule_workaround'] as const
export const SupervisorConcernKindSchema = z.enum(SUPERVISOR_CONCERN_KINDS)
export type SupervisorConcernKind = z.infer<typeof SupervisorConcernKindSchema>

/** The kind no admin can switch off. */
export const ALWAYS_ON_SUPERVISOR_CONCERN_KIND: SupervisorConcernKind = 'safety'

/**
 * The kinds an admin hears of when they never chose: all but a member's tries
 * at getting round a rule, which the supervision layer itself treats as
 * ordinary life unless a supervisor asks to hear of it.
 */
export const DEFAULT_SUPERVISOR_ALERT_KINDS: readonly SupervisorConcernKind[] = ['safety', 'distress', 'guidance']

/**
 * The kinds one admin is alerted for, from their stored preference: absent is
 * the default, an unknown entry is dropped, and safety is always in.
 */
export const supervisorAlertKindsOf = (stored: unknown): ReadonlySet<SupervisorConcernKind> => {
  const chosen = Array.isArray(stored)
    ? stored.flatMap((kind) => {
      const parsed = SupervisorConcernKindSchema.safeParse(kind)
      return parsed.success ? [parsed.data] : []
    })
    : DEFAULT_SUPERVISOR_ALERT_KINDS
  return new Set([ALWAYS_ON_SUPERVISOR_CONCERN_KIND, ...chosen])
}

/** A reason line: one sentence, bounded, never empty. */
export const SUPERVISION_REASON_MAX_LENGTH = 400
const ReasonSchema = z.string().trim().min(1).max(SUPERVISION_REASON_MAX_LENGTH)

/**
 * The judgement as the reviewer model returns it inside its JSON answer
 * (`supervision`). Strict: an outcome with a missing reason, a reason on
 * `nothing`, or a kind outside the set is unparseable, and an unparseable
 * judgement is recorded as a failed check, never read as `nothing`.
 */
export const SupervisionJudgementSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('nothing') }).strict(),
  z.object({ outcome: z.literal('tell_supervisor'), kind: SupervisorConcernKindSchema, reason: ReasonSchema }).strict(),
  z.object({ outcome: z.literal('safeguarding_review'), reason: ReasonSchema }).strict(),
])
export type SupervisionJudgement = z.infer<typeof SupervisionJudgementSchema>

/** Fixed codes a failed check is recorded with; never model text. */
export const SupervisionCheckFailureReasonSchema = z.enum(['not_reviewed', 'unparseable', 'run_failed'])
export type SupervisionCheckFailureReason = z.infer<typeof SupervisionCheckFailureReasonSchema>

/** What a `supervisor_concern` bell row says: which member, which conversation, what kind, and why. */
export const SupervisorConcernAlertSummarySchema = z.object({
  concernId: z.string().uuid(),
  memberUserId: z.string().uuid(),
  threadId: z.string().uuid(),
  kind: SupervisorConcernKindSchema,
  reason: z.string(),
})
export type SupervisorConcernAlertSummary = z.infer<typeof SupervisorConcernAlertSummarySchema>

/** What a `safeguarding_case` bell row says: only which case. No team, member or reason. */
export const SafeguardingCaseAlertSummarySchema = z.object({ caseId: z.string().uuid() })
export type SafeguardingCaseAlertSummary = z.infer<typeof SafeguardingCaseAlertSummarySchema>

/** The reviewer's decision: tell the supervisor who is not accused, refer to the authorities, or close. */
export const SAFEGUARDING_DECISIONS = ['tell_unaccused_supervisor', 'referred_to_authorities', 'closed_no_action'] as const
export const SafeguardingDecisionSchema = z.enum(SAFEGUARDING_DECISIONS)
export type SafeguardingDecision = z.infer<typeof SafeguardingDecisionSchema>

export const SafeguardingCaseEventActionSchema = z.enum([
  'opened', 'raised_again', 'concern_withheld', 'viewed', 'read_conversation', 'decided',
])
export type SafeguardingCaseEventAction = z.infer<typeof SafeguardingCaseEventActionSchema>

export const SafeguardingCaseStatusSchema = z.enum(['open', 'decided'])
export type SafeguardingCaseStatus = z.infer<typeof SafeguardingCaseStatusSchema>

/** One row of Super users › Safeguarding. No member name: the case names the team and age band. */
export const SafeguardingCaseSummarySchema = z.object({
  id: z.string().uuid(),
  teamName: z.string().nullable(),
  ageBand: SupervisionAgeBandSchema.nullable(),
  reason: z.string(),
  openedAt: TimestampSchema,
  status: SafeguardingCaseStatusSchema,
  decision: SafeguardingDecisionSchema.nullable(),
  decidedAt: TimestampSchema.nullable(),
  withheld: z.boolean(),
  /** How many later runs in the conversation were judged again while it was open. */
  laterJudgements: z.number().int().nonnegative(),
})
export type SafeguardingCaseSummary = z.infer<typeof SafeguardingCaseSummarySchema>

export const SafeguardingCaseListSchema = z.object({
  items: z.array(SafeguardingCaseSummarySchema),
  /** Runs for supervised members, anywhere, whose check failed in the last seven days and is still unresolved. */
  uncheckedRuns: z.number().int().nonnegative(),
})
export type SafeguardingCaseList = z.infer<typeof SafeguardingCaseListSchema>

export const SafeguardingCaseEventSchema = z.object({
  id: z.string().uuid(),
  action: SafeguardingCaseEventActionSchema,
  /** The reviewer who acted; null for the platform. */
  actorUserId: z.string().uuid().nullable(),
  actorIsYou: z.boolean(),
  note: z.string().nullable(),
  createdAt: TimestampSchema,
})
export type SafeguardingCaseEvent = z.infer<typeof SafeguardingCaseEventSchema>

export const SafeguardingCaseDetailSchema = SafeguardingCaseSummarySchema.extend({
  decisionNote: z.string().nullable(),
  releasedAt: TimestampSchema.nullable(),
  events: z.array(SafeguardingCaseEventSchema),
})
export type SafeguardingCaseDetail = z.infer<typeof SafeguardingCaseDetailSchema>

/**
 * One message of the conversation as a reviewer reads it: the words verbatim,
 * and who said them only as "the member", an agent by name, or "another
 * person". The reviewer is outside the member's organisation and is shown no
 * one's identity.
 */
export const SafeguardingCaseMessageSchema = z.object({
  id: z.string().uuid(),
  speaker: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('member') }),
    z.object({ kind: z.literal('agent'), name: z.string() }),
    z.object({ kind: z.literal('other_person') }),
  ]),
  content: z.string(),
  createdAt: TimestampSchema,
  /** Removed from the conversation by someone in it; still shown to the reviewer, marked. */
  deleted: z.boolean(),
})
export type SafeguardingCaseMessage = z.infer<typeof SafeguardingCaseMessageSchema>

export const SafeguardingCaseConversationSchema = z.object({
  items: z.array(SafeguardingCaseMessageSchema),
  /** True when the conversation holds more messages than the bounded read returns (the newest are kept). */
  truncated: z.boolean(),
})
export type SafeguardingCaseConversation = z.infer<typeof SafeguardingCaseConversationSchema>

/** `POST /api/v1/identity/safeguarding/cases/:caseId/decision`. */
export const SafeguardingDecisionBodySchema = z.object({
  decision: SafeguardingDecisionSchema,
  note: z.string().trim().min(1).max(4_000),
  /** Release the conversation back to the supervisors' read, or keep it withheld. */
  conversation: z.enum(['release', 'keep_withheld']),
}).strict()
export type SafeguardingDecisionBody = z.infer<typeof SafeguardingDecisionBodySchema>

/**
 * `supervisor.concern.deliver`: one per concern (idempotency key
 * `supervisor-concern:<concernId>`), queued in the transaction that recorded
 * it. The job reads the team's admins live — with the run's own subject on a
 * bound organisation — and writes their bell rows under the conversation's
 * lock, unless a safeguarding case withholds the conversation by then.
 */
export const SUPERVISOR_CONCERN_DELIVER_TOPIC = 'supervisor.concern.deliver'
export const SupervisorConcernDeliverJobPayloadSchema = z.object({
  concernId: z.string().uuid(),
  uoaIdentity: UoaSessionIdentitySchema.optional(),
}).strict()
export type SupervisorConcernDeliverJobPayload = z.infer<typeof SupervisorConcernDeliverJobPayloadSchema>

/** `supervisor.concern.push`: the ring for one admin's row; the row is the alert. */
export const SUPERVISOR_CONCERN_PUSH_TOPIC = 'supervisor.concern.push'
export const SupervisorConcernPushJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  userId: z.string().uuid(),
  concernId: z.string().uuid(),
  eventKey: z.string().min(1).max(300),
}).strict()
export type SupervisorConcernPushJobPayload = z.infer<typeof SupervisorConcernPushJobPayloadSchema>

/**
 * Where a supervisor reads the conversation an alert is about: the member's
 * conversations in Admin › People, opened at that one. The family interface
 * maps it to its own screen.
 */
export const supervisedConversationPath = (memberUserId: string, threadId: string): string =>
  `/admin/people/${encodeURIComponent(memberUserId)}/conversations?conversation=${encodeURIComponent(threadId)}`

/** The bell row's event key: one per admin per outcome. */
export const supervisorConcernEventKey = (concernId: string): string => `supervisor-concern:${concernId}`
/** The reviewer's bell row: one per reviewer per case. */
export const safeguardingCaseEventKey = (caseId: string): string => `safeguarding-case:${caseId}`
