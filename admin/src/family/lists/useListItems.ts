import { useCallback, useEffect, useMemo, useState } from 'react'

import { useBoardTasks } from '../../facades/boards/hooks'
import { useCreateTask, useMoveTask } from '../../facades/tasks/hooks'
import {
  listColumns, serverItems, settlePending, splitItems, withoutPending, withPending,
  type FamilyList, type ListItem, type PendingTicks,
} from './list-model'

/** What the last refused change was, for the one plain line under the add field. */
export type ListRefusal = { kind: 'tick' | 'untick' | 'add'; title: string }

/**
 * One list's items through the board's own read (`useBoardTasks`) and the
 * ticket writers the work board uses: Add is `useCreateTask` onto this board,
 * a tick is `useMoveTask` into the board's done column and an untick back to
 * its first column. A tap shows at once; a refusal puts it back and says so.
 */
export const useListItems = (projectId: string | undefined, list: FamilyList) => {
  const { board } = list
  const read = useBoardTasks(projectId, board.id)
  const move = useMoveTask()
  const create = useCreateTask()
  const [pending, setPending] = useState<PendingTicks>(() => new Map())
  const [refusal, setRefusal] = useState<ListRefusal | null>(null)
  const columns = useMemo(() => listColumns(board), [board])
  const items = useMemo(() => serverItems(read.data?.tasks ?? [], board), [board, read.data])

  // A tap the server now agrees with stops being drawn over it, so a later
  // change by somebody else shows as theirs.
  useEffect(() => setPending((current) => settlePending(current, items)), [items])

  const split = useMemo(() => splitItems(items, pending), [items, pending])

  const toggle = useCallback((item: ListItem) => {
    if (!columns) return
    const next = item.state === 'open' ? 'ticked' : 'open'
    setRefusal(null)
    setPending((current) => withPending(current, item.task.id, next))
    // `mutateAsync`, not `mutate`'s callbacks: those fire for the latest call
    // only, and two quick taps on two items must each be able to come back.
    void move.mutateAsync({ id: item.task.id, columnId: next === 'ticked' ? columns.ticked.id : columns.open.id })
      .catch(() => {
        setPending((current) => withoutPending(current, item.task.id, next))
        setRefusal({ kind: next === 'ticked' ? 'tick' : 'untick', title: item.task.title ?? '' })
      })
  }, [columns, move])

  const add = useCallback((title: string) => {
    if (!projectId) return
    setRefusal(null)
    void create.mutateAsync({ title, projectId, boardId: board.id })
      .catch(() => setRefusal({ kind: 'add', title }))
  }, [board.id, create, projectId])

  return {
    add,
    adding: create.isPending,
    canTick: columns !== null,
    isError: read.isError,
    isPending: read.isPending,
    open: split.open,
    refetch: read.refetch,
    refusal,
    ticked: split.ticked,
    toggle,
  }
}
