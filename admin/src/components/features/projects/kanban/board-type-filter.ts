import type { BoardTaskRecord } from '../../../../facades/boards/hooks'
import { ALL_ASSIGNEES, type AssigneeFilter } from './board-assignee-filter'

/**
 * Which ticket types a board is narrowed to — *show me the bugs*
 * (docs/standards/ticket-types-and-epics.md). A view over the board's own
 * pool, like the assignee filter: no read is re-issued and nothing is saved
 * on the board, because one person narrowing the board must not narrow it
 * for the project. It lives in `?type=`, where the absent value is `all`.
 *
 * A type is named by its id: two boards may both have a "Bug", and only the
 * id says which board's.
 */
export type TypeFilter = 'all' | 'none' | string

export const ALL_TYPES: TypeFilter = 'all'
export const NO_TYPE: TypeFilter = 'none'

/** Either filter may match cards on its own while their intersection is empty. */
export const boardFilterEmptyKey = (type: TypeFilter, assignee: AssigneeFilter) => {
  if (type !== ALL_TYPES && assignee !== ALL_ASSIGNEES) return 'board.noCardsForFilters'
  if (type === NO_TYPE) return 'board.noUntypedCards'
  if (type !== ALL_TYPES) return 'boardTypeFilter.noCards'
  return assignee === 'unassigned' ? 'board.noUnassignedCards' : 'board.noCardsForAssignee'
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A stored or hand-typed value that does not name a type of this board — a
 * deleted type, another board's, or nonsense — falls back to `all`, so a
 * stale link shows the whole board rather than an empty one. Until the
 * board's types have loaded, a well-formed id is kept.
 */
export const parseTypeFilter = (
  raw: string | null,
  boardTypeIds?: readonly string[] | null,
): TypeFilter => {
  if (!raw || raw === ALL_TYPES) return ALL_TYPES
  if (raw === NO_TYPE) return NO_TYPE
  if (!UUID.test(raw)) return ALL_TYPES
  if (boardTypeIds && !boardTypeIds.includes(raw)) return ALL_TYPES
  return raw
}

/** Does this card survive the filter? `none` is a ticket with no type at all. */
export const matchesTypeFilter = (
  task: Pick<BoardTaskRecord, 'type'>,
  filter: TypeFilter,
): boolean => {
  if (filter === ALL_TYPES) return true
  if (filter === NO_TYPE) return !task.type
  return task.type?.id === filter
}
