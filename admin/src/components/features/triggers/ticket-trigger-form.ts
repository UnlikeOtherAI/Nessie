import {
  DEFAULT_TICKET_FOLLOW_KINDS,
  TICKET_QUIET_WAKE_MINUTES,
  TICKET_TRIGGER_LIMIT_CEILINGS,
  TICKET_TRIGGER_LIMIT_DEFAULTS,
  TICKET_WAITING_MACHINE_HOURS,
  TicketChangedWorkConfigSchema,
  type ColumnCategory,
  type TicketFollowKind,
} from '@nessie/schemas'

import type { ChannelRecord } from '../../../lib/api-client'
import { groupTriggerRefusals, refusalFieldIn, type TriggerFieldErrors } from './trigger-refusals'
import { triggerText } from '../../../lib/trigger-text'

/**
 * The `ticket_changed` half of the Triggers editor as form state, and the
 * typed config it posts (`TicketChangedTriggerConfigSchema`,
 * docs/standards/ticket-work.md → "A ticket trigger's configuration is
 * resolved on the server"). The editor picks columns, so it names them by id;
 * the server checks every field again and refuses field by field, and those
 * refusals land on the field they name (`ticketRefusalField`).
 */

export type TicketInstructionSection =
  | 'general'
  | 'onPickup'
  | 'onTicketChanged'
  | 'onSessionTurnEnded'
  | 'onReminder'
  | 'onQueued'

export type TicketTriggerFormState = {
  boardId: string
  pickupColumnIds: string[]
  assignOnPickup: boolean
  followKinds: TicketFollowKind[]
  includeSourceEvents: boolean
  endOnTodo: boolean
  endOnDone: boolean
  endOnColumnIds: string[]
  wakesPerTicket: string
  startsPerDay: string
  /** The quiet wake: on, after this many minutes; off posts null. */
  quietWakeEnabled: boolean
  quietWakeMinutes: string
  /** Hours work waits for its own offline machine before another machine of the pool may take it. */
  waitingMachineHours: string
  instructions: Record<TicketInstructionSection, string>
}

export const TICKET_INSTRUCTION_SECTIONS: readonly {
  key: TicketInstructionSection
}[] = [
  { key: 'general' },
  { key: 'onPickup' },
  { key: 'onTicketChanged' },
  { key: 'onReminder' },
  { key: 'onSessionTurnEnded' },
  { key: 'onQueued' },
]

/**
 * A neutral example: how sectioned instructions read, not what this agent
 * should do. Whoever sets the trigger up writes the real ones.
 */
export const ticketInstructionExample = (key: TicketInstructionSection): string | null =>
  key === 'general' || key === 'onPickup' || key === 'onTicketChanged'
    ? triggerText(`ticket.instructions.examples.${key}`)
    : null

export const TICKET_FOLLOW_KIND_OPTIONS: readonly { kind: TicketFollowKind }[] = [
  { kind: 'comment' },
  { kind: 'description' },
  { kind: 'moved' },
  { kind: 'thread_message' },
  { kind: 'document' },
  { kind: 'priority' },
  { kind: 'labels' },
  { kind: 'assignee' },
]

const emptyInstructions = (): Record<TicketInstructionSection, string> => ({
  general: '',
  onPickup: '',
  onQueued: '',
  onReminder: '',
  onSessionTurnEnded: '',
  onTicketChanged: '',
})

export const getDefaultTicketState = (
  prefill?: { boardId?: string; pickupColumnIds?: string[] },
): TicketTriggerFormState => ({
  boardId: prefill?.boardId ?? '',
  pickupColumnIds: prefill?.pickupColumnIds ?? [],
  assignOnPickup: true,
  followKinds: [...DEFAULT_TICKET_FOLLOW_KINDS],
  includeSourceEvents: false,
  endOnTodo: true,
  endOnDone: true,
  endOnColumnIds: [],
  wakesPerTicket: String(TICKET_TRIGGER_LIMIT_DEFAULTS.wakesPerTicket),
  startsPerDay: String(TICKET_TRIGGER_LIMIT_DEFAULTS.startsPerDay),
  quietWakeEnabled: true,
  quietWakeMinutes: String(TICKET_QUIET_WAKE_MINUTES.default),
  waitingMachineHours: String(TICKET_WAITING_MACHINE_HOURS.default),
  instructions: emptyInstructions(),
})

