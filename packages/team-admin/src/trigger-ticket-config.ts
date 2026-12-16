import { boardColumnDisplayName } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { resolvePrivateTicketBoardAuthority, type PrivateTicketOwnerGrant } from '@nessie/runtime'
import {
  TicketChangedStoredConfigSchema,
  TicketChangedTriggerConfigSchema,
  TicketChangedWorkConfigSchema,
  type TicketChangedTriggerConfig,
  type TicketEndOn,
} from '@nessie/schemas'

import {
  refusalsFromZodError,
  TriggerConfigRefusalError,
  type TriggerConfigRefusal,
} from './trigger-config-refusal.js'
import { resolveTriggerTargetChannel } from './trigger-target-channel.js'

/**
 * A `ticket_changed` trigger's configuration, resolved on the server
 * (docs/plans/2026-09-23-ticket-driven-agents/triggers.md, "Configuration";
 * docs/standards/ticket-work.md).
 *
 * The project comes from the target channel, never from the caller; the board
 * may be left out when that project has one; a column may be named by id, by
 * name or by category, and is stored by id. Every refusal names the field and
 * what exists instead, so a person or a model can fix the one thing that is
 * wrong. Resolution runs inside the write's transaction, because the
 * one-pickup-per-column rule takes a lock on the board.
 */

type Column = { category: string; id: string; name: string }
type Board = { managedSourceId: string | null; columns: Column[]; id: string; name: string; projectId: string }

export type TicketTriggerResolution = {
  /** The stored config (`TicketChangedStoredConfigSchema`), workflow instructions included. */
  config: Record<string, unknown>
  scopeBoardId: string
  scopeProjectId: string
  targetChannelId: string
}

export type TicketTriggerResolveInput = {
  ownerGrant?: PrivateTicketOwnerGrant
  agent: { id: string; name: string; organizationId: string }
  /** The client config, server-owned keys already stripped. */
  config: Record<string, unknown>
  /** Whether the trigger is enabled once this write lands. */
  enabled: boolean
  /** The trigger being edited, which never conflicts with itself. */
  excludeTriggerId?: string
  nextRunAt?: string | null
  targetChannelId?: string | null
  targetThreadId?: string | null
}

const refuse = (path: string, reason: string, code?: TriggerConfigRefusal['code']): never => {
  throw new TriggerConfigRefusalError([{ path, reason, ...(code ? { code } : {}) }])
}

const columnList = (board: Board): string =>
  `(columns: ${board.columns.map(boardColumnDisplayName).join(', ')})`

/** The advisory lock that serializes pickup-column claims on one board. */
const lockBoardPickups = async (tx: Prisma.TransactionClient, boardId: string): Promise<void> => {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ticket-trigger-pickup:${boardId}`}, 0))`,
  )
}

const TICKET_CHANNEL_WORDING = {
  missing: 'a ticket trigger needs the channel its work threads open in: a public channel of the board\'s '
    + 'project that the agent is bound to',
  subject: 'a ticket trigger',
  whyPublic: 'everyone who can read a ticket can open its work thread',
}

const resolveChannel = (tx: Prisma.TransactionClient, input: TicketTriggerResolveInput) =>
  resolveTriggerTargetChannel(tx, {
    agent: input.agent,
    targetChannelId: input.targetChannelId,
    wording: TICKET_CHANNEL_WORDING,
  })

const boardSelect = {
  managedSourceId: true,
  columns: { orderBy: { position: 'asc' }, select: { category: true, id: true, name: true, iconEmoji: true } },
  id: true,
  name: true,
  projectId: true,
} satisfies Prisma.BoardSelect

const resolveBoard = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  channel: { label: string; project: { name: string }; projectId: string },
  boardId: string | undefined,
): Promise<Board> => {
  if (boardId) {
    const board = await tx.board.findFirst({ where: { id: boardId, organizationId }, select: boardSelect })
    if (!board) return refuse('boardId', 'no such board in this organisation')
    if (board.projectId !== channel.projectId) {
      return refuse(
        'boardId',
        `board ${board.name} is in another project than #${channel.label} (project ${channel.project.name}); `
        + 'a ticket trigger works a board of its channel\'s project',
      )
    }
    return board
  }
  const boards = await tx.board.findMany({
    where: { projectId: channel.projectId },
    orderBy: { position: 'asc' },
    select: boardSelect,
  })
  if (boards.length === 1) return boards[0]!
  if (boards.length === 0) return refuse('boardId', `project ${channel.project.name} has no board yet`)
  return refuse(
    'boardId',
    `project ${channel.project.name} has ${boards.length} boards, so name one: `
    + boards.map((board) => `${board.name} (boardId=${board.id})`).join(', '),
  )
}

