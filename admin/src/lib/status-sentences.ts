import type {
  AgentStatus,
  AgentTriggerStatus,
  ArrivalWatchState,
  ExecutorCodingSessionStatus,
  ExecutorStatus,
  RunStatus,
} from '@nessie/schemas'
import type { AgentTriggerDeliveryRecord } from './api-client'
import type { ExecutorCompanionStatus } from './executor-companion'
import i18n from '../i18n/i18n'

/**
 * Every raw status enum the admin shows, said as words a person acts on
 * (docs/plans/2026-09-26-admin-ux-overhaul.md, R5 and §6.9).
 *
 * A page used to print the server's value: a trigger row read
 * `needs_reauthorization`, an app install `pending_setup`, a coding session
 * `waiting_for_input`. Each of those names a state and says nothing about what
 * to do. Here every state has a short `label` for a pill or a dot, a whole
 * `sentence` that carries the remedy where there is one, and the `tone` the
 * pill is drawn in. One module, so two pages cannot word the same state two
 * ways, and a value this module does not know reads as a plain "could not be
 * read" rather than leaking the enum onto the screen.
 *
 * Anything *connected* — an account, an app install, a sign-in — speaks in the
 * plan's five words ({@link CONNECTION_STATUS_WORDS}). Agents, schedules,
 * computers and sessions have states of their own, still in plain words.
 */

/** The five words everything connected is described in (plan §6.9). */
export const CONNECTION_STATUS_WORDS = [
  'Connected',
  'Needs attention',
  'Turned off',
  'Not finished',
  'Error',
] as const
export type ConnectionStatusWord = (typeof CONNECTION_STATUS_WORDS)[number]

/** The pill tones a status is drawn in — the same names `Pill` takes. */
export type StatusTone = 'accent' | 'danger' | 'info' | 'muted' | 'success' | 'warning'

export type StatusSentence = {
  /** A few words for a pill, a dot's label or a table cell. */
  label: string
  /** The whole sentence, ending in the remedy when there is one. */
  sentence: string
  tone: StatusTone
}

const UNKNOWN: StatusSentence = {
  label: 'Unknown',
  sentence: 'Its state could not be read. Refresh the page to try again.',
  tone: 'muted',
}

const translated = (key: string, fallback: string): string =>
  i18n.isInitialized ? i18n.t(key, { ns: 'statusSentences', defaultValue: fallback }) : fallback

const known = <T extends string>(
  table: Record<T, StatusSentence>,
  value: string,
  section: string,
): StatusSentence => {
  const found = Object.prototype.hasOwnProperty.call(table, value)
  const base = found ? table[value as T] : UNKNOWN
  const key = found ? `${section}.${value}` : 'unknown'
  return {
    ...base,
    label: translated(`${key}.label`, base.label),
    sentence: translated(`${key}.sentence`, base.sentence),
  }
}

// ─── Agents ─────────────────────────────────────────────────────────────────

const AGENT: Record<AgentStatus, StatusSentence> = {
  error: {
    label: 'Error',
    sentence: 'Its last run failed. The reason is under Activity.',
    tone: 'danger',
  },
  executing: { label: 'Working', sentence: 'Working on a request right now.', tone: 'accent' },
  idle: { label: 'Idle', sentence: 'Idle and ready for its next request.', tone: 'muted' },
  offline: {
    label: 'Offline',
    sentence: 'Offline, so it cannot start new work right now.',
    tone: 'muted',
  },
  thinking: { label: 'Thinking', sentence: 'Thinking about its next step.', tone: 'accent' },
  waiting_approval: {
    label: 'Waiting for approval',
    sentence: 'Waiting for someone to approve a step in its conversation.',
    tone: 'warning',
  },
  waiting_input: {
    label: 'Waiting for an answer',
    sentence: 'Waiting for someone to answer its question in the conversation.',
    tone: 'warning',
  },
}

export const agentStatusSentence = (status: AgentStatus | string): StatusSentence =>
  known(AGENT, status, 'agent')

// ─── Schedules and triggers ─────────────────────────────────────────────────

const TRIGGER: Record<AgentTriggerStatus, StatusSentence> = {
  active: { label: 'On', sentence: 'On: it runs whenever it is due.', tone: 'success' },
  error: {
    label: 'Error',
    sentence: 'Error: it has stopped running. Open it to see why.',
    tone: 'danger',
  },
  needs_reauthorization: {
    label: 'Needs attention',
    sentence: 'Needs attention: reauthorize it to run again.',
    tone: 'warning',
  },
  paused: {
    label: 'Turned off',
    sentence: 'Turned off: resume it to run again.',
    tone: 'warning',
  },
}

