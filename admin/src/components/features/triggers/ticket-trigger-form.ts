import {
  DEFAULT_TICKET_FOLLOW_KINDS,
  BoardResearchPolicySchema,
  type BoardResearchPolicy,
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

export type TicketInstructionSection = 'general'

export type TicketTriggerFormState = {
  boardResearch?: BoardResearchPolicy | null
  boardId: string
  /** Draft-only project choice; the server derives authority from boardId. */
  projectId?: string
  pickupColumnIds: string[]
  assignOnPickup: boolean
  followKinds: TicketFollowKind[]
  includeSourceEvents: boolean
  endOnTodo: boolean
  endOnDone: boolean
  endOnColumnIds: string[]
  admission?: 'legacy' | 'manual' | 'assignment_and_column'
  onAssignment: boolean
  typeIds: string[]
  instructions: Record<TicketInstructionSection, string>
}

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

const emptyInstructions = (): Record<TicketInstructionSection, string> => ({ general: '' })

export const getDefaultTicketState = (
  prefill?: { boardId?: string; pickupColumnIds?: string[] },
): TicketTriggerFormState => ({
  boardId: prefill?.boardId ?? '',
  pickupColumnIds: prefill?.pickupColumnIds ?? [],
  assignOnPickup: true,
  followKinds: [...DEFAULT_TICKET_FOLLOW_KINDS],
  includeSourceEvents: false,
  endOnTodo: false,
  endOnDone: true,
  endOnColumnIds: [],
  onAssignment: true,
  typeIds: [],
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
    ...(stored.boardResearch === undefined ? {} : { boardResearch: stored.boardResearch }),
    pickupColumnIds: stored.pickup?.columnIds ?? [],
    assignOnPickup: stored.pickup?.assignOnPickup ?? true,
    followKinds: [...stored.follow.kinds],
    includeSourceEvents: stored.follow.includeSourceEvents,
    endOnTodo: stored.endOn.some((end) => 'category' in end && end.category === 'todo'),
    endOnDone: stored.endOn.some((end) => 'category' in end && end.category === 'done'),
    endOnColumnIds: stored.endOn.flatMap((end) => ('id' in end ? [end.id] : [])),
    ...(stored.admission ? { admission: stored.admission } : {}),
    onAssignment: stored.onAssignment,
    typeIds: stored.typeIds,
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

export type TicketConfigResult =
  | { config: Record<string, unknown> }
  | { error: string; field: TicketFormField }

/** The typed `ticket_changed` config the create and update routes accept. */
export const buildTicketConfig = (state: TicketTriggerFormState): TicketConfigResult => {
  if (!state.boardId) return { error: triggerText('ticket.errors.board'), field: 'boardId' }
  if (state.admission === 'assignment_and_column' && !state.pickupColumnIds.length) {
    return { error: triggerText('ticket.bothHint'), field: 'pickup' }
  }
  const general = state.instructions.general.trim()
  if (!general) {
    return { error: triggerText('ticket.errors.instructions'), field: 'instructions' }
  }
  if (state.boardResearch && !BoardResearchPolicySchema.safeParse(state.boardResearch).success) {
    return { error: triggerText('ticket.research.incomplete'), field: 'boardResearch' }
  }
  return {
    config: {
      boardId: state.boardId,
      ...(state.admission ? { admission: state.admission } : {}),
      ...(state.boardResearch === undefined ? {} : { boardResearch: state.boardResearch }),
      pickup: state.pickupColumnIds.length > 0
        ? { assignOnPickup: state.assignOnPickup, columns: state.pickupColumnIds.map((id) => ({ id })) }
        : null,
      follow: { includeSourceEvents: state.includeSourceEvents, kinds: state.followKinds },
      endOn: [
        ...(state.endOnTodo ? [{ category: 'todo' }] : []),
        ...(state.endOnDone ? [{ category: 'done' }] : []),
        ...state.endOnColumnIds.map((id) => ({ id })),
      ],
      onAssignment: state.onAssignment,
      typeIds: state.typeIds,
      instructions: { general },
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
  | 'admission'
  | 'onAssignment'
  | 'typeIds'
  | 'instructions'
  | 'boardResearch'

const FIELD_ROOTS: readonly TicketFormField[] = [
  'targetChannelId', 'boardId', 'admission', 'pickup', 'follow', 'endOn', 'onAssignment', 'typeIds',
  'instructions',
  'boardResearch',
]

/** `pickup.columns[0]` → `pickup`: the field a refusal's path names, or null for one the editor has no field for. */
export const ticketRefusalField = (path: string): TicketFormField | null => refusalFieldIn(FIELD_ROOTS, path)

export type TicketFieldErrors = TriggerFieldErrors<TicketFormField>

/**
 * A `TRIGGER_CONFIG_REFUSED` answer's refusals, grouped by the field each
 * lands on, with whatever the editor cannot place kept for the form's banner.
 */
export const groupTicketRefusals = (details: unknown): { fields: TicketFieldErrors; rest: string[] } =>
  groupTriggerRefusals(details, ticketRefusalField, code =>
    code === 'assignmentConflict' || code === 'manualConflict' || code === 'nativeOnly' || code === 'noEpicTypes'
      ? triggerText(`ticket.${code}`) : undefined)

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