type PickupColumn = { column: Column; index: number }

const resolvePickup = (
  board: Board,
  columns: NonNullable<TicketChangedTriggerConfig['pickup']>['columns'],
  refusals: TriggerConfigRefusal[],
): PickupColumn[] => columns.flatMap((ref, index): PickupColumn[] => {
  const path = `pickup.columns[${index}]`
  if ('id' in ref) {
    const column = board.columns.find((candidate) => candidate.id === ref.id)
    if (column) return [{ column, index }]
    refusals.push({ path, reason: `no column with id ${ref.id} on board ${board.name} ${columnList(board)}` })
    return []
  }
  if ('name' in ref) {
    const wanted = ref.name.trim().toLowerCase()
    const matches = board.columns.filter((candidate) => candidate.name.trim().toLowerCase() === wanted)
    if (matches.length === 1) return [{ column: matches[0]!, index }]
    refusals.push({
      path,
      reason: matches.length === 0
        ? `no column "${ref.name}" on board ${board.name} ${columnList(board)}`
        : `board ${board.name} has ${matches.length} columns named "${ref.name}"; name one by its id`,
    })
    return []
  }
  const matches = board.columns.filter((candidate) => candidate.category === ref.category)
  if (matches.length === 0) {
    refusals.push({ path, reason: `board ${board.name} has no ${ref.category} column ${columnList(board)}` })
  }
  return matches.map((column) => ({ column, index }))
})

const endsWork = (column: Column, endOn: readonly TicketEndOn[]): boolean =>
  endOn.some((end) => ('id' in end ? end.id === column.id : end.category === column.category))

const checkEndOn = (board: Board, endOn: readonly TicketEndOn[], refusals: TriggerConfigRefusal[]): void => {
  endOn.forEach((end, index) => {
    if ('id' in end && !board.columns.some((column) => column.id === end.id)) {
      refusals.push({
        path: `endOn[${index}]`,
        reason: `no column with id ${end.id} on board ${board.name} ${columnList(board)}`,
      })
    }
  })
}

const triggerLabel = (trigger: { agent: { name: string } | null; name: string | null }): string =>
  `"${trigger.name ?? 'unnamed ticket trigger'}"${trigger.agent ? ` of ${trigger.agent.name}` : ''}`

/**
 * Enabled rules may share a column only for disjoint ticket types. Assignment
 * rules for the same agent must also have disjoint types. The board lock keeps
 * concurrent writes from accepting overlapping starts.
 */