/** The stored, resolved config read back into the form. */
export const ticketStateFromConfig = (config: unknown): TicketTriggerFormState => {
  const parsed = TicketChangedWorkConfigSchema.safeParse(config)
  if (!parsed.success) return getDefaultTicketState()
  const stored = parsed.data
  const instructions = emptyInstructions()
  for (const [key, value] of Object.entries(stored.instructions ?? {})) {
    if (typeof value === 'string') instructions[key as TicketInstructionSection] = value
  }
  return {
    boardId: stored.boardId,
    pickupColumnIds: stored.pickup?.columnIds ?? [],
    assignOnPickup: stored.pickup?.assignOnPickup ?? true,
    followKinds: [...stored.follow.kinds],
    includeSourceEvents: stored.follow.includeSourceEvents,
    endOnTodo: stored.endOn.some((end) => 'category' in end && end.category === 'todo'),
    endOnDone: stored.endOn.some((end) => 'category' in end && end.category === 'done'),
    endOnColumnIds: stored.endOn.flatMap((end) => ('id' in end ? [end.id] : [])),
    wakesPerTicket: String(stored.limits.wakesPerTicket),
    startsPerDay: String(stored.limits.startsPerDay),
    quietWakeEnabled: stored.quietWakeMinutes !== null,
    quietWakeMinutes: String(stored.quietWakeMinutes ?? TICKET_QUIET_WAKE_MINUTES.default),
    waitingMachineHours: String(stored.waitingMachineHours),
    instructions,
  }
}

/** Whether a column would end the work — and so cannot also start it. */
export const columnEndsWork = (
  state: Pick<TicketTriggerFormState, 'endOnColumnIds' | 'endOnDone' | 'endOnTodo'>,
  column: { id: string; category: ColumnCategory },
): boolean =>
  (state.endOnTodo && column.category === 'todo')
  || (state.endOnDone && column.category === 'done')
  || state.endOnColumnIds.includes(column.id)

const readLimit = (value: string, ceiling: number): number | null => {
  const parsed = Number.parseInt(value, 10)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= ceiling ? parsed : null
}

/** The quiet wake's minutes, or undefined for a value the server would refuse. */
const readQuietMinutes = (value: string): number | undefined => {
  const parsed = Number(value.trim())
  return Number.isInteger(parsed) && parsed >= TICKET_QUIET_WAKE_MINUTES.min && parsed <= TICKET_QUIET_WAKE_MINUTES.max
    ? parsed
    : undefined
}

/** Hours of waiting for an offline machine, or undefined for a value the server would refuse. */
const readWaitingHours = (value: string): number | undefined => {
  const parsed = Number(value.trim())
  return Number.isInteger(parsed) && parsed >= TICKET_WAITING_MACHINE_HOURS.min
    && parsed <= TICKET_WAITING_MACHINE_HOURS.max
    ? parsed
    : undefined
}

export type TicketConfigResult =
  | { config: Record<string, unknown> }
  | { error: string; field: TicketFormField }