export const triggerStatusSentence = (status: AgentTriggerStatus | string): StatusSentence =>
  known(TRIGGER, status, 'trigger')

const TRIGGER_DONE: StatusSentence = {
  label: 'Done',
  sentence: 'Done: it was set to run once and that time has passed. Give it a new time to run it again.',
  tone: 'muted',
}

const TRIGGER_WATCH: Record<ArrivalWatchState, StatusSentence> = {
  watching: { label: 'Watching', sentence: 'Watching: your assistant tells you when it arrives.', tone: 'info' },
  arrived: { label: 'Arrived', sentence: 'Arrived: your assistant told you in your conversation.', tone: 'success' },
  ended: { label: 'Ended', sentence: 'Ended: it is no longer watching. Ask your assistant to watch again.', tone: 'muted' },
}

/**
 * A trigger's state as a surface shows it. A done one-off schedule outranks
 * its stored status, which stays On or Turned off after its one run — the
 * server says which triggers are done (`AgentTriggerRecord.done`), so no
 * surface works it out from a status and a missing next run. An arrival
 * watch's state (`AgentTriggerRecord.watchState`) outranks it the same way,
 * except that a watch someone has turned off or that has stopped on an error
 * still says so while it would otherwise be watching.
 * A schedule paused by repeated failures always shows the recovery action.
 */
export const triggerStateSentence = (
  trigger: {
    done?: boolean
    status: AgentTriggerStatus | string
    scheduledFailures?: { paused: boolean }
    watchState?: ArrivalWatchState
  },
): StatusSentence => {
  if (trigger.scheduledFailures?.paused) {
    return {
      label: i18n.t('circuit.paused', { ns: 'triggers' }),
      sentence: i18n.t('circuit.resumeHelp', { ns: 'triggers' }),
      tone: 'danger',
    }
  }
  const watch = trigger.watchState
  if (watch && (watch !== 'watching' || trigger.status === 'active')) {
    return {
      ...TRIGGER_WATCH[watch],
      label: translated(`trigger.watch.${watch}.label`, TRIGGER_WATCH[watch].label),
      sentence: translated(`trigger.watch.${watch}.sentence`, TRIGGER_WATCH[watch].sentence),
    }
  }
  return trigger.done
    ? {
        ...TRIGGER_DONE,
        label: translated('trigger.done.label', TRIGGER_DONE.label),
        sentence: translated('trigger.done.sentence', TRIGGER_DONE.sentence),
      }
    : triggerStatusSentence(trigger.status)
}

// The API also answers `skipped_overlap` (a fire recorded while the previous
// run was still going), which the shared client type does not list yet.
const DELIVERY: Record<AgentTriggerDeliveryRecord['status'] | 'skipped_overlap', StatusSentence> = {
  delivered: { label: 'Delivered', sentence: 'Delivered: the run started.', tone: 'success' },
  failed: {
    label: 'Failed',
    sentence: 'Failed: the run did not start. The reason is beside it.',
    tone: 'danger',
  },
  pending: { label: 'Waiting', sentence: 'Waiting to start the run.', tone: 'warning' },
  skipped: {
    label: 'Skipped',
    sentence: 'Skipped: nothing needed to run this time.',
    tone: 'muted',
  },
  skipped_overlap: {
    label: 'Skipped',
    sentence: 'Skipped: the previous run was still going.',
    tone: 'muted',
  },
}

export const deliveryStatusSentence = (
  status: AgentTriggerDeliveryRecord['status'] | string,
): StatusSentence => known(DELIVERY, status, 'delivery')

/**
 * Which door a delivery came through. The column is an open string the
 * dispatchers write (`TicketTriggerDeliverySourceSchema` names the ticket
 * ones), so an unknown source reads as the words of its own name; no source
 * at all is a person's Run now.
 */
const DELIVERY_SOURCE: Record<string, string> = {
  binding: 'Machine access',
  dequeue: 'Its turn in the queue',
  document: 'Document change',
  event: 'System event',
  follow: 'Ticket update',
  internal_event: 'Internal event',
  machine: 'Its computer came back online',
  manual: 'Run now',
  pickup: 'Ticket moved to start work',
  quiet: 'Quiet check-in',
  reminder: 'Reminder',
  scheduler: 'Schedule',
  session: 'Coding session update',
  webhook: 'Webhook call',
}

