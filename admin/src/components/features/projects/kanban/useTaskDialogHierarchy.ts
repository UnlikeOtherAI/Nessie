import type { EpicProgress, EpicSummary } from '@nessie/schemas'

import { useProjectBoards } from '../../../../facades/boards/hooks'
import { resolveHomeBoardId } from '../../../../facades/boards/resolve-home-board'
import { useBoardTaskTypes } from '../../../../facades/task-types/hooks'
import { type TaskRecord, usePresentedTask } from '../../../../facades/tasks/hooks'

export type TaskDialogHierarchy = {
  /** The ticket's home board, whose types and epics the dialog offers; null until known. */
  boardId: string | null
  /** The draft's type holds tickets: the ticket is, or is becoming, an epic. */
  draftIsEpic: boolean
  /** The ticket's epic as it stands, when the viewer may read it. */
  parent: EpicSummary | null
  /** For an epic: how many of its tickets are live — a type change must keep its epic type (H6). */
  holds: number
  /** For an epic: how far along its tickets are, as the viewer may count them. */
  progress: EpicProgress | null
}

/**
 * What the ticket dialog needs of the tree (docs/standards/ticket-types-and-epics.md):
 * the board a ticket's type and epic are its own, whether the draft makes it
 * an epic, and the ticket's own epic and tickets as the entitled detail read
 * says them. The reads are the same cached queries the dialog's fields ask,
 * so this costs no request of its own.
 */
export const useTaskDialogHierarchy = (input: {
  enabled?: boolean
  projectId: string | null
  /** The ticket's own board, or the one a create lands on; null is the project's default. */
  homeBoardId: string | null
  /** The Create menu's ticket, before a board is chosen: no board yet, not the default. */
  waitingForBoard: boolean
  task: TaskRecord | null | undefined
  typeId: string | null
}): TaskDialogHierarchy => {
  const active = input.enabled ?? true
  const boardsQuery = useProjectBoards(active ? input.projectId ?? undefined : undefined)
  const boardId = active && input.projectId && !input.waitingForBoard && !boardsQuery.isPlaceholderData
    ? resolveHomeBoardId(boardsQuery.data, input.homeBoardId)
    : null
  const typesQuery = useBoardTaskTypes(active ? input.projectId : null, boardId)
  const detail = usePresentedTask(active ? input.task?.id : undefined)
  const record = detail.data?.id === input.task?.id ? detail.data : null
  return {
    boardId,
    draftIsEpic: (typesQuery.data ?? []).find((type) => type.id === input.typeId)?.role === 'epic',
    parent: record?.parent ?? null,
    holds: record?.progress?.total ?? 0,
    progress: record?.progress ?? null,
  }
}
