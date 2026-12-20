import { AgentMessageNoticeSchema } from './agent-run-notice.js'
import { z } from 'zod'

import {
  AgentIdSchema,
  ChannelIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  ThreadIdSchema,
  UserIdSchema,
} from '@nessie/executor-protocol/ids'
import { RunStatusSchema, SystemChannelTypeSchema } from './lifecycle.js'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { DocumentReviewThreadRefSchema } from './document-triggers.js'
import { TicketWorkThreadRefSchema } from './ticket-work-view.js'

/**
 * A conversation with an agent, on the wire.
 *
 * A conversation **is** a `Thread` (docs/plans/2026-09-08-agent-conversations.md):
 * `threads.agent_id` names the agent it is with, and the room it lives in is
 * its audience — the people who can read that channel, no new ACL. A thread
 * with `agent_id NULL` is the room's own General thread and is not "with"
 * anyone; it still appears in an agent's list when the agent is bound to that
 * room, which is what makes the rooms an agent works in look like the
 * conversations they are.
 *
 * Every field here is stated by the server from rows it read. The one field a
 * model may have written is the stored `title` (see
 * `CONVERSATION_TITLE_MAX_WORDS`); nothing else is composed from message
 * content or inferred by a model.
 */

/** How long a list/card preview of the newest readable message may be. */
export const CONVERSATION_PREVIEW_MAX_CHARS = 120
/** How long the "doing now" line lifted from the thought log may be. */
export const CONVERSATION_PROGRESS_LINE_MAX_CHARS = 160
/** The longest a conversation title may be, derived or typed. */
export const CONVERSATION_TITLE_MAX_CHARS = 80
/**
 * The most words a title the platform writes may have: the interim one taken
 * from the first message and the short one the model gives it after. A title a
 * person types is theirs and is bound by `CONVERSATION_TITLE_MAX_CHARS` alone.
 */
export const CONVERSATION_TITLE_MAX_WORDS = 8
/** The longest search a conversation list accepts — past any title, and past what anyone types. */
export const CONVERSATION_SEARCH_MAX_CHARS = 200

/**
 * The statuses an *active* run can hold. A run in any of them still owns the
 * conversation's `(agent, thread)` slot, which is exactly what "active" means
 * here — the terminal three are reported through `lastRunOutcome` instead.
 */
export const ActiveRunStatusSchema = RunStatusSchema.extract([
  'pending',
  'running',
  'waiting_approval',
  'waiting_input',
])
export type ActiveRunStatus = z.infer<typeof ActiveRunStatusSchema>

/** How the last run in a conversation ended, so a card can stop saying "Running". */
export const RunOutcomeSchema = RunStatusSchema.extract([
  'completed',
  'failed',
  'cancelled',
])
export type RunOutcome = z.infer<typeof RunOutcomeSchema>

export const AgentConversationChannelSchema = z.object({
  id: ChannelIdSchema,
  label: NonEmptyStringSchema,
  type: z.enum(['standard', 'dm']),
  systemChannelType: SystemChannelTypeSchema.nullable(),
  /** Null for a standalone channel or a DM — there is no project to name. */
  projectName: z.string().nullable(),
})
export type AgentConversationChannel = z.infer<typeof AgentConversationChannelSchema>

export const AgentConversationActiveRunSchema = z.object({
  id: RunIdSchema,
  status: ActiveRunStatusSchema,
  startedAt: TimestampSchema.nullable(),
  /**
   * The newest readable thought-log line of the running run — what the card
   * and the list show as "doing now". Null when the run has written nothing
   * yet, is not yet running, or when the viewer would be withheld its reply
   * (`canUserReadRunBasis` false), exactly as `loadThreadThinking` withholds
   * the bubble's entries.
   */
  progressLine: z.string().nullable(),
})
export type AgentConversationActiveRun = z.infer<typeof AgentConversationActiveRunSchema>

/**
 * What reports into a conversation of an agent DM on its own
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared contract"):
 * a recurring schedule or interval (`schedule`), an event or webhook (`event`),
 * or a bound source — a project's ticket work, a workflow, the watched CRM
 * records, newsletter subscriber alerts.
 */
export const AGENT_CONVERSATION_SOURCE_KINDS = [
  'schedule', 'event', 'project', 'workflow', 'crm_watches', 'newsletter_subscribers',
] as const
export const AgentConversationSourceKindSchema = z.enum(AGENT_CONVERSATION_SOURCE_KINDS)
export type AgentConversationSourceKind = z.infer<typeof AgentConversationSourceKindSchema>

/**
 * The source a conversation is bound to. Names nothing a reader may not open:
 * `projectId` is present only when this reader may open the project now, and
 * a client draws the kind's own label and icon, never stored text.
 */
export const AgentConversationSourceSchema = z.object({
  kind: AgentConversationSourceKindSchema,
  projectId: ProjectIdSchema.optional(),
}).strict()
export type AgentConversationSource = z.infer<typeof AgentConversationSourceSchema>