export const deliverySourceWords = (source: string | undefined): string => {
  if (!source || source === 'explicit_human_start') return translated('deliverySource.manual', DELIVERY_SOURCE.manual ?? 'Run now')
  return Object.prototype.hasOwnProperty.call(DELIVERY_SOURCE, source)
    ? translated(`deliverySource.${source}`, DELIVERY_SOURCE[source] ?? source)
    : source.replaceAll('_', ' ')
}

/** The run a delivery started, once it is anything but finished. */
const RUN: Record<RunStatus, StatusSentence> = {
  cancelled: { label: 'Run cancelled', sentence: 'The run was cancelled.', tone: 'muted' },
  completed: { label: 'Run finished', sentence: 'The run finished.', tone: 'success' },
  failed: { label: 'Run failed', sentence: 'The run failed.', tone: 'danger' },
  pending: { label: 'Run waiting to start', sentence: 'The run is waiting to start.', tone: 'info' },
  running: { label: 'Run in progress', sentence: 'The run is in progress.', tone: 'accent' },
  waiting_approval: {
    label: 'Run waiting for approval',
    sentence: 'The run is waiting for someone to approve a step.',
    tone: 'warning',
  },
  waiting_input: {
    label: 'Run waiting for an answer',
    sentence: 'The run is waiting for an answer to a question it asked.',
    tone: 'warning',
  },
}

export const runStatusSentence = (status: RunStatus | string): StatusSentence =>
  known(RUN, status, 'run')

// ─── Computers and their sessions ───────────────────────────────────────────

const COMPUTER: Record<ExecutorStatus, StatusSentence> = {
  draining: {
    label: 'Finishing',
    sentence: 'Finishing the work it has before it stops.',
    tone: 'warning',
  },
  error: {
    label: 'Error',
    sentence: 'Error: it reported a problem. Check it on the computer.',
    tone: 'danger',
  },
  offline: {
    label: 'Offline',
    sentence: 'Offline: work for it waits until it connects again.',
    tone: 'muted',
  },
  online: { label: 'Online', sentence: 'Online and ready for work.', tone: 'success' },
  paused: {
    label: 'Turned off',
    sentence: 'Turned off: its administrators resume it from the Computer menu.',
    tone: 'warning',
  },
  pending_pairing: {
    label: 'Not finished',
    sentence: 'Not finished: keep Nessie Computer open on it until it connects.',
    tone: 'warning',
  },
  revoked: {
    label: 'Disconnected',
    sentence: 'Disconnected: pair it again to use it.',
    tone: 'danger',
  },
}

export const computerStatusSentence = (status: ExecutorStatus | string): StatusSentence =>
  known(COMPUTER, status, 'computer')

const SESSION: Record<ExecutorCodingSessionStatus, StatusSentence> = {
  closed: { label: 'Closed', sentence: 'Closed.', tone: 'muted' },
  // An existing session the computer found but cannot watch from the inside.
  unknown: {
    label: 'State unknown',
    sentence: 'State unknown: the computer found this session but cannot see what it is doing.',
    tone: 'muted',
  },
  failed: { label: 'Failed', sentence: 'Failed: the session stopped with an error.', tone: 'danger' },
  interrupted: {
    label: 'Interrupted',
    sentence: 'Interrupted: the session stopped before it finished.',
    tone: 'warning',
  },
  starting: { label: 'Starting', sentence: 'Starting on the computer.', tone: 'muted' },
  waiting_for_input: {
    label: 'Waiting for input',
    sentence: 'Waiting for input in the session.',
    tone: 'info',
  },
  working: { label: 'Working', sentence: 'Working.', tone: 'accent' },
}

export const sessionStatusSentence = (status: ExecutorCodingSessionStatus | string): StatusSentence =>
  known(SESSION, status, 'session')

/**
 * Why a session stopped or was closed. The wire keeps an open categorical
 * grammar (a daemon may report a reason this build has not met), so a known
 * reason reads as words and an unknown one as the words of its own name.
 */
