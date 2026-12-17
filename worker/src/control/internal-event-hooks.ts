import type { Prisma } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import {
  internalEventFixtureHooks,
  SOCIAL_PAGE_COMMENT_EVENT,
  type InternalEventDefinition,
  type InternalEventKickoffEvent,
  type InternalEventName,
  type InternalEventScopeKind,
} from '@nessie/schemas'

import { supportHooks } from './support-triage.js'
import { boardIssueArrivedFireHooks } from './board-issue-arrived-hooks.js'
import { renderInternalEventKickoff } from './internal-event-kickoff.js'
import { triggerReportThreadId } from '@nessie/team-admin/agent-source-conversation'
import { ensureSubjectThread } from './internal-event-subject-thread.js'
import { socialPageCommentFireHooks } from './social-page-comment-event.js'
import { assertTargetChannel } from './ticket-work.js'
import { TriggerLaunchOriginError } from './trigger-origin.js'

/**
 * What is re-checked when an internal event fires, where its thread is, what
 * its kickoff says and what a result does (docs/standards/internal-events.md →
 * "Hooks"). Looked up by the event's name; an event with no entry here keeps
 * every default, which is what `finance.research_requested` needs:
 *
 * - recheck: the target channel the agent must still be in — for a
 *   `public_project_channel` event, public too (`assertTargetChannel`, the
 *   check ticket and document triggers run); a lost channel pauses the
 *   trigger with its health reason;
 * - subject thread: the generic table (`ensureSubjectThread`);
 * - kickoff: `renderInternalEventKickoff`;
 * - run purpose: the subject's label, else the event's description;
 * - result: written on the delivery, no handler.
 *
 * A recheck runs twice for a wake that runs: at fire, inside the source's
 * transaction, and at run start (`atRunStart`), where it must not write —
 * the run-start admission records a pause itself.
 */

/** A fire as its source makes it (`fireInternalEvent`). */
export type InternalEventFireInput = {
  event: InternalEventName
  organizationId: string
  /** null → the organisation: `{ kind: 'organization', ref: organizationId }`. */
  scope: { kind: Exclude<InternalEventScopeKind, 'organization'>; ref: string } | null
  /** Required for a `per_subject` event, refused for a `fixed` one. */
  subject: { key: string; label: string } | null
  /** The source's own idempotency key: one delivery per (trigger, event, key). */
  dedupeKey: string
  payload: Record<string, unknown>
  summary: Record<string, unknown>
  /** "This specific agent": only its trigger, which must still be enabled. */
  agentId?: string
  now?: Date
}

/** A catalogue trigger as a hook sees it. */
export type InternalEventTriggerRow = {
  id: string
  agentId: string
  organizationId: string
  config: Record<string, unknown>
  targetChannelId: string
  targetThreadId: string | null
  /** Where a `fixed` event's trigger reports now (`triggerReportThreadId`). */
  reportThreadId: string | null
  /** The person whose standing a recheck asks; null when nobody set it up. */
  installedByUserId: string | null
}

/** Instance-owned authority, never part of the event payload or stored kickoff. */
export type InternalEventAuthorization = { humanAuthorityAdmission?: HumanAuthorityAdmission }

export type InternalEventFireContext = InternalEventAuthorization & {
  entry: InternalEventDefinition
  trigger: InternalEventTriggerRow
  fire: InternalEventFireInput
  /** Set at run start (the queued-run revalidation), absent at fire. */
  atRunStart?: boolean
}

export type RecheckOutcome =
  | { kind: 'ok'; facts: Record<string, unknown> }
  /** One of the entry's `skipReasons`: the delivery is settled skipped with it, and nothing wakes. */
  | { kind: 'skip'; reason: string }
  /** A classified health reason: the trigger stops, once, with its alert. */
  | { kind: 'pause'; reason: string; message: string }

export type InternalEventThreadPlace = {
  threadId: string
  channel: { id: string; projectId: string | null; teamId: string | null }
}

export type InternalEventKickoffContext = {
  entry: InternalEventDefinition
  trigger: InternalEventTriggerRow
  facts: Record<string, unknown>
  subject: { key: string; label: string } | null
  events: InternalEventKickoffEvent[]
}

export type InternalEventFireHooks = {
  recheck?: (tx: Prisma.TransactionClient, context: InternalEventFireContext) => Promise<RecheckOutcome>
  subjectThread?: (
    tx: Prisma.TransactionClient,
    context: InternalEventFireContext & { facts: Record<string, unknown> },
  ) => Promise<InternalEventThreadPlace>
  kickoff?: (context: InternalEventKickoffContext) => string
  /** The run's `purpose` column: what the task is for, in a person's words. */
  runPurpose?: (context: {
    entry: InternalEventDefinition
    facts: Record<string, unknown>
    subject: { key: string; label: string } | null
  }) => string
  /** Called in the transaction that writes the result on its delivery. */
  onResult?: (tx: Prisma.TransactionClient, input: {
    delivery: { id: string; triggerId: string }
    runId: string
    result: unknown
  }) => Promise<void>
}