const checkPickupConflicts = async (
  tx: Prisma.TransactionClient,
  input: { board: Board; excludeTriggerId?: string; pickup: readonly PickupColumn[];
    agentId: string; privateAgent?: boolean; admission?: TicketChangedTriggerConfig['admission'];
    onAssignment: boolean; typeIds: readonly string[] },
  refusals: TriggerConfigRefusal[],
): Promise<void> => {
  await lockBoardPickups(tx, input.board.id)
  const others = await tx.agentTrigger.findMany({
    where: {
      enabled: true,
      scopeBoardId: input.board.id,
      // A private rule only consumes an assignment to its own agent. Neither
      // side may learn about or block the other agent's rules.
      OR: [{ agentId: input.agentId }, ...(input.privateAgent ? [] : [{ agent: { visibility: 'team' as const } }])],
      type: 'ticket_changed',
      ...(input.excludeTriggerId ? { id: { not: input.excludeTriggerId } } : {}),
    },
    select: { agentId: true, agent: { select: { name: true } }, config: true, id: true, name: true },
  })
  for (const other of others) {
    const parsed = TicketChangedStoredConfigSchema.safeParse(other.config)
    if (!parsed.success) continue
    const overlaps = input.typeIds.length === 0 || parsed.data.typeIds.length === 0
      || input.typeIds.some((id) => parsed.data.typeIds.includes(id))
    if (!overlaps) continue
    const combined = input.admission === 'assignment_and_column'
    const otherCombined = parsed.data.admission === 'assignment_and_column'
    const manualConflict = input.admission === 'manual' || parsed.data.admission === 'manual'
    if (manualConflict && (input.onAssignment || input.pickup.length || input.admission === 'manual')
      && (parsed.data.onAssignment || parsed.data.pickup || parsed.data.admission === 'manual')) {
      refusals.push({ path: 'admission', triggerId: other.id,
        code: 'manualConflict', reason: 'Run now needs ticket types without another start rule on this board.' })
    } else if (input.onAssignment && parsed.data.onAssignment
      && (combined !== otherCombined || (!combined && other.agentId === input.agentId))) {
      refusals.push({ path: input.privateAgent ? 'onAssignment' : 'admission', triggerId: other.id,
        code: 'assignmentConflict', reason: other.agentId !== input.agentId
          ? 'Another assignment rule covers these ticket types on this board. Choose different types.'
          : `Assignment to this agent already starts ${triggerLabel(other)} for these ticket types` })
    }
    const claimed = new Set(parsed.data.pickup?.columnIds ?? [])
    for (const { column, index } of input.pickup) {
      if (!claimed.has(column.id)) continue
      refusals.push({
        path: `pickup.columns[${index}]`,
        reason: `column "${boardColumnDisplayName(column)}" is already a start-work column of the enabled trigger `
          + `${triggerLabel(other)} (triggerId=${other.id}), and two agents would start on the same ticket. `
          + 'Disable that trigger, or pick another column',
        triggerId: other.id,
      })
    }
  }
}

/**
 * Resolve and check a `ticket_changed` trigger's config, or throw
 * `TriggerConfigRefusalError` naming every field that is wrong. Call it inside
 * the transaction that writes the trigger.
 */