export const AgentConversationRecordSchema = z.object({
  id: ThreadIdSchema,
  agentId: AgentIdSchema,
  /** Never empty: a General row carries the room's own name. */
  title: NonEmptyStringSchema,
  /** The stored title is absent; clients translate the generated display title. */
  titleIsDefault: z.boolean(),
  /**
   * Where an unnamed conversation's `title` came from, when it is not the
   * stored title: `sourceLabel` is the English label of `source.kind` (a
   * client that knows the field translates it by the kind; one that does not
   * shows the English, never "New conversation"), `projectName` the name of
   * the bound project this reader may open. Absent for a stored title, for
   * General and for the default. `titleIsDefault` stays false for both, so
   * installed clients draw the title as sent.
   */
  titleFrom: z.enum(['sourceLabel', 'projectName']).optional(),
  /** The room's own thread (`agent_id NULL`), listed through the binding arm. */
  isGeneral: z.boolean(),
  channel: AgentConversationChannelSchema,
  startedByUserId: UserIdSchema.nullable(),
  lastActivityAt: TimestampSchema.nullable(),
  /**
   * At most `CONVERSATION_PREVIEW_MAX_CHARS` of the newest message, when the
   * viewer may read it. Fails closed on the *newest* row: a newest message
   * whose basis this viewer does not satisfy contributes null — never a
   * redaction, and never an older readable line in its place, which would
   * reveal that something newer exists.
   */
  lastMessagePreview: z.string().nullable(),
  lastMessageNotice: AgentMessageNoticeSchema.optional(),
  unreadCount: z.number().int().nonnegative(),
  activeRun: AgentConversationActiveRunSchema.nullable(),
  /**
   * The last terminal run's outcome, so a card can say "Done" or "Failed"
   * after the live dot goes. Null until a run has finished in this thread.
   */
  lastRunOutcome: RunOutcomeSchema.nullable(),
  /**
   * The ticket this conversation is the work thread of, from the thread's own
   * metadata; null for every other conversation. The list folds these under a
   * Tickets group (docs/standards/ticket-work.md → "The work thread").
   */
  ticket: TicketWorkThreadRefSchema.nullable().optional(),
  /**
   * The document this conversation is the review thread of, from the thread's
   * own metadata; null for every other conversation. The list folds these
   * under a Documents group (docs/standards/document-triggers.md → "Where a
   * change lands").
   */
  document: DocumentReviewThreadRefSchema.nullable().optional(),
  /**
   * The standing source that reports here: the thread has a binding, or a live
   * standing trigger reports into it (not retired, not platform-managed; a
   * pending one-off does not count). With several: the project binding, then
   * other bindings, then triggers; the newest made first within each.
   * Null for every other conversation.
   */
  source: AgentConversationSourceSchema.nullable(),
  createdAt: TimestampSchema,
})
export type AgentConversationRecord = z.infer<typeof AgentConversationRecordSchema>

/**
 * How a conversation list narrows by what its conversations are
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → "Shared contract").
 * Each is a `where` clause inside every arm, before the candidate limit, so a
 * page is whole.
 *
 * - `bound`: `only` lists the conversations a source reports into (Ongoing),
 *   `exclude` the rest (chats).
 * - `work`: lists workspace threads of that kind instead of conversations.
 *   Absent, workspace threads are excluded.
 * - `projectId`: narrows `work` to one project's; refused without `work`.
 */
export const AgentConversationListFilterFields = z.object({
  bound: z.enum(['only', 'exclude']).optional(),
  work: z.enum(['ticket', 'document', 'event']).optional(),
  projectId: ProjectIdSchema.optional(),
}).strict()
export const AgentConversationListFilterSchema = AgentConversationListFilterFields.refine(
  (filter) => filter.projectId === undefined || filter.work !== undefined,
  { message: 'projectId narrows workspace threads; name work with it', path: ['projectId'] },
)
export type AgentConversationListFilter = z.infer<typeof AgentConversationListFilterSchema>

/**
 * `POST /api/v1/agents/:agentId/conversations`.
 *
 * Every field is optional and every one is `undefined`-or-present, never
 * `null`: `.strict().optional()` rejects an explicit `null`, so a client that
 * means "no title" omits the key. `channelId` omitted asks the server to
 * resolve the room (the caller's DM with the agent, else the most recently
 * active room they may post in that binds it).
 */
export const StartAgentConversationBodySchema = z.object({
  channelId: ChannelIdSchema.optional(),
  title: z.string().trim().min(1).max(CONVERSATION_TITLE_MAX_CHARS).optional(),
  message: z.string().trim().min(1).optional(),
  clientMessageId: z.string().min(1).max(200).optional(),
}).strict()
export type StartAgentConversationBody = z.infer<typeof StartAgentConversationBodySchema>

/** `PATCH /api/v1/agents/threads/:threadId` — renaming a conversation. */
export const RenameThreadBodySchema = z.object({
  title: z.string().trim().min(1).max(CONVERSATION_TITLE_MAX_CHARS),
}).strict()
export type RenameThreadBody = z.infer<typeof RenameThreadBodySchema>

/**
 * `PATCH /api/v1/agents/channels/:channelId/conversation-start` — whether pressing this
 * agent DM's entry opens its latest conversation instead of its home. The
 * reader's own, per DM (`channel_members.start_with_latest_conversation`).
 */
export const SetConversationStartBodySchema = z.object({
  startWithLatestConversation: z.boolean(),
}).strict()
export type SetConversationStartBody = z.infer<typeof SetConversationStartBodySchema>

/** Cached private questions on an agent's conversation home. */
export const AgentConversationSuggestionsSchema = z.object({
  questions: z.array(z.string().trim().min(1).max(180)).max(3),
  generatedAt: TimestampSchema.nullable(),
  /**
   * A worker is making fresh questions for an attempt claimed moments ago, so
   * the home asks again soon instead of waiting for its ordinary poll.
   */
  refreshing: z.boolean().default(false),
})
export type AgentConversationSuggestions = z.infer<typeof AgentConversationSuggestionsSchema>