/** The trigger's channel, as its thread needs it: live, and holding the agent. */
const loadChannelPlace = async (
  tx: Prisma.TransactionClient,
  trigger: InternalEventTriggerRow,
): Promise<InternalEventThreadPlace['channel']> => {
  const channel = await tx.channel.findFirst({
    where: { id: trigger.targetChannelId, organizationId: trigger.organizationId, deletedAt: null },
    select: { id: true, projectId: true, teamId: true },
  })
  if (!channel) throw new Error(`The target channel of trigger ${trigger.id} is not in this organisation.`)
  return channel
}

const defaultRecheck: NonNullable<InternalEventFireHooks['recheck']> = async (tx, { entry, trigger }) => {
  try {
    if (entry.targetChannel === 'public_project_channel') {
      await assertTargetChannel(tx, { agentId: trigger.agentId, targetChannelId: trigger.targetChannelId })
    } else {
      const bound = await tx.agentBinding.count({
        where: {
          agentId: trigger.agentId,
          channel: { id: trigger.targetChannelId, deletedAt: null, archivedAt: null },
        },
      })
      if (bound === 0) {
        throw new TriggerLaunchOriginError('agent_channel_access_lost', 'its agent is no longer in the target channel')
      }
    }
    return { kind: 'ok', facts: {} }
  } catch (error) {
    if (!(error instanceof TriggerLaunchOriginError)) throw error
    return { kind: 'pause', reason: error.reason, message: error.message }
  }
}

const defaultSubjectThread: NonNullable<InternalEventFireHooks['subjectThread']> = async (tx, context) => {
  const subject = context.fire.subject
  if (!subject) throw new Error(`${context.entry.name} opens one thread per ${context.entry.subjectNoun}, and names none.`)
  const channel = await loadChannelPlace(tx, context.trigger)
  const thread = await ensureSubjectThread(tx, {
    triggerId: context.trigger.id,
    event: context.entry.name,
    subjectKey: subject.key,
    agentId: context.trigger.agentId,
    channelId: channel.id,
    title: subject.label,
  })
  return { threadId: thread.id, channel }
}

/**
 * The one thread a `fixed` event wakes the agent in: where its trigger reports
 * (D1). The fire stamps it as the delivery's `run_thread_id`, which is what a
 * run's tools compare with (`isOccurrenceThread`, `dev-build-tools.ts`).
 */
export const fixedThreadPlace = async (
  tx: Prisma.TransactionClient,
  trigger: InternalEventTriggerRow,
): Promise<InternalEventThreadPlace> => {
  const threadId = triggerReportThreadId(trigger)
  if (!threadId) throw new Error(`Trigger ${trigger.id} works in one thread, and names none.`)
  return { threadId, channel: await loadChannelPlace(tx, trigger) }
}

export const DEFAULT_FIRE_HOOKS: Required<Omit<InternalEventFireHooks, 'onResult'>> = {
  recheck: defaultRecheck,
  subjectThread: defaultSubjectThread,
  kickoff: renderInternalEventKickoff,
  runPurpose: ({ entry, subject }) => subject?.label.trim() || entry.description,
}

/**
 * The events whose fire differs from the default, by name: a public comment
 * rechecks its channel, its installer and its post, wakes in the post's
 * thread of the channel's activity room and says so. An event that keeps the
 * default adds nothing.
 */
export const INTERNAL_EVENT_FIRE_HOOKS: Readonly<Partial<Record<InternalEventName, InternalEventFireHooks>>> = {
  [SOCIAL_PAGE_COMMENT_EVENT.name]: socialPageCommentFireHooks,
  'clients.support_triage': supportHooks,
  'board.issue_arrived': boardIssueArrivedFireHooks,
}

/**
 * The event's fire hooks, each falling back to its default. A fixture a test
 * registered (`registerInternalEventFixture`) brings its own.
 */
export const fireHooksFor = (
  event: InternalEventName,
): Required<Omit<InternalEventFireHooks, 'onResult'>> & Pick<InternalEventFireHooks, 'onResult'> => {
  const own = INTERNAL_EVENT_FIRE_HOOKS[event]
    ?? (internalEventFixtureHooks(event).fire as InternalEventFireHooks | undefined)
    ?? {}
  return { ...DEFAULT_FIRE_HOOKS, ...own }
}