export const resolveTicketChangedTrigger = async (
  tx: Prisma.TransactionClient,
  input: TicketTriggerResolveInput,
): Promise<TicketTriggerResolution> => {
  const refusals: TriggerConfigRefusal[] = []
  if (input.targetThreadId) {
    refusals.push({
      path: 'targetThreadId',
      reason: 'a ticket trigger opens one thread per ticket in its channel; give targetChannelId only',
    })
  }
  if (input.nextRunAt) {
    refusals.push({ path: 'nextRunAt', reason: 'a ticket trigger runs when a ticket changes, not on a schedule' })
  }
  const parsed = TicketChangedTriggerConfigSchema.safeParse(input.config)
  if (!parsed.success) refusals.push(...refusalsFromZodError(parsed.error))
  if (refusals.length > 0 || !parsed.success) throw new TriggerConfigRefusalError(refusals)
  const config = parsed.data

  if (config.admission === 'assignment_and_column'
    && (!config.onAssignment || !config.pickup || config.pickup.assignOnPickup)) {
    return refuse('admission', 'Choose assignment and at least one column, and turn off automatic assignment.')
  }
  if (config.admission === 'manual' && (config.onAssignment || config.pickup)) {
    return refuse('admission', 'Run now requires onAssignment off and no pickup columns.')
  }
  const privateAgent = await tx.agent.findFirst({
    where: { id: input.agent.id, organizationId: input.agent.organizationId, visibility: 'private' },
    select: { id: true },
  })
  const privateScope = privateAgent ? await (async () => {
    if (!config.onAssignment || config.pickup) return refuse('onAssignment',
      'private ticket work starts only from an explicit assignment; enable onAssignment and omit pickup')
    if (!config.boardId) return refuse('boardId', 'a private ticket worker needs an explicit board')
    if (!input.targetChannelId) return refuse('targetChannelId', 'choose this private agent\'s owner home')
    const authority = await resolvePrivateTicketBoardAuthority(tx, {
      organizationId: input.agent.organizationId, agentId: input.agent.id,
      boardId: config.boardId, targetChannelId: input.targetChannelId,
    }, { ownerGrant: input.ownerGrant })
    if (!authority) return refuse('targetChannelId',
      'private ticket work needs the canonical owner home and live owner access to this board and team')
    return {
      board: await tx.board.findUniqueOrThrow({ where: { id: authority.boardId }, select: boardSelect }),
      channel: { id: authority.channelId, projectId: authority.projectId },
    }
  })() : null
  const ordinaryChannel = privateScope ? null : await resolveChannel(tx, input)
  const channel = privateScope?.channel ?? ordinaryChannel!
  const board = privateScope ? privateScope.board
    : await resolveBoard(tx, input.agent.organizationId, ordinaryChannel!, config.boardId)
  const guarded = config.admission === 'manual' || config.admission === 'assignment_and_column'
  if (guarded && board.managedSourceId) return refuse('boardId', 'Choose a native board for this start rule.', 'nativeOnly')
  if (config.typeIds.length > 0) {
    const types = await tx.taskType.findMany({
      where: { id: { in: config.typeIds }, boardId: board.id }, select: { id: true, role: true },
    })
    if (guarded && types.some(type => type.role === 'epic')) {
      return refuse('typeIds', 'Choose ticket types other than epics.', 'noEpicTypes')
    }
    if (new Set(types.map((type) => type.id)).size !== new Set(config.typeIds).size) {
      refusals.push({ path: 'typeIds', reason: 'every ticket type must belong to this board' })
    }
  }
  const pickup = config.pickup ? resolvePickup(board, config.pickup.columns, refusals) : []
  checkEndOn(board, config.endOn, refusals)
  if (config.boardResearch) {
    const ready = board.columns.find(column => column.id === config.boardResearch?.readyColumnId)
    if (!config.pickup?.assignOnPickup || !ready || ready.category !== 'review'
      || endsWork(ready, config.endOn) || pickup.some(entry => entry.column.id === ready.id)) {
      refusals.push({ path: 'boardResearch', reason: 'Serial research needs assignment on pickup, '
        + 'and a Review column that neither starts nor ends research before the explicit handoff.' })
    }
  }
  for (const { column, index } of pickup) {
    if (!endsWork(column, config.endOn)) continue
    refusals.push({
      path: `pickup.columns[${index}]`,
      reason: `column "${boardColumnDisplayName(column)}" ends the work (endOn), so it cannot also start it`,
    })
  }
  if (refusals.length > 0) throw new TriggerConfigRefusalError(refusals)
  if (input.enabled && (pickup.length > 0 || config.onAssignment || config.admission === 'manual')) {
    await checkPickupConflicts(tx, { board, excludeTriggerId: input.excludeTriggerId, pickup,
      agentId: input.agent.id, privateAgent: Boolean(privateAgent), admission: config.admission,
      onAssignment: config.onAssignment, typeIds: config.typeIds }, refusals)
    if (refusals.length > 0) throw new TriggerConfigRefusalError(refusals)
  }

  const combined = config.admission === 'assignment_and_column'
  const columnIds = [...new Set(pickup.map(({ column }) => column.id))]
  return {
    config: {
      boardId: board.id,
      ...(config.boardResearch === undefined ? {} : { boardResearch: config.boardResearch }),
      ...(config.admission ? { admission: config.admission } : {}),
      ...(combined ? { combinedColumnIds: columnIds } : {}),
      onAssignment: !combined && config.onAssignment,
      typeIds: config.typeIds,
      pickup: !combined && config.pickup ? { assignOnPickup: config.pickup.assignOnPickup, columnIds } : null,
      follow: config.follow,
      endOn: config.endOn,
      instructions: config.instructions,
    },
    scopeBoardId: board.id,
    scopeProjectId: channel.projectId,
    targetChannelId: channel.id,
  }
}

/**
 * A stored config written back in the typed input's words, so an update can
 * change one key and have the rest resolved again as they were: the board and
 * the pickup columns by id, everything else as stored. A config that no longer
 * parses keeps nothing, and the update then has to give every key.
 */
export const ticketChangedConfigAsInput = (stored: unknown): Record<string, unknown> => {
  const parsed = TicketChangedWorkConfigSchema.safeParse(stored)
  if (!parsed.success) return {}
  const { boardId, boardResearch, endOn, follow, instructions, pickup,
    onAssignment, typeIds } = parsed.data
  return {
    boardId,
    ...(boardResearch === undefined ? {} : { boardResearch }),
    ...(parsed.data.admission ? { admission: parsed.data.admission } : {}),
    onAssignment,
    typeIds,
    endOn,
    follow,
    pickup: pickup
      ? { assignOnPickup: pickup.assignOnPickup, columns: pickup.columnIds.map((id) => ({ id })) }
      : null,
    ...(instructions ? { instructions } : {}),
  }
}

