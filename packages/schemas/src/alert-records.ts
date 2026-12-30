import { ScheduledTriggerFailureSchema } from './agent-trigger-records.js'
import { z } from 'zod'

import { ConnectionHealthAlertMetadataSchema } from './connection-health.js'
import { CommsEndpointProviderSchema } from './customer-comms.js'
import { COMMS_CUSTOMER_ATTENTION_REASONS } from './customer-comms-meta.js'
import { MailDeliveryAlertMetadataSchema } from './mail-delivery.js'
import { FolderSyncHealthReasonSchema } from '@nessie/executor-protocol/executor-folder-sync'
import { ExecutorSessionAlertSummarySchema } from './executor-session-alerts.js'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { SafeguardingCaseAlertSummarySchema, SupervisorConcernAlertSummarySchema } from './supervision-outcomes.js'

/**
 * Persistent recipient-private attention. Every kind is revalidated against
 * its linked resource before it is returned or counted.
 *
 * Lives here — not `api/src/contracts/alerts.ts` — because the admin (which
 * renders every alert kind, including `call_missed`'s click-through) has no
 * import path into `api/src`; the API contract file re-exports this schema
 * so route handlers keep one import surface (docs/architecture.md, "shared
 * runtime schemas").
 */
export const UserAlertKindSchema = z.enum([
  'mention',
  'task_assigned',
  'task_due',
  'knowledge_published',
  // A scheduled trigger became non-runnable. Durable rather than push-only: the
  // failure this surfaces was previously invisible unless somebody opened the
  // Triggers page and read a delivery row.
  'trigger_health',
  'approval_requested',
  'call_missed',
  'team_invitation',
  // An automatic-membership rule's authorization stopped verifying, so nobody
  // new is being added to its team. Durable for the same reason as
  // trigger_health: otherwise it is visible only to whoever happens to open the
  // Automatic logins tab.
  'automatic_membership_health',
  // A project board's external source stopped syncing. Durable for the same
  // reason as the two above: a board that has quietly stopped updating still
  // looks exactly like a board.
  'board_source_health',
  // A ticket moved or changed on a board this person watches. Durable because
  // somebody explicitly asked to be told: a push is missable, the bell is not.
  'board_ticket_changed',
  // A workflow run entered its terminal failed state. The linked run is the
  // recovery doorway, and visibility is rechecked on every bell read.
  'workflow_run_failed',
  // Somebody shared one of their own documents with this person. Reader side
  // only for now: the value is parseable one deploy before anything writes it,
  // because a realtime payload carrying a kind an older replica cannot parse
  // crashes that replica during a blue-green swap.
  'knowledge_shared',
  // Reader-first for a custodian-private local host repair. The writer is
  // deliberately separate from this parse contract so a rolling deploy never
  // sends an unparseable realtime alert to an older replica.
  'local_inference_health',
  'task_set_health',
  // Retired: ticket work has no per-trigger machine access any more, so nothing
  // writes or shows it. The value stays because stored rows still carry it.
  'trigger_machine_access',
  // A budget crossed its warn threshold, or first stopped work, this period.
  // It used to be a push alone, so an owner without a registered device never
  // heard; now it is a bell row too, once per budget, period and kind, exactly
  // as the push was. Written in the deploy that adds it for the reason above:
  // no realtime frame carries it, only the owner's next bell read.
  'budget_alert',
  // A Clients channel needs reconnecting, an agent asked for help with a
  // customer, or automatic replies were paused. Written and read in the same
  // deploy: no push payload or realtime frame names it, and a replica of the
  // previous build selects bell rows only through its own visibility
  // predicate, which has no arm for it, so it never reads one.
  'clients_attention',
  // DeepCRM added tools, or moved a tool to explicit, that wait for an owner's
  // grant: once per DeepCRM build (`deep-crm-tools-changed:<team>:<etag>`), to
  // the organisation's owners. Written in the deploy that adds it for the
  // reason above: no realtime frame carries it, only the owner's next bell read.
  'deep_crm_tools_changed',
  // The person a team's DeepCRM tool list is kept up to date as can no longer
  // be signed as; Sync as me repairs it. Once per health revision
  // (`deep-crm-sync:<team>:<revision>`), to the organisation's owners, and
  // revalidated against the team's live sync health so a repair clears it.
  'deep_crm_sync_health',
  // Customer-billing alerts carry source-owned status, scoped to one team.
  'billing_attention',
  'billing_funding_request',
  // The Agent Store: a reviewer's decision on a listing, or its removal, for
  // the people behind it (`agent-store:<versionId>:<decision>`), and a public
  // submission waiting, for every super-admin (`agent-store:submitted:<versionId>`).
  // Written in the deploy that adds it: no realtime frame carries it, only the
  // recipient's next bell read.
  'agent_store',
  // A number application's provider decision, for the person who submitted it
  // (`sms-application-decision:<application>:<status>`). Written in the deploy
  // that adds it: no realtime frame carries it, only the recipient's next bell read.
  'sms_application_decision',
  // Folder sync on a private computer, for its owner: a health transition
  // (`folder-sync-health:<executor>:<revision>`) or a reported conflict row
  // (`folder-sync-conflict:<row>`). The bell surfaces it to that owner while
  // the computer still syncs and the cause stands, and opens its Sync tab.
  'executor_folder_sync',
  // A coding session on a private computer, for its pairing owner: it started
  // waiting on them (`executor-session:<executor>:<session>:waiting:<since>`),
  // or a running session finished a turn, failed or closed. The bell shows a
  // wait only while the session still waits, and opens the session's page.
  'executor_session',
  // A supervised member's conversation was judged to be one a supervisor
  // should know about (`supervisor-concern:<concernId>`), for each of the
  // team's admins who takes that kind. Opens the conversation in the
  // supervisors' reader. No realtime frame carries it.
  'supervisor_concern',
  // A safeguarding case is waiting (`safeguarding-case:<caseId>`), for each
  // safeguarding reviewer outside the case's organisation, in the reviewer's
  // own bell. Names nothing but the case. No realtime frame carries it.
  'safeguarding_case',
  // A person's own mail or calendar connection stopped working
  // (`connection-health:<source>:<connection>:<revision>`), for that person
  // alone, once per change of its health. It names the remedy (reconnect, or
  // allow the calendar) and stops surfacing once the connection works again.
  // No realtime frame carries it, only the owner's next bell read.
  'connection_health',
  // An agent's AI model stopped answering, so its runs fail
  // (`agent-model-health:<agent>:<revision>`), for the agent's owner, once
  // until it works again. The agent is the row's `actorAgentId`. No realtime
  // frame carries it, only the owner's next bell read.
  'agent_model_health',
  // Planned work changed for this person: shifts published for them, one
  // moved, changed or removed, or somebody declined or took a place on one
  // they planned (docs/standards/nessie-calendars.md, "The bell").
  'calendar_shift',
  // An email this person sent from a connected mailbox did not leave, or came
  // back from a recipient (`mail-delivery:<action>:<recipient or outcome>`),
  // for its sender alone (docs/standards/connected-mailboxes/delivery.md). No
  // realtime frame carries it, only the sender's next bell read.
  'mail_delivery',
])
export type UserAlertKind = z.infer<typeof UserAlertKindSchema>

