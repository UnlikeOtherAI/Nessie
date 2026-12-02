import { useCallback, useMemo } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useBoardTasks } from '../../facades/boards/hooks'
import type { BoardCardDisplayRecord, BoardEpicDisplayRecord } from '@nessie/schemas'
import { useSavedBoardCards } from '../../facades/boards/card-navigation'
import { useTaskAssignees, type AssignableUser } from '../../facades/tasks/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  ALL_ASSIGNEES,
  assigneeFilterOptions,
  boardCardReadState,
  matchesAssigneeFilter,
  parseAssigneeFilter,
  type AssigneeFilter,
  type RemoteAssigneeOption,
} from '../../components/features/projects/kanban/board-assignee-filter'
import {
  ALL_TYPES,
  matchesTypeFilter,
  parseTypeFilter,
  type TypeFilter,
} from '../../components/features/projects/kanban/board-type-filter'
import {
  BOARD_VIEWS,
  DEFAULT_BOARD_VIEW,
  type BoardView,
} from '../../components/features/projects/kanban/board-view'
import { type TaskTypeRecord, useBoardTaskTypes } from '../../facades/task-types/hooks'
import { useCanModifyProject } from '../../facades/projects/administration'
import { useTabParam } from '../../navigation/useTabParam'

/**
 * The four choices a person makes *about* a board rather than in it: how its
 * tickets are drawn, whose tickets are shown, which kinds of ticket are
 * shown, and whether the archived ones are shown at all.
 *
 * They live here because the controls and the board are no longer in the same
 * place on screen â€” the header's Configure menu and its assignee filter set
 * them, and `KanbanBoard` obeys them â€” and a prop chain between the two would
 * have to thread through the whole page. Each value is a URL search param, so
 * a narrowed board survives a reload and is a link somebody can send;
 * `Board.filter` remains the board's own shared definition, untouched here.
 *
 * Both callers read the same URL and the same React Query cache, so calling
 * this twice on one screen is one piece of state and one fetch, not two.
 */

const ARCHIVED_STATES = ['hidden', 'shown'] as const

export type BoardChrome = {
  assignee: AssigneeFilter
  currentUserId: string | null
  /**
   * The whole pool, so narrowing to one person does not empty the list you
   * would use to pick somebody else.
   */
  people: AssignableUser[]
  remote: RemoteAssigneeOption[]
  setAssignee: (next: AssigneeFilter) => void
  setShowArchived: (next: boolean) => void
  setTypeFilter: (next: TypeFilter) => void
  setView: (next: BoardView) => void
  showArchived: boolean
  /** Every ticket on the board, before the assignee and type filters. */
  tasks: BoardCardDisplayRecord[]
  epics: BoardEpicDisplayRecord[]
  isRestored: boolean
  displayLoading: boolean
  displayUnavailable: boolean
  tasksQuery: ReturnType<typeof useBoardTasks>
  /** Which kind of ticket is shown: `all`, `none` (untyped) or a type's id. */
  typeFilter: TypeFilter
  /** The board's own types, in its order: what the type filter offers. */
  types: TaskTypeRecord[]
  /** What the board draws: `tasks` narrowed to `assignee` and `typeFilter`. */
  visibleTasks: BoardCardDisplayRecord[]
  view: BoardView
}

export const useBoardChrome = (
  projectId: string | undefined,
  boardId: string | undefined,
): BoardChrome => {
  const tasksQuery = useBoardTasks(projectId, boardId)
  const savedCards = useSavedBoardCards(projectId, boardId)
  const isRestored = tasksQuery.data === undefined && savedCards !== undefined
  const canModify = useCanModifyProject(projectId ?? null)
  const typesQuery = useBoardTaskTypes(canModify ? projectId : undefined, boardId)
  const { data: assignableUsers = [] } = useTaskAssignees()
  const { me } = useAuthSession()
  const currentUserId = me?.user.id ?? null

  const [view, setView] = useTabParam('view', BOARD_VIEWS, DEFAULT_BOARD_VIEW)
  const [archived, setArchived] = useTabParam('archived', ARCHIVED_STATES, 'hidden')

  // Not `useTabParam`: any assignee id is a valid value, so there is no closed
  // set for it to check a new one against â€” it would delete every value it was
  // given. The rest of the rule is kept by hand: the updater form, so a second
  // control on this screen cannot overwrite it with a stale copy, `replace`,
  // because a filter is not a history entry, and clearing rather than spelling
  // out the default.
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const entryState = location.state
  const assignee = parseAssigneeFilter(searchParams.get('assignee'))
  const setAssignee = useCallback(
    (next: AssigneeFilter) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current)
          if (next === ALL_ASSIGNEES) params.delete('assignee')
          else params.set('assignee', next)
          return params
        },
        { replace: true, state: entryState },
      )
    },
    [entryState, setSearchParams],
  )

  // The same hand-kept rule as the assignee, for the same reason: a type's id
  // is not a closed set `useTabParam` could check a value against. A value that
  // names no type of this board reads as `all`.
  const types = useMemo(() => typesQuery.data ?? [], [typesQuery.data])
  const typeFilter = parseTypeFilter(
    searchParams.get('type'),
    typesQuery.isSuccess ? types.map((type) => type.id) : null,
  )
  const setTypeFilter = useCallback(
    (next: TypeFilter) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current)
          if (next === ALL_TYPES) params.delete('type')
          else params.set('type', next)
          return params
        },
        { replace: true, state: entryState },
      )
    },
    [entryState, setSearchParams],
  )

  const displayed = tasksQuery.data ?? savedCards
  const tasks = useMemo(() => displayed?.tasks ?? [], [displayed])

  const filterOptions = useMemo(
    () => assigneeFilterOptions(tasks, assignableUsers),
    [tasks, assignableUsers],
  )
  const visibleTasks = useMemo(
    () => tasks.filter((task) =>
      matchesAssigneeFilter(task, assignee, currentUserId) && matchesTypeFilter(task, typeFilter)),
    [tasks, assignee, currentUserId, typeFilter],
  )
  const cardReadState = boardCardReadState({ filter: assignee, hasLive: tasksQuery.data !== undefined,
    hasSaved: savedCards !== undefined, isLoading: tasksQuery.isLoading, isError: tasksQuery.isError })

  return {
    assignee,
    currentUserId,
    people: filterOptions.people,
    remote: filterOptions.remote,
    setAssignee,
    setShowArchived: (next) => setArchived(next ? 'shown' : 'hidden'),
    setTypeFilter,
    setView,
    showArchived: archived === 'shown',
    tasks,
    epics: displayed?.epics ?? [],
    isRestored,
    displayLoading: cardReadState === 'loading',
    displayUnavailable: cardReadState === 'unavailable',
    tasksQuery,
    typeFilter,
    types,
    visibleTasks,
    view,
  }
}