const SESSION_REASON: Record<string, string> = {
  access_revoked: 'its access to the computer was withdrawn',
  agent_missing: 'its coding agent is not installed on the computer',
  executor_paused: 'the computer was turned off',
  executor_revoked: 'the computer was disconnected',
  host_lost: 'the computer lost track of it',
  lease_ended: 'the conversation using the computer ended',
  machine_reassigned: 'its work moved to another computer',
  mover_lost_access: 'the person whose move started it can no longer edit the board',
  person: 'someone closed it',
  policy_ended: 'its standing access ended',
  policy_suspended: 'its standing access was suspended',
  ticket_left_flow: 'its ticket reached an end column',
  goal_completed: 'its explicit goal was completed',
  trigger_changed: 'its trigger was changed or turned off',
  work_limit: 'it reached one of its work limits',
}

/** The desktop app's own executor process, on "On this computer". */
const COMPANION: Record<ExecutorCompanionStatus['daemonStatus'], string> = {
  awaiting_confirmation: 'Waiting for you to confirm it on this computer',
  running: 'Running',
  stopped: 'Stopped',
  stopping: 'Stopping',
}

export const companionStatusWords = (status: string): string =>
  Object.prototype.hasOwnProperty.call(COMPANION, status)
    ? translated(`companion.${status}`, COMPANION[status as ExecutorCompanionStatus['daemonStatus']])
    : translated('unknown.label', UNKNOWN.label)

/** Why no computer can take a run, as the end of "No computer ready: …". */
const AVAILABILITY_REASON: Record<string, string> = {
  credential_unavailable: 'a sign-in the computer needs is missing',
  descriptor_unreviewed: 'its owner has not approved this on the computer yet',
  executor_not_discoverable: 'no computer is shared with this agent here',
  executor_offline: 'the computers it could use are offline',
  owner_paused: 'its owner paused the computer it would use',
  local_policy_denied: 'the computer’s own settings do not allow it',
  logical_tool_ungranted: 'the agent has not been given this tool',
  operation_ungranted: 'the agent may not do this on any computer',
  scope_mismatch: 'no computer is shared with this project',
}

export const availabilityReasonWords = (reason: string | undefined): string =>
  reason && Object.prototype.hasOwnProperty.call(AVAILABILITY_REASON, reason)
    ? translated(`availability.${reason}`, AVAILABILITY_REASON[reason] ?? reason)
    : translated('availability.other', 'no computer that can do this is online')

export const sessionReasonWords = (reason: string): string =>
  Object.prototype.hasOwnProperty.call(SESSION_REASON, reason)
    ? translated(`sessionReason.${reason}`, SESSION_REASON[reason] ?? reason)
    : reason.replaceAll('_', ' ')

// ─── Anything connected ─────────────────────────────────────────────────────

/**
 * The spellings the connected things use today, each folded onto one of the
 * five words: an app install (`connecting` … `disabled`), its lifecycle
 * (`pending_setup`, `active`, `paused`), and an account's sign-in
 * (`needs_reauthorization`, `disconnected`).
 */
export type ConnectionStatusValue =
  | 'active'
  | 'connected'
  | 'connecting'
  | 'disabled'
  | 'disconnected'
  | 'error'
  | 'expired'
  | 'needs_reauthorization'
  | 'paused'
  | 'pending_setup'

const connected: StatusSentence = {
  label: 'Connected',
  sentence: 'Connected and working.',
  tone: 'success',
}
const notFinished: StatusSentence = {
  label: 'Not finished',
  sentence: 'Not finished: complete the connection to use it.',
  tone: 'accent',
}
const needsAttention: StatusSentence = {
  label: 'Needs attention',
  sentence: 'Needs attention: sign in again to reconnect it.',
  tone: 'warning',
}
const turnedOff: StatusSentence = {
  label: 'Turned off',
  sentence: 'Turned off: connect it again to use it.',
  tone: 'muted',
}
const failed: StatusSentence = {
  label: 'Error',
  sentence: 'Error: reconnect it, or check its settings.',
  tone: 'danger',
}

const CONNECTION: Record<ConnectionStatusValue, StatusSentence> = {
  active: connected,
  connected,
  connecting: notFinished,
  disabled: turnedOff,
  disconnected: turnedOff,
  error: failed,
  expired: needsAttention,
  needs_reauthorization: needsAttention,
  paused: turnedOff,
  pending_setup: notFinished,
}

export const connectionStatusSentence = (status: ConnectionStatusValue | string): StatusSentence =>
  known(CONNECTION, status, 'connection')
