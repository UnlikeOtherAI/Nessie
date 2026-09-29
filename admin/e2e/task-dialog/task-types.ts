import { ApiClientError } from '@nessie/client-core'
import type { TaskTypeRecord, TaskTypeSummary } from '@nessie/schemas'

/**
 * A board's ticket types for the ticket-dialog fixture (scenarios `types` —
 * Board → Settings → Types — and `type-field` — the dialog's Type field).
 * The ticket's board has the three built-ins plus a Chore of its own, with
 * tickets on two of them; the project's second board has only its Bug, which
 * must never be offered on this ticket. Writes behave as the routes do:
 * a taken name is `409 TYPE_NAME_TAKEN` with the board's own type, a reorder
 * renumbers, and a delete moves its tickets to the chosen replacement.
 * With `&epics=1` the Epic type's epics hold tickets, so only another epic
 * type may replace it; a create keeps the role it was given.
 */

const BOARD = '10000000-0000-4000-8000-000000000003'
const OTHER_BOARD = '10000000-0000-4000-8000-000000000008'

const record = (
  n: number,
  name: string,
  icon: TaskTypeRecord['icon'],
  color: string,
  extra: Partial<TaskTypeRecord> = {},
): TaskTypeRecord => ({
  boardId: BOARD,
  color,
  icon,
  id: `a0000000-0000-4000-8000-00000000000${n}`,
  name,
  position: n - 1,
  role: 'standard',
  systemNameKey: null,
  taskCount: 0,
  ...extra,
})

const epicsHold = new URLSearchParams(location.search).get('epics') === '1'
let types: TaskTypeRecord[] = [
  record(1, 'Bug', 'bug', '#ef4444', { systemNameKey: 'bug', taskCount: 12 }),
  record(2, 'Feature', 'feature', '#22c55e', { systemNameKey: 'feature', taskCount: 5 }),
  record(3, 'Epic', 'epic', '#8b5cf6', {
    role: 'epic', systemNameKey: 'epic', ...(epicsHold ? { epicsHoldingTickets: 2, taskCount: 3 } : {}),
  }),
  record(4, 'Chore', 'chore', '#a16207'),
]
const otherBoardTypes: TaskTypeRecord[] = [
  record(9, 'Bug', 'bug', '#ef4444', { boardId: OTHER_BOARD, position: 0, systemNameKey: 'bug' }),
]

const summary = ({ color, icon, id, name, role, systemNameKey }: TaskTypeRecord): TaskTypeSummary =>
  ({ color, icon, id, name, role, systemNameKey })

const byName = (name: string) => types.find((type) => type.name.trim().toLowerCase() === name.trim().toLowerCase())
const renumber = (order: TaskTypeRecord[]) => order.map((type, position) => ({ ...type, position }))

export const taskTypeFixture = {
  /** A board's type routes, of either board. */
  handles: (route: string): boolean => /\/boards\/[^/]+\/types(\/|$)/.test(route),
  /** The ticket's type: a Bug in `type-field`, none elsewhere. */
  ticketType: (scenario: string): TaskTypeSummary | null => (scenario === 'type-field' ? summary(types[0]!) : null),
  get: (route: string) => ({
    types: route.includes(`/boards/${BOARD}/`) ? types : route.includes(`/boards/${OTHER_BOARD}/`) ? otherBoardTypes : [],
  }),
  mutate: (method: string, route: string, body?: Record<string, unknown>) => {
    const id = /\/types\/([^/]+)/.exec(route)?.[1]
    if (method === 'POST' && !id) {
      const name = String(body?.name ?? '')
      const taken = byName(name)
      if (taken) throw new ApiClientError('This board already has a type with that name.', 'TYPE_NAME_TAKEN', 409, { type: taken })
      const created = record(types.length + 5, name.trim(), body?.icon as TaskTypeRecord['icon'], String(body?.color ?? '#6b7280'), {
        id: `a0000000-0000-4000-8000-0000000001${String(types.length).padStart(2, '0')}`,
        position: types.length,
        ...(body?.role === 'epic' ? { epicsHoldingTickets: 0, role: 'epic' as const } : {}),
      })
      types = [...types, created]
      return created
    }
    const target = types.find((type) => type.id === id)
    if (!target) throw new ApiClientError('Type not found on this board', 'TYPE_NOT_FOUND', 404)
    if (method === 'POST' && route.endsWith('/delete')) {
      const replacement = body?.replacementTypeId as string | null
      types = renumber(types
        .filter((type) => type.id !== id)
        .map((type) => (type.id === replacement ? { ...type, taskCount: type.taskCount + target.taskCount } : type)))
      return { ok: true, ticketCount: target.taskCount }
    }
    const name = typeof body?.name === 'string' ? body.name.trim() : undefined
    const clash = name && name !== target.name ? byName(name) : undefined
    if (clash && clash.id !== id) {
      throw new ApiClientError('This board already has a type with that name.', 'TYPE_NAME_TAKEN', 409, { type: clash })
    }
    const updated: TaskTypeRecord = {
      ...target,
      ...(name && name !== target.name ? { name, systemNameKey: null } : {}),
      ...(typeof body?.color === 'string' ? { color: body.color } : {}),
      ...(typeof body?.icon === 'string' ? { icon: body.icon as TaskTypeRecord['icon'] } : {}),
    }
    const rest = types.filter((type) => type.id !== id)
    const position = typeof body?.position === 'number' ? Math.min(Math.max(body.position, 0), rest.length) : target.position
    rest.splice(position, 0, updated)
    types = renumber(rest)
    return types.find((type) => type.id === id)
  },
}