/**
 * What a `calendar_shift` row says. The title, time and place are what they
 * were when it was written, because a shift that was removed has nothing left
 * to read; `count` is how many shifts it is about, the first of them told.
 */
export const CalendarShiftAlertReasonSchema = z.enum(['published', 'changed', 'removed', 'declined', 'taken'])
export type CalendarShiftAlertReason = z.infer<typeof CalendarShiftAlertReasonSchema>
export const CalendarShiftAlertMetadataSchema = z.object({
  teamId: z.string(),
  reason: CalendarShiftAlertReasonSchema,
  count: z.number().int().positive(),
  title: z.string(),
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  where: z.string().optional(),
  note: z.string().optional(),
}).strict()
export type CalendarShiftAlertMetadata = z.infer<typeof CalendarShiftAlertMetadataSchema>
export const CalendarShiftAlertSummarySchema = CalendarShiftAlertMetadataSchema.omit({ teamId: true }).extend({
  /** The shift to open; null for one that was removed. */
  eventId: z.string().nullable(),
}).strict()
export type CalendarShiftAlertSummary = z.infer<typeof CalendarShiftAlertSummarySchema>

export const BillingAttentionKindSchema = z.enum([
  'low_credits',
  'credits_exhausted',
  'payment_action_required',
  'card_expired',
  'auto_top_up_paused',
])
export type BillingAttentionKind = z.infer<typeof BillingAttentionKindSchema>

/**
 * What a `budget_alert` row says: which budget, what happened, how far along.
 * Read from the once-per-period marker the row points at; the scope's name is
 * read when the bell is, so a renamed team reads by its new name.
 */