/** The typed `ticket_changed` config the create and update routes accept. */
export const buildTicketConfig = (state: TicketTriggerFormState): TicketConfigResult => {
  if (!state.boardId) return { error: triggerText('ticket.errors.board'), field: 'boardId' }
  const general = state.instructions.general.trim()
  if (!general) {
    return { error: triggerText('ticket.errors.instructions'), field: 'instructions' }
  }
  const wakesPerTicket = readLimit(state.wakesPerTicket, TICKET_TRIGGER_LIMIT_CEILINGS.wakesPerTicket)
  const startsPerDay = readLimit(state.startsPerDay, TICKET_TRIGGER_LIMIT_CEILINGS.startsPerDay)
  if (wakesPerTicket === null || startsPerDay === null) {
    return {
      error: triggerText('ticket.errors.limits', { max: TICKET_TRIGGER_LIMIT_CEILINGS.wakesPerTicket }),
      field: 'limits',
    }
  }
  const quietWakeMinutes = state.quietWakeEnabled ? readQuietMinutes(state.quietWakeMinutes) : null
  if (quietWakeMinutes === undefined) {
    return {
      error: triggerText('ticket.errors.quietWake', {
        min: TICKET_QUIET_WAKE_MINUTES.min, max: TICKET_QUIET_WAKE_MINUTES.max,
      }),
      field: 'quietWakeMinutes',
    }
  }
  const waitingMachineHours = readWaitingHours(state.waitingMachineHours)
  if (waitingMachineHours === undefined) {
    return {
      error: triggerText('ticket.errors.waitingMachine', {
        min: TICKET_WAITING_MACHINE_HOURS.min, max: TICKET_WAITING_MACHINE_HOURS.max,
      }),
      field: 'waitingMachineHours',
    }
  }
  const sections = Object.fromEntries(
    TICKET_INSTRUCTION_SECTIONS
      .map(({ key }) => [key, state.instructions[key].trim()] as const)
      .filter(([, text]) => text.length > 0),
  )
  return {
    config: {
      boardId: state.boardId,
      pickup: state.pickupColumnIds.length > 0
        ? { assignOnPickup: state.assignOnPickup, columns: state.pickupColumnIds.map((id) => ({ id })) }
        : null,
      follow: { includeSourceEvents: state.includeSourceEvents, kinds: state.followKinds },
      endOn: [
        ...(state.endOnTodo ? [{ category: 'todo' }] : []),
        ...(state.endOnDone ? [{ category: 'done' }] : []),
        ...state.endOnColumnIds.map((id) => ({ id })),
      ],
      quietWakeMinutes,
      waitingMachineHours,
      limits: { startsPerDay, wakesPerTicket },
      instructions: sections,
    },
  }
}

/** The editor's fields a server refusal can land on. */
export type TicketFormField =
  | 'targetChannelId'
  | 'boardId'
  | 'pickup'
  | 'follow'
  | 'endOn'
  | 'limits'
  | 'quietWakeMinutes'
  | 'waitingMachineHours'
  | 'instructions'

const FIELD_ROOTS: readonly TicketFormField[] = [
  'targetChannelId', 'boardId', 'pickup', 'follow', 'endOn', 'limits', 'quietWakeMinutes', 'waitingMachineHours',
  'instructions',
]

/** `pickup.columns[0]` → `pickup`: the field a refusal's path names, or null for one the editor has no field for. */
export const ticketRefusalField = (path: string): TicketFormField | null => refusalFieldIn(FIELD_ROOTS, path)

export type TicketFieldErrors = TriggerFieldErrors<TicketFormField>

/**
 * A `TRIGGER_CONFIG_REFUSED` answer's refusals, grouped by the field each
 * lands on, with whatever the editor cannot place kept for the form's banner.
 */
export const groupTicketRefusals = (details: unknown): { fields: TicketFieldErrors; rest: string[] } =>
  groupTriggerRefusals(details, ticketRefusalField)

/**
 * A channel a ticket or document trigger may work in: an ordinary, live,
 * public channel of a project. The server checks this again
 * (`resolveTriggerTargetChannel`, one rule for both types), and why it must
 * be public is said beside the field.
 */
export const isTicketTargetChannel = (channel: ChannelRecord): boolean =>
  channel.type === 'standard'
  && !channel.systemChannelType
  && !channel.isGroupDm
  && channel.scope !== 'standalone'
  && channel.visibility === 'public'
  && !channel.archivedAt