/** The keys of the config that are objects, which an edit merges one level deep. */
const NESTED_CONFIG_KEYS = ['follow', 'instructions', 'pickup'] as const

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * An edit's config patch laid over the stored config in the input's words
 * (`ticketChangedConfigAsInput`): a top-level key replaces, and an object key
 * — `follow`, `instructions`, `pickup` — merges one level deep, so a
 * patch naming `follow.kinds` keeps the `follow.includeSourceEvents` a person
 * chose. `pickup: null`
 * still clears the start-work columns, and an array is replaced whole.
 */
export const mergeTicketConfigPatch = (
  stored: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { ...stored, ...patch }
  for (const key of NESTED_CONFIG_KEYS) {
    const before = stored[key]
    const next = patch[key]
    if (isPlainObject(before) && isPlainObject(next)) merged[key] = { ...before, ...next }
  }
  return merged
}

/**
 * Why a stored `ticket_changed` trigger may not be switched back on without
 * an edit (a resume), or null when it may. The stored config is resolved
 * exactly as a create or an edit would resolve it — a live, ordinary, public
 * target channel the agent is in, instructions, a board of that channel's
 * project, one enabled pickup per column — so a resume never enables a
 * trigger in a state a create would refuse: a board watcher migrated with no
 * channel and no instructions, say, or one whose channel went private. Call
 * it inside the transaction that enables the trigger.
 */
export const ticketTriggerResumeRefusal = async (
  tx: Prisma.TransactionClient,
  trigger: {
    agent: { id: string; name: string; organizationId: string | null } | null
    config: unknown
    id: string
    targetChannelId: string | null
  },
  ownerGrant?: PrivateTicketOwnerGrant,
): Promise<string | null> => {
  const agent = trigger.agent
  if (!agent?.organizationId) return 'This ticket trigger\'s agent is gone, so it cannot be resumed.'
  try {
    await resolveTicketChangedTrigger(tx, {
      agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
      config: ticketChangedConfigAsInput(trigger.config),
      enabled: true,
      excludeTriggerId: trigger.id,
      ownerGrant,
      targetChannelId: trigger.targetChannelId,
    })
    return null
  } catch (error) {
    if (!(error instanceof TriggerConfigRefusalError)) throw error
    return `Edit this ticket trigger before resuming it — ${
      error.refusals.map((refusal) => `${refusal.path}: ${refusal.reason}`).join('; ')}.`
  }
}

/**
 * The one-pickup rule for a trigger being switched back on without an edit
 * (a resume): its stored pickup columns against every other enabled trigger
 * on its board. Returns the refusal sentence, or null. Call it inside the
 * transaction that enables the trigger.
 */
export const ticketTriggerPickupConflict = async (
  tx: Prisma.TransactionClient,
  trigger: { config: unknown; id: string; scopeBoardId: string | null },
): Promise<string | null> => {
  const parsed = TicketChangedStoredConfigSchema.safeParse(trigger.config)
  if (!trigger.scopeBoardId || !parsed.success) return null
  const board = await tx.board.findUnique({ where: { id: trigger.scopeBoardId }, select: boardSelect })
  if (!board) return null
  const pickup = board.columns
    .filter((column) => parsed.data.pickup?.columnIds.includes(column.id))
    .map((column, index) => ({ column, index }))
  const refusals: TriggerConfigRefusal[] = []
  const agent = (await tx.agentTrigger.findUnique({ where: { id: trigger.id },
    select: { agent: { select: { id: true, visibility: true } } } }))?.agent
  if (!agent) return null
  await checkPickupConflicts(tx, { board, excludeTriggerId: trigger.id, pickup,
    agentId: agent.id, privateAgent: agent.visibility === 'private', admission: parsed.data.admission,
    onAssignment: parsed.data.onAssignment, typeIds: parsed.data.typeIds }, refusals)
  return refusals.length > 0 ? refusals.map((refusal) => refusal.reason).join('; ') : null
}