export const BudgetAlertSummarySchema = z.object({
  /** `threshold`: spend reached the warn level; `blocked`: the budget stopped work. */
  kind: z.enum(['threshold', 'blocked']),
  scopeType: z.enum(['organization', 'team', 'project']),
  /** Null when the scope no longer exists in this organisation. */
  scopeName: z.string().nullable(),
  percentUsed: z.number().int().nullable(),
  period: z.enum(['weekly', 'monthly', 'yearly']),
})
export type BudgetAlertSummary = z.infer<typeof BudgetAlertSummarySchema>

/**
 * What a `clients_attention` row says. Read when the bell is, so a renamed
 * channel or customer reads by its current name.
 */
export const ClientsAttentionSummarySchema = z.object({
  reason: z.enum(['channel_needs_reconnecting', 'agent_needs_help', 'auto_replies_paused', 'service_paused',
    'website_chat_busy', ...COMMS_CUSTOMER_ATTENTION_REASONS]),
  provider: CommsEndpointProviderSchema,
  channelLabel: z.string(),
  /** Null for a channel alert. */
  customerLabel: z.string().nullable(),
  /** The agent that asked for help or was paused; null for a channel alert. */
  agentName: z.string().nullable(),
})
export type ClientsAttentionSummary = z.infer<typeof ClientsAttentionSummarySchema>

/** What an `sms_application_decision` row says: which application, for which country, decided how. */
export const SmsApplicationDecisionSummarySchema = z.object({
  applicationId: z.string().uuid(),
  country: z.string().regex(/^[A-Z]{2}$/),
  status: z.enum(['approved', 'rejected', 'expired']),
})
export type SmsApplicationDecisionSummary = z.infer<typeof SmsApplicationDecisionSummarySchema>

/**
 * What an `executor_folder_sync` row says, from its own metadata: a health
 * transition with its reason, or a conflict a person must decide. Neither the
 * computer's name nor a file name travels: the bell can reach a lock screen,
 * and both belong on the computer's owner-only Sync tab, which the row opens.
 */
export const ExecutorFolderSyncAlertSummarySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('health'), reason: FolderSyncHealthReasonSchema }),
  z.object({ type: z.literal('conflict') }),
])
export type ExecutorFolderSyncAlertSummary = z.infer<typeof ExecutorFolderSyncAlertSummarySchema>

/** Why an `agent_store` row was written. Also the last segment of its `eventKey`. */
export const AGENT_STORE_ALERT_REASONS = ['submitted', 'approved', 'changes_requested', 'rejected', 'removed'] as const
export const AgentStoreAlertReasonSchema = z.enum(AGENT_STORE_ALERT_REASONS)
export type AgentStoreAlertReason = z.infer<typeof AgentStoreAlertReasonSchema>

/**
 * What an `agent_store` row says, read when the bell is, so a renamed listing
 * reads by its current name. `submitted` is a super-admin's (it links to the
 * submission); every other reason is for the people behind the listing (it
 * links to the listing's Manage tab). A reviewer is never named.
 */
export const AgentStoreAlertSummarySchema = z.object({
  reason: AgentStoreAlertReasonSchema,
  slug: z.string().min(1),
  listingName: z.string(),
  versionId: z.string().uuid(),
  versionNumber: z.number().int().positive(),
})
export type AgentStoreAlertSummary = z.infer<typeof AgentStoreAlertSummarySchema>

export const FinanceComplianceAlertSummarySchema = z.object({
  source: z.literal('finance_compliance'),
  obligationId: z.string().uuid(),
  entityId: z.string().uuid(),
  teamId: z.string().uuid(),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  obligationCode: z.string().min(1),
  title: z.string().min(1),
  authority: z.string().min(1),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  daysRemaining: z.number().int(),
  route: z.string().startsWith('/finance/'),
})
export type FinanceComplianceAlertSummary = z.infer<typeof FinanceComplianceAlertSummarySchema>

export const TeamInvitationAlertMetadataSchema = z.object({
  inviteId: z.string().min(1),
  // The invitation's OWN organisation, which is not necessarily the alert
  // row's `organizationId` — that one is the bell this row appears in. A
  // cross-organisation invitation is filed in the bell the recipient is
  // looking at (they have no membership in the inviting organisation yet, so a
  // row filed there would be invisible), and these two fields are what let the
  // row still name where the invitation came from.
  organizationId: z.string().min(1),
  teamId: z.string().min(1),
  // Missing current labels do not erase the stable invitation/action references.
  teamName: z.string().min(1).nullable(),
  orgName: z.string().min(1).nullable().optional(),
  invitedBy: z.string().min(1).nullable().optional(),
  expiresAt: TimestampSchema.optional(),
}).strict()
export type TeamInvitationAlertMetadata = z.infer<
  typeof TeamInvitationAlertMetadataSchema
>

export const UserAlertRecordSchema = z.object({
  id: z.string().uuid(),
  isAnnouncement: z.boolean().optional(),
  kind: UserAlertKindSchema,
  messageId: z.string().uuid().nullable(),
  rootMessageId: z.string().uuid().nullable(),
  threadId: z.string().uuid().nullable(),
  channelId: z.string().uuid().nullable(),
  channelLabel: z.string().nullable(),
  projectId: z.string().uuid().nullable(),
  taskId: z.string().uuid().nullable(),
  taskSetId: z.string().uuid().nullable().optional(),
  knowledgePageId: z.string().uuid().nullable(),
  triggerId: z.string().uuid().nullable(),
  scheduledTriggerFailure: ScheduledTriggerFailureSchema.optional(),
  // An automatic-membership health alert is actionable only when the bell can
  // name the exact rule that failed. The optional shape preserves old rows
  // created before this relationship was projected through the alert API.
  automaticMembershipRuleId: z.string().uuid().nullable().optional(),
  automaticMembershipRuleTeamName: z.string().min(1).nullable().optional(),
  boardSourceId: z.string().uuid().nullable(),
  workflowRunId: z.string().uuid().nullable(),
  callId: z.string().uuid().nullable(),
  // Reader-first for the local host health writer. These stay optional while
  // older API replicas and persisted alert fixtures are still being drained;
  // a writer must always set the host id so visibility is custodian-bound.
  localInferenceHostId: z.string().uuid().nullable().optional(),
  localInferenceBindingId: z.string().uuid().nullable().optional(),
  // Present only on a `budget_alert` row. Optional so a replica of the
  // previous build, which never sets it, still parses every row it sends.
  budgetAlert: BudgetAlertSummarySchema.nullable().optional(),
  // Present only on a `clients_attention` row, and the conversation also on a
  // `mail_delivery` row about a reply to a customer. Optional for the same reason.
  commsEndpointId: z.string().uuid().nullable().optional(),
  commsConversationId: z.string().uuid().nullable().optional(),
  clientsAttention: ClientsAttentionSummarySchema.nullable().optional(),
  // The team a DeepCRM alert is about, by its current name. Present only on
  // the two DeepCRM kinds; optional so the previous build's rows still parse.
  deepCrmTeamName: z.string().nullable().optional(),
  billingTeamId: z.string().uuid().nullable().optional(),
  billingAttention: BillingAttentionKindSchema.nullable().optional(),
  // Present only on an `agent_store` row; optional so the previous build's
  // rows still parse.
  agentStore: AgentStoreAlertSummarySchema.nullable().optional(),
  // Present only on an `sms_application_decision` row; optional for the same reason.
  smsApplicationDecision: SmsApplicationDecisionSummarySchema.nullable().optional(),
  // Present only on an `executor_folder_sync` row: the computer it opens and
  // what happened. Optional so the previous build's rows still parse.
  executorId: z.string().uuid().nullable().optional(),
  executorFolderSync: ExecutorFolderSyncAlertSummarySchema.nullable().optional(),
  // Present only on an `executor_session` row; optional so the previous
  // build's rows still parse.
  executorSession: ExecutorSessionAlertSummarySchema.nullable().optional(),
  // Present only on a `supervisor_concern` row; optional so the previous
  // build's rows still parse.
  supervisorConcern: SupervisorConcernAlertSummarySchema.nullable().optional(),
  // Present only on a `safeguarding_case` row; optional for the same reason.
  safeguardingCase: SafeguardingCaseAlertSummarySchema.nullable().optional(),
  // Present only on a `connection_health` row: which of the person's own
  // accounts stopped working and why. Optional so the previous build's rows still parse.
  connectionHealth: ConnectionHealthAlertMetadataSchema.nullable().optional(),
  // Present only on a `calendar_shift` row; optional so the previous build's rows still parse.
  calendarShift: CalendarShiftAlertSummarySchema.nullable().optional(),
  // Present only on a `mail_delivery` row; optional so the previous build's rows still parse.
  mailDelivery: MailDeliveryAlertMetadataSchema.nullable().optional(),
  // Present on a `task_due` row written by finance compliance reminder sweeps
  // (where `taskId` is null). Routes to the entity's compliance dashboard.
  financeCompliance: FinanceComplianceAlertSummarySchema.nullable().optional(),
  metadata: TeamInvitationAlertMetadataSchema.nullable(),
  actorUserId: z.string().uuid().nullable(),
  actorAgentId: z.string().uuid().nullable(),
  actorDisplayName: z.string().nullable(),
  readAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
})
export type UserAlertRecord = z.infer<typeof UserAlertRecordSchema>
